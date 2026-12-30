/* 生产构建、独立浏览器进程验证；通过 pnpm --package=playwright@1.65.1 dlx node 执行。 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const os = require('node:os');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createRssSampler } = require('./rss-sampler.cjs');
const { finalizeCase } = require('./case-result.cjs');
const { calculateFrameMetrics } = require('./frame-metrics.cjs');
const repo = path.resolve(__dirname, '../../..');
const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split(/=(.*)/s).slice(0, 2)));
if (!args.work || !args.output) throw new Error('请指定 --work=构建目录 --output=原始报告.json');
const work = path.resolve(args.work);
const out = path.resolve(args.output);
const baseline = args.baseline && path.resolve(args.baseline);
const repeat = Number(args.repeat || 3);
if (!Number.isSafeInteger(repeat) || repeat < 1) throw new Error('repeat 必须是正整数');
const checksOnly = args['checks-only'] === 'true';
if (baseline && checksOnly) throw new Error('基线对照不能省略性能案例');
const bin = process.env.PATH.split(path.delimiter).find(dir => fs.existsSync(path.join(dir, 'playwright')));
if (!bin) throw new Error('请使用 pnpm --package=playwright@1.65.1 dlx node 执行');
const { chromium } = require(path.resolve(bin, '../playwright'));
const { build } = require(path.join(repo, 'packages/vtable-plugins/node_modules/vite'));
const source = name => path.join(repo, 'packages', name, 'src/index.ts');
const fixture = path.join(repo, 'packages/vtable-plugins/demo/search-highlight');
const changed = execFileSync('git', ['ls-files', '-m', '-o', '--exclude-standard'], { cwd: repo, encoding: 'utf8' })
  .trim()
  .split('\n');
const sourceHashes = Object.fromEntries(
  changed
    .filter(name => name.startsWith('packages/') && fs.statSync(path.join(repo, name)).isFile())
    .map(name => [
      name,
      crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(repo, name)))
        .digest('hex')
    ])
);
const results = {
  baseline: !!baseline,
  sourceHashes,
  baselineManifest: baseline ? JSON.parse(fs.readFileSync(path.join(baseline, 'manifest.json'), 'utf8')) : undefined,
  environment: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    cpu: os.cpus()[0].model,
    memory: os.totalmem(),
    head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    engine: JSON.parse(fs.readFileSync(path.join(repo, 'packages/vtable/package.json'), 'utf8')).version
  },
  cases: []
};

function rssFamily(pid) {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss='], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map(line => line.trim().split(/\s+/).map(Number));
  if (!rows.some(([id, , rss]) => id === pid && Number.isFinite(rss) && rss > 0)) {
    throw new Error('RSS 进程快照缺少存活的浏览器主进程');
  }
  const ids = new Set([pid]);
  let size;
  do {
    size = ids.size;
    rows.forEach(([id, parent]) => {
      if (ids.has(parent)) ids.add(id);
    });
  } while (ids.size !== size);
  return rows.reduce((sum, [id, , rss]) => sum + (ids.has(id) ? rss * 1024 : 0), 0);
}

async function scroll(page, horizontal) {
  await page.evaluate(() => {
    window.__frames = [];
    window.__longTasks = [];
    window.__measuring = true;
    let last = performance.now();
    const tick = time => {
      window.__frames.push({ start: last, end: time });
      last = time;
      if (window.__measuring) window.__rafId = requestAnimationFrame(tick);
    };
    window.__rafId = requestAnimationFrame(tick);
    window.__observer = new PerformanceObserver(list =>
      window.__longTasks.push(...list.getEntries().map(item => item.duration))
    );
    window.__observer.observe({ type: 'longtask', buffered: false });
    window.__scrollStart = performance.now();
  });
  await page.mouse.move(600, 350);
  for (let index = 0; index < 60; index++) {
    await page.mouse.wheel(horizontal ? 120 : 0, horizontal ? 0 : 96);
    await page.waitForTimeout(16);
  }
  const { frames, ...measurement } = await page.evaluate(() => {
    window.__measuring = false;
    cancelAnimationFrame(window.__rafId);
    window.__observer.disconnect();
    return {
      duration: performance.now() - window.__scrollStart,
      frames: window.__frames,
      longTasks: window.__longTasks,
      scrollLeft: window.harness.table.scrollLeft,
      scrollTop: window.harness.table.scrollTop
    };
  });
  return { ...measurement, ...calculateFrameMetrics(frames) };
}

async function runCase(mode, run, enabled = true) {
  const server = await chromium.launchServer({
    headless: true,
    args: ['--js-flags=--expose-gc --max-old-space-size=2048', '--enable-precise-memory-info']
  });
  const browser = await chromium.connect(server.wsEndpoint());
  const page = await browser.newPage({ viewport: { width: 1366, height: 800 }, deviceScaleFactor: 1 });
  page.setDefaultTimeout(15000);
  const record = { mode, run, enabled, errors: [], rssPeak: null, rssSamples: 0, rssErrors: [] };
  results.cases.push(record);
  page.on('pageerror', error => record.errors.push(error.message));
  const rss = createRssSampler({
    read: () => rssFamily(server.process().pid),
    resourceLimitBytes: 3 * 1024 ** 3,
    onResourceLimit: () => {
      void server.close().catch(() => {});
    }
  });
  const sample = () => {
    const valid = rss.sample();
    Object.assign(record, rss.snapshot());
    return valid;
  };
  const sampler = setInterval(sample, 1000);
  const timeout = setTimeout(
    () => {
      record.timeout = true;
      void server.close().catch(() => {});
    },
    mode === 'dense-stress' ? 10000 : 60000
  );
  try {
    if (!sample()) throw new Error(rss.failures().join('；'));
    const entryUrl =
      mode === 'demo-host'
        ? args['dev-url']
        : mode === 'demo' || mode === 'demo-lifecycle'
        ? url.replace('benchmark.html', 'demo.html')
        : url;
    record.entryUrl = entryUrl;
    await page.goto(entryUrl, { waitUntil: 'load' });
    record.browser = browser.version();
    if (!baseline && mode === 'search-lifecycle') {
      record.searchLifecycle = await page.evaluate(() => window.harness.searchLifecycleChecks());
      const f = record.searchLifecycle;
      assert.deepEqual(f.cancelRefresh.rows, [1], '纯取消仍反复补刷同一坐标');
      assert.notEqual(f.cancelRefresh.oldFill, f.cancelRefresh.baseFill, '纯取消前未建立真实背景');
      assert.equal(f.cancelRefresh.fill, f.cancelRefresh.baseFill, '纯取消未恢复原背景');
      assert.equal(f.cancelRefresh.fill, f.cancelRefresh.expectedFill, '纯取消后原生缓存与当前样式不一致');
      assert.equal(f.cancelRefresh.query, '');
      assert.equal(f.cancelRefresh.remaining, 0);
      assert.equal(f.cancelRefresh.searchStyledCellCount, 0);
      assert.equal(f.releaseReentry.length, 2);
      for (const item of f.releaseReentry) {
        assert.equal(item.attempts, 1, item.kind + ' 未触发真实释放清理重入');
        if (item.kind === 'sync') assert.equal(item.syncResults, 0, '释放期间同步查询重新发布');
        else {
          assert.equal(item.innerStatus, 'cancelled', '释放期间异步任务仍完成');
          assert.equal(item.innerResults, 0);
        }
        assert.equal(item.afterSyncResults, 0, '释放后同步查询仍返回结果');
        assert.equal(item.afterAsyncStatus, 'cancelled', '释放后异步查询仍启动');
        assert.equal(item.query, '');
        assert.equal(item.remaining, 0);
        assert.equal(item.searchStyledCellCount, 0, '释放后残留孤儿高亮');
        assert.deepEqual(item.callbacks, [], '释放后仍发布业务回调');
      }
      assert.equal(f.pivotReplacement.length, 2);
      for (const item of f.pivotReplacement) {
        assert(item.initialMatches > 0 && item.secondMatches > 0, '透视替换前未建立真实查询');
        if (item.chart) {
          assert.equal(item.targetKind, 'dimension-header');
          assert.equal(item.targetIsHeader, true, '透视图检查目标必须明确为维度表头');
          assert.equal(item.initialHighlight, null, '维度表头按既有规则应跳过高亮');
          assert(item.completedNotifications >= 2, '透视图完成替换未发出前后失效通知');
          assert(item.finalNotifications >= item.completedNotifications + 2, '透视图在途替换遗漏失效通知');
        } else {
          assert.equal(item.targetKind, 'body-indicator');
          assert.equal(item.targetIsHeader, false, '透视范围检查必须使用真实正文指标格');
          assert.deepEqual(item.initialRanges, [[0, 3]], '透视替换前未建立外部范围');
        }
        assert(item.afterCompleted > item.before, '透视完成快照未更新数据版本');
        assert.equal(item.completedRemaining, 0, '透视完成快照仍可旧导航');
        assert.equal(item.completedValue, '222');
        assert.equal(
          item.completedHighlight,
          null,
          item.chart ? '透视图维度表头不应产生文字高亮' : '透视替换未清除旧外部范围'
        );
        assert.equal(item.replacements, 1, '未在真实透视扫描期间替换');
        assert.equal(item.inFlightStatus, 'cancelled', '透视在途替换仍发布完成');
        assert.equal(item.inFlightRemaining, 0);
        assert.equal(item.inFlightValue, '333');
        assert.equal(
          item.inFlightHighlight,
          null,
          item.chart ? '透视图维度表头不应产生文字高亮' : '透视在途替换遗留外部范围'
        );
        assert(item.finalRevision > item.afterCompleted, '透视在途替换未更新数据版本');
        assert.deepEqual(item.callbacks, [], '透视取消任务仍发布业务回调');
      }
      assert.equal(f.sourceRefreshError.length, 2);
      for (const item of f.sourceRefreshError) {
        assert.equal(item.status, 'cancelled', '源重排异常仍以旧坐标完成');
        assert.equal(item.remaining, 0);
        assert.equal(item.errorPreserved, true, '源重排改变或吞掉业务原异常');
        assert.equal(item.errorMessage, '源重排业务绘制失败');
        assert.equal(item.renderThrows, 1, '未经过真实 customRender 异常');
        assert.equal(item.afterData, item.beforeData, '同值刷新不应增加数据版本');
        assert(item.afterView > item.beforeView, '源重排异常遗漏坐标版本收尾');
        assert.deepEqual(item.values, ['000', 'aaa'], '未建立排序后发生业务异常的路径');
      }
      assert.deepEqual(f.pagination.initialRanges, [[0, 3]], '透视分页前未建立外部范围');
      assert.equal(f.pagination.status, 'cancelled', '透视分页未取消在途旧查询');
      assert.equal(f.pagination.afterData, f.pagination.beforeData, '纯分页不应修改数据版本');
      assert(f.pagination.afterView > f.pagination.beforeView, '透视分页遗漏坐标版本');
      assert.equal(f.pagination.value, 222, '未切换到真实第二页数据');
      assert.equal(f.pagination.remaining, 0, '分页后仍保留旧导航');
      assert.equal(f.pagination.highlight, null, '第二页仍继承第一页的外部范围');
      assert.equal(f.synchronousRelease.length, 3);
      for (const item of f.synchronousRelease) {
        assert.equal(item.queryCalls, 1, '同步扫描释放后仍继续匹配其他字段或记录');
        assert.equal(item.treeCalls, item.kind === 'tree-node' ? 1 : 0);
        assert.equal(item.callsAfterRelease, 0, '同步扫描继续执行已释放控制器的业务匹配');
        assert.equal(item.returned, 0, '同步扫描恢复后仍返回旧结果');
        assert.equal(item.query, '');
        assert.equal(item.remaining, 0, '同步扫描释放后重新写入旧结果');
        assert.deepEqual(item.callbacks, [], '同步扫描释放后仍发布完成回调');
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    } else if (!baseline && mode === 'replacement-ranges') {
      record.replacementRanges = await page.evaluate(() => window.harness.replacementRangeChecks());
      const f = record.replacementRanges;
      assert.equal(f.replacements.length, 7);
      for (const item of f.replacements) {
        assert.equal(item.snapshotMatches, 1, item.operation + ' 未建立前置旧快照');
        assert(item.finalRevision > item.snapshotRevision, item.operation + ' 未使中间快照失效');
        assert.equal(item.remaining, 0, item.operation + ' 仍保留旧查询坐标');
      }
      assert.equal(f.initialReentry.length, 4);
      for (const item of f.initialReentry) {
        assert.equal(item.status, 'cancelled', item.kind + ' 旧任务重新认领了内层代次');
        assert.deepEqual(item.callbacks, item.kind === 'clear' ? [] : ['new']);
        assert.equal(item.query, item.kind === 'clear' ? '' : 'new');
        assert.deepEqual(
          item.values,
          item.kind === 'clear' ? [] : item.kind === 'overlap' ? ['old new', 'new'] : ['new']
        );
        assert.equal(
          item.searchStyledCellCount,
          item.kind === 'clear' ? 0 : item.kind === 'overlap' ? 2 : 1,
          '清理损坏新任务样式或残留旧样式'
        );
        assert.notEqual(item.oldFill, item.baseFill, '未建立两个旧格的真实背景');
        assert.equal(item.remainingOldFill, item.baseFill, '剩余旧格场景缓存仍残留旧背景');
        assert.equal(item.currentFill, item.expectedCurrentFill, '外层渲染恢复覆盖了重入查询的当前格背景');
        if (item.kind === 'async') assert.equal(item.innerStatus, 'complete');
      }
      assert.equal(f.preconfigured.length, 2);
      for (const item of f.preconfigured) {
        assert.equal(item.ready, true, '构造返回时初始化标记未完成');
        assert.deepEqual(item.initial?.ranges, [[0, 6]], '预配置范围被初始数据清空');
        assert.equal(item.initial?.background, '#ff9a3c');
        assert.equal(item.decoration.highlighted, true, '初始文字未建立命中装饰');
        assert.deepEqual(item.decoration.matches, ['needle']);
        assert.equal(item.registeredAfterReplacement, false, '构造后立即更新未清除旧外部范围');
      }
      assert.equal(f.rangeWork.length, 2);
      for (const item of f.rangeWork) {
        assert.equal(item.logicalRanges, item.size, '归一化丢失不相邻范围');
        assert(item.processed <= item.size * 2, '外部范围仍反复归一化累计前缀');
      }
      assert.equal(f.numeric.length, 3);
      for (const item of f.numeric) {
        const expected = item.valueType === 'string' ? [] : [item.query];
        assert.deepEqual(item.initial.matches, expected, '原生值类型与实际裁剪映射不一致');
        assert.deepEqual(item.focused.matches, expected, '焦点或几何更新丢失原始值类型');
        assert.equal(item.initial.text, item.valueType === 'string' ? '123…' : String(item.value));
        assert.equal(item.focused.text, item.initial.text);
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    } else if (!baseline && mode === 'native-text') {
      record.nativeText = await page.evaluate(() => window.harness.nativeTextChecks());
      const f = record.nativeText;
      assert.equal(f.sameValueReorder.initialRow, 1);
      assert.equal(f.sameValueReorder.actualRowOne, '000');
      assert.equal(f.sameValueReorder.dataUnchanged, true);
      assert.equal(f.sameValueReorder.viewChanged, true);
      assert.equal(f.sameValueReorder.remaining, 0);
      assert.equal(f.syncValidation.revisionChanged, true);
      assert.equal(f.syncValidation.actual, 'gone');
      assert.equal(f.syncValidation.remaining, 0);
      assert.equal(f.commitReentry.status, 'cancelled');
      assert.deepEqual(f.commitReentry.callbacks, ['new']);
      assert.equal(f.commitReentry.currentQuery, 'new');
      assert.equal(f.commitDataEvent.status, 'cancelled');
      assert.deepEqual(f.commitDataEvent.callbacks, []);
      assert.equal(f.commitDataEvent.currentQuery, '');
      assert.equal(f.commitDataEvent.results, 0);
      assert.equal(f.commitDataEvent.actual, 'changed');
      assert.equal(f.commitDataEvent.searchStyledCellCount, 0, '取消提交后保留了旧整格搜索样式');
      assert.equal(f.commitDataEvent.backgroundRestored, true);
      for (const sample of f.textPixels) {
        assert.equal(sample.type, 'text', '高亮必须保留原生整行绘制');
        assert.equal(sample.highlighted, true, sample.value + ' 缺少实际可见装饰');
        assert(sample.before.count > 0 && sample.after.count > 0, '未采集到文字像素');
        for (const coordinate of ['x1', 'x2', 'y1', 'y2']) {
          assert(
            Math.abs(sample.before.box[coordinate] - sample.after.box[coordinate]) <= 1,
            sample.value + ' 高亮改变实际文字像素位置'
          );
        }
        assert(sample.removedRatio <= 0.08, sample.value + ' 字形发生变化');
        assert(sample.addedRatio <= 0.08, sample.value + ' 字形增加异常像素');
      }
      for (const sample of f.externalRanges) {
        assert.equal(sample.matches.join(''), sample.expected, sample.name + ' 外部范围错位');
        assert.equal(sample.highlighted, !!sample.expected);
        assert.deepEqual(sample.focusedLines, sample.lines, sample.name + ' 焦点改变原生裁剪');
        assert.deepEqual(sample.unfocusedLines, sample.lines, sample.name + ' 清除焦点改变原生裁剪');
        assert.deepEqual(sample.finalMatches, sample.matches, sample.name + ' 焦点改变可见命中');
      }
      assert.equal(f.gap.cases.length, 12);
      for (const sample of f.gap.cases) {
        const name = `${sample.inline ? '内联图标' : '普通文字'} ${sample.mode}`;
        assert.equal(sample.matches.join(''), sample.expectedMatches.join(''), name + ' 可见命中改变');
        assert.equal(sample.rects.length, sample.foregroundCount, name + ' 背景必须采用真实选区');
        assert(sample.rects.length >= 2 && sample.gaps.length > 0, name + ' 没有采集到命中间隔');
        for (const gap of sample.gaps) {
          assert(gap.width > 0 && gap.height > 0, name + ' gap采样区域无效');
          assert.equal(gap.yellow, 0, name + ' gap被普通高亮背景误染');
          assert.equal(gap.orange, 0, name + ' gap被焦点背景误染');
          assert.equal(gap.red, 0, name + ' gap继承了命中文字颜色');
        }
        assert(
          sample.gaps.some(gap => gap.black > 0),
          name + ' gap文字未正常显示'
        );
        assert(
          sample.hits.every(hit => (sample.mode === 'focus' ? hit.orange : hit.yellow) > 0),
          name + ' 真正命中缺少背景'
        );
        if (sample.color)
          assert(
            sample.hits.some(hit => hit.red > 0),
            name + ' 命中文字颜色丢失'
          );
        assert.deepEqual(sample.lines, sample.nativeLines, name + ' 改变了原生换行');
        assert(sample.before.count > 0 && sample.after.count > 0, name + ' 没有文字像素');
        for (const coordinate of ['x1', 'x2', 'y1', 'y2']) {
          assert(Math.abs(sample.before.box[coordinate] - sample.after.box[coordinate]) <= 1, name + ' 字形位置变化');
        }
        if (!sample.color) {
          assert(sample.removedRatio <= 0.08 && sample.addedRatio <= 0.08, name + ' 字形变化');
        }
        if (sample.inline) {
          assert(sample.before.icon.count > 0, name + ' 没有采集到原生图标');
          assert.deepEqual(sample.after.icon, sample.before.icon, name + ' 图标像素改变');
        }
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'tree-merge-cache') {
      record.treeMergeCache = await page.evaluate(() => window.harness.treeMergeCacheChecks());
      const f = record.treeMergeCache;
      assert.equal(f.treeReplace.revisionChanged, true);
      assert.equal(f.treeReplace.actual, 'gone');
      assert.equal(f.treeReplace.remaining, 0);
      assert.equal(f.publicRefresh.revisionChanged, true);
      assert.equal(f.publicRefresh.rowTwo, 'aaa');
      assert.equal(f.publicRefresh.remaining, 0);
      assert.equal(f.groupView.originalRow, 5);
      assert.equal(f.groupView.rowThree, 'needle');
      assert.equal(f.groupView.dataUnchanged, true);
      assert.equal(f.groupView.viewChanged, true);
      assert.equal(f.groupView.remaining, 0);
      assert.deepEqual(f.stablePaths.firstPath, [0, 0]);
      assert.deepEqual(f.stablePaths.secondPath, [0, 1]);
      assert.equal(f.stablePaths.resultCount, 2);
      assert.equal(f.stablePaths.dataUnchanged, true);
      assert.equal(f.wideBudget.status, 'complete');
      assert.equal(f.wideBudget.scannedCells, 1);
      assert.equal(f.wideBudget.matches, 0);
      assert(f.wideBudget.maxStepMs <= 25, '宽树候选生成仍有长同步步骤');
      for (const entry of f.frozen) {
        assert.equal(entry.geometryChanged, true);
        assert.equal(entry.cells.length, 5);
        for (const cell of entry.cells) {
          assert.equal(cell.visible, true);
          assert.equal(cell.type, 'text');
          assert.equal(cell.highlighted, true);
        }
      }
      for (const [mode, background] of [
        ['external', '#ffd666'],
        ['externalFocus', '#ff9a3c'],
        ['query', '#ffd666'],
        ['queryFocus', '#ff9a3c'],
        ['unfocused', '#ffd666']
      ]) {
        assert(f.merged[mode].length > 0);
        for (const cell of f.merged[mode]) {
          assert.equal(cell.type, 'text');
          assert.equal(cell.highlighted, true, mode + ' 漏合并片段');
          assert.deepEqual(cell.backgrounds, [background], mode + ' 片段焦点未刷新');
        }
      }
      for (const cell of f.merged.cleared) {
        assert.equal(cell.type, 'text');
        assert.deepEqual(cell.backgrounds, []);
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'data-updates') {
      record.dataUpdates = await page.evaluate(() => window.harness.dataUpdateChecks());
      const fixes = record.dataUpdates;
      for (const mutation of fixes.mutations) {
        assert(mutation.revisionChanged, mutation.name + ' 未更新数据版本');
        assert.equal(mutation.remaining, 0, mutation.name + ' 保留了旧导航');
        assert.equal(mutation.actual, 'gone');
        assert.equal(mutation.neighbor, 'aaa', mutation.name + ' 错改相邻记录');
      }
      assert.equal(fixes.inFlight.status, 'cancelled');
      assert(fixes.inFlight.mutationAt > 0 && fixes.inFlight.mutationAt < 10001);
      assert.equal(fixes.inFlight.published, 0);
      assert.equal(fixes.inFlight.actual, 'gone');
      for (const refresh of fixes.sourceRefresh) {
        assert.equal(refresh.eventRow, 1, '没有覆盖刷新前重入的同步搜索');
        assert.equal(refresh.afterRefreshValue, 'aaa');
        assert.equal(refresh.remaining, 0, '源刷新重排后保留了事件中搜索的旧坐标');
      }
      for (const reorder of [fixes.uiSort, fixes.rowMove, fixes.columnMove]) {
        assert(reorder.revisionChanged);
        assert.equal(reorder.remaining, 0);
      }
      assert.equal(fixes.uiSort.firstValue, 'aaa');
      assert.equal(fixes.uiSort.matchBackground, '#ffd666', '排序后保留了旧焦点');
      assert.equal(fixes.externalSort.firstValue, 'aaa');
      assert.equal(fixes.externalSort.staleHighlight, false);
      assert.equal(fixes.rowMove.firstValue, 'aaa');
      assert.equal(fixes.columnMove.moved, true);
      assert.equal(fixes.columnMove.firstValue, 'other');
      assert.notEqual(fixes.geometry.clipped.text, 'prefix needle suffix');
      assert.equal(fixes.geometry.expanded.text, 'prefix needle suffix');
      assert.equal(fixes.geometry.expanded.maxLineWidth, 128);
      assert.deepEqual(fixes.geometry.expanded.matches, ['needle']);
      assert.equal(fixes.budget.status, 'complete');
      assert(fixes.budget.maxCalls <= 12, '8ms片段仍积累过多1ms匹配');
      assert(fixes.budget.maxBlockMs <= 25, '8ms片段出现过长同步阻塞');
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'demo-lifecycle') {
      record.lifecycle = await page.evaluate(async () => {
        const previous = window.__searchHighlightDemo;
        window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
        if (previous.table.isReleased || !document.querySelector('#search-highlight-bar')) {
          throw new Error('页面缓存恢复前错误释放了搜索演示');
        }
        const button = document.querySelector('#mode-small');
        document.querySelector('#sh-input').value = '工程师';
        const pending = previous.runSearch();
        previous.dispose();
        const host = document.getElementById('vTable');
        const foreign = new previous.table.constructor({
          container: host,
          columns: [{ field: 'value', width: 160 }],
          records: [{ value: '其他演示' }]
        });
        window.tableInstance = foreign;
        try {
          button.click();
          previous.dispose();
          await previous.runSearch();
          await pending;
          return {
            oldReleased: previous.table.isReleased,
            oldPublished: previous.search.queryResult.length,
            barCount: document.querySelectorAll('#search-highlight-bar').length,
            searchGlobalCleared: !window.__searchHighlightDemo,
            foreignStillOwned: window.tableInstance === foreign,
            foreignReleased: foreign.isReleased,
            foreignValue: foreign.getCellValue(0, 1),
            canvasCount: host.querySelectorAll('canvas').length
          };
        } finally {
          foreign.release();
          delete window.tableInstance;
        }
      });
      assert.deepEqual(record.lifecycle, {
        oldReleased: true,
        oldPublished: 0,
        barCount: 0,
        searchGlobalCleared: true,
        foreignStillOwned: true,
        foreignReleased: false,
        foreignValue: '其他演示',
        canvasCount: 1
      });
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'demo-host') {
      await page.waitForSelector('#sh-input');
      await page.evaluate(() => {
        window.__previousDemo = window.__searchHighlightDemo;
        window.__previousButton = document.querySelector('#mode-small');
        document.querySelector('#sh-input').value = '工程师';
        window.__previousSearch = window.__previousDemo.runSearch();
        document.querySelector('.menu-item[data-name="filter"]').click();
      });
      await page.waitForFunction(
        () =>
          window.tableInstance &&
          window.tableInstance !== window.__previousDemo.table &&
          !window.tableInstance.isReleased
      );
      record.host = await page.evaluate(async () => {
        const current = window.tableInstance;
        window.__previousButton.click();
        window.__previousDemo.dispose();
        await window.__previousSearch;
        await window.__previousDemo.runSearch();
        return {
          barCount: document.querySelectorAll('#search-highlight-bar').length,
          searchGlobalCleared: !window.__searchHighlightDemo,
          oldReleased: window.__previousDemo.table.isReleased,
          activeMenu: document.querySelector('.menu-item-active').textContent,
          currentStillOwned: current === window.tableInstance,
          currentReleased: current.isReleased
        };
      });
      assert.deepEqual(record.host, {
        barCount: 0,
        searchGlobalCleared: true,
        oldReleased: true,
        activeMenu: 'filter',
        currentStillOwned: true,
        currentReleased: false
      });
      await page.locator('.menu-item[data-name="search-highlight"]').click();
      await page.waitForSelector('#sh-input');
      assert.equal(await page.locator('#search-highlight-bar').count(), 1);
      // 重新加载以清空模块缓存，固定“离开后旧模块才加载完成”的竞态。
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('#sh-input');
      let releaseModule;
      const moduleGate = new Promise(resolve => (releaseModule = resolve));
      const isFilterModule = address => address.pathname.endsWith('/filter/filter.ts');
      await page.route(isFilterModule, async route => {
        await moduleGate;
        await route.continue();
      });
      try {
        const requested = page.waitForRequest(request => isFilterModule(new URL(request.url())));
        await page.locator('.menu-item[data-name="filter"]').click();
        await requested;
        await page.locator('.menu-item[data-name="search-highlight"]').click();
        await page.waitForSelector('#sh-input');
        await page.evaluate(() => (window.__currentSearchTable = window.tableInstance));
        const response = page.waitForResponse(reply => isFilterModule(new URL(reply.url())));
        releaseModule();
        await response;
        await page.waitForTimeout(1000);
        record.hostRace = await page.evaluate(() => ({
          activeMenu: document.querySelector('.menu-item-active').textContent,
          keptCurrentTable: window.tableInstance === window.__currentSearchTable,
          currentIsSearch: window.tableInstance === window.__searchHighlightDemo.table,
          currentReleased: window.tableInstance.isReleased,
          barCount: document.querySelectorAll('#search-highlight-bar').length
        }));
        assert.deepEqual(record.hostRace, {
          activeMenu: 'search-highlight',
          keptCurrentTable: true,
          currentIsSearch: true,
          currentReleased: false,
          barCount: 1
        });
      } finally {
        releaseModule();
        await page.unroute(isFilterModule);
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'data-stage-lifecycle') {
      record.dataStageLifecycle = await page.evaluate(() => window.harness.dataStageLifecycleChecks());
      const fixes = record.dataStageLifecycle;
      assert.equal(fixes.incremental.revisionChanged, true);
      assert.equal(fixes.incremental.remainingResults, 0);
      assert.equal(fixes.incremental.firstValue, 'not a match');
      assert.equal(fixes.updateStatus, 'cancelled');
      assert.equal(fixes.scopedHits, 0);
      for (const stage of fixes.stages) {
        assert(stage.hits > 0);
        assert.equal(stage.misses, 0);
        assert(stage.afterScrollCalls > stage.beforeScrollCalls, '调用方渲染回调必须保留');
        if (stage.borrowed) assert(stage.callbacksAfterRelease > 0, '释放表格不能破坏外部 stage');
      }
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (mode === 'demo') {
      await page.fill('#sh-input', '工程师');
      await page.click('#sh-btn');
      await page.waitForFunction(() => document.querySelector('#sh-cancel').disabled);
      assert((await page.locator('#sh-result').textContent()).includes('扫描完成'));
      await page.click('#sh-next');
      assert((await page.locator('#sh-result').textContent()).startsWith('当前第 2 条 · '));
      await page.click('#sh-clear');
      assert.equal(await page.locator('#sh-result').textContent(), '0/0');
      await page.click('#mode-large');
      await page.waitForFunction(() => window.__searchHighlightDemo.table.colCount === 10000);
      await page.fill('#sh-input', '不存在的关键字');
      await page.click('#sh-btn');
      await page.click('#sh-cancel');
      await page.waitForFunction(() => document.querySelector('#sh-result').textContent === '搜索已取消');
      await page.fill('#sh-input', '工程师');
      await page.click('#sh-btn');
      await page.waitForFunction(() => document.querySelector('#sh-cancel').disabled);
      record.resultText = await page.locator('#sh-result').textContent();
      assert(record.resultText.includes('已找到前 1000 条，可能还有更多'));
      await page.uncheck('#sh-enabled');
      assert.equal(await page.evaluate(() => window.__searchHighlightDemo.table.hasCellTextHighlight), false);
      await page.check('#sh-enabled');
      assert.equal(await page.evaluate(() => window.__searchHighlightDemo.table.hasCellTextHighlight), true);
      await page.screenshot({ path: out.replace(/\.json$/, '-demo.png') });
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    if (mode === 'dense-stress') {
      record.mount = await page.evaluate(() => window.harness.create('dense'));
      record.frequent = await page.evaluate(() => window.harness.query('产品'));
      record.status = 'passed';
      return;
    }
    if (!baseline && mode === 'features') {
      record.features = await page.evaluate(() => window.harness.featureChecks());
      const f = record.features;
      f.native.forEach((item, index) => {
        assert.deepEqual(f.highlighted[index].lines, item.lines);
        assert.equal(f.highlighted[index].overflow, item.overflow);
        assert.equal(f.highlighted[index].type, item.type, '高亮改变原生文字类型');
        assert.equal(f.highlighted[index].highlighted, true);
        assert(Math.abs(f.highlighted[index].x - item.x) < 1, '高亮改变水平位置');
        assert(Math.abs(f.highlighted[index].y - item.y) < 1, '高亮改变垂直位置');
      });
      assert(f.names.includes('business-frame'));
      assert(f.names.includes('business-icon'));
      assert(f.focused.backgrounds.includes('#ff9a3c'));
      assert(!f.afterRecords.backgrounds.includes('#ff9a3c'));
      assert.deepEqual(f.resized.lines, f.resizedNative.lines);
      assert.equal(f.numeric.type, 'text');
      assert.equal(f.numeric.highlighted, true);
      assert.equal(f.defaultCallbackCalls, 1);
      assert.equal(f.customCallbackCalls, 1);
      assert.equal(f.hiddenDefaultText, true);
      assert.deepEqual(record.errors, []);
      record.status = 'passed';
      return;
    }
    record.mount = await page.evaluate(({ mode, enabled }) => window.harness.create(mode, enabled), { mode, enabled });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    record.mountHeap = (await cdp.send('Performance.getMetrics')).metrics.find(
      item => item.name === 'JSHeapUsedSize'
    ).value;
    sample();
    if (mode === 'dense') {
      record.sparse = await page.evaluate(() => window.harness.query('_99_9999', { maxResults: 1000 }));
      assert.equal(record.sparse.count, 1);
      record.absent = await page.evaluate(() => window.harness.query('不存在的关键字', { maxResults: 1000 }));
      assert.equal(record.absent.count, 0);
      if (!baseline) {
        record.legacySync = await page.evaluate(async () => {
          const started = performance.now();
          const result = window.harness.search.search('不存在的关键字');
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          return { elapsed: performance.now() - started, count: result.results.length };
        });
        assert.equal(record.legacySync.count, 0);
      }
    }
    if (!baseline && enabled) {
      record.frequent = await page.evaluate(() => window.harness.query('产品', { maxResults: 1000 }));
      assert.equal(record.frequent.count, 1000);
      assert.equal(record.frequent.status, 'limited');
      record.navigation = await page.evaluate(() => {
        const samples = Array.from({ length: 100 }, () => window.harness.navigate().elapsed).sort((a, b) => a - b);
        return { median: samples[50], worst: samples[99] };
      });
      record.cancel = await page.evaluate(async () => {
        const pending = window.harness.query('不存在的关键字');
        await new Promise(resolve => setTimeout(resolve, 30));
        const start = performance.now();
        window.harness.cancel();
        const result = await pending;
        return { ...result, cancelLatency: performance.now() - start };
      });
      assert.equal(record.cancel.status, 'cancelled');
      // 取消不应关闭独立的可见文本高亮。
      await page.evaluate(() => window.harness.plugin.setQuery('产品'));
    }
    record.scrollOrigin = await page.evaluate(mode => {
      const table = window.harness.table;
      table.scrollLeft = mode === 'large' ? 16000 : 0;
      table.scrollTop = 0;
      return { scrollLeft: table.scrollLeft, scrollTop: table.scrollTop };
    }, mode);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    record.vertical = await scroll(page, false);
    record.horizontal = await scroll(page, true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    record.content = await page.evaluate(checkHighlights => {
      const { table } = window.harness;
      const rows = table.getBodyVisibleRowRange(),
        cols = table.getBodyVisibleColRange();
      const text = table.scenegraph.getCell(cols.colStart, rows.rowStart).getChildByName('text');
      const missingHighlights = [];
      for (let row = rows.rowStart; row <= rows.rowEnd; row++) {
        for (let col = cols.colStart; col <= cols.colEnd; col++) {
          const node = table.scenegraph.getCell(col, row).getChildByName('text');
          if (
            checkHighlights &&
            String(table.getCellValue(col, row)).includes('产品') &&
            !node?._vtableTextHighlightState?.visibleRanges?.length
          ) {
            missingHighlights.push({ col, row, type: node?.type });
          }
        }
      }
      return {
        rows: table.rowCount,
        cols: table.colCount,
        visibleRows: rows,
        visibleCols: cols,
        textType: text?.type,
        missingHighlights,
        highlights: text?._vtableTextHighlightState?.visibleRanges,
        background: text?._vtableTextHighlightState?.background
      };
    }, !baseline && enabled);
    if (!baseline && enabled) assert.deepEqual(record.content.missingHighlights, []);
    if (!baseline && enabled && mode === 'large') {
      record.jumps = await page.evaluate(async () => {
        const { table } = window.harness;
        const values = [];
        for (const [col, row] of [
          [5000, 50000],
          [9999, 100000]
        ]) {
          const start = performance.now();
          table.scrollToCell({ col, row });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const text = table.scenegraph.getCell(col, row).getChildByName('text');
          values.push({
            col,
            row,
            elapsed: performance.now() - start,
            value: table.getCellValue(col, row),
            type: text?.type,
            highlighted: !!text?._vtableTextHighlightState?.visibleRanges?.length
          });
        }
        return values;
      });
      assert(record.jumps.every(item => item.type === 'text' && item.highlighted));
    }
    record.jsHeap = (await cdp.send('Performance.getMetrics')).metrics.find(
      item => item.name === 'JSHeapUsedSize'
    ).value;
    record.domCount = await page.locator('*').count();
    if (!baseline && mode === 'large' && run === 0 && enabled) {
      record.lifecycle = [];
      for (let cycle = 0; cycle < 5; cycle++) {
        await page.evaluate(async () => {
          window.harness.clear();
          window.harness.release();
          await new Promise(resolve => requestAnimationFrame(resolve));
        });
        await cdp.send('HeapProfiler.collectGarbage');
        record.lifecycle.push(
          (await cdp.send('Performance.getMetrics')).metrics.find(item => item.name === 'JSHeapUsedSize').value
        );
        if (cycle < 4) {
          await page.evaluate(async () => {
            await window.harness.create('large');
            await window.harness.query('产品');
            window.harness.navigate();
          });
        }
      }
    }
    record.budgetFailures = [];
    if (!baseline) {
      const check = (condition, message) => {
        if (!condition) record.budgetFailures.push(message);
      };
      check(record.mount.mountMs <= 2000, '首屏超过 2000ms');
      check(record.mountHeap <= (mode === 'large' ? 256 : 512) * 1024 ** 2, '首屏堆超过预算');
      check(record.rssPeak <= 1024 ** 3, '进程族 RSS 超过 1GiB');
      if (enabled) {
        check(record.frequent.elapsed <= 500, '首批 1000 个命中超过 500ms');
        check(record.cancel.cancelLatency <= 100, '取消响应超过 100ms');
        check(record.navigation.worst <= 100, '焦点导航超过 100ms');
      }
      for (const [name, sample] of [
        ['纵向', record.vertical],
        ['横向', record.horizontal]
      ]) {
        check(sample.averageRafFps >= 55, name + ' rAF 平均调度帧率低于 55');
        check(sample.frameP95 <= 33.4, name + '帧间隔 P95 超过 33.4ms');
        check(sample.slowFrameRatio <= 0.01, name + '慢帧比例超过 1%');
        check(
          sample.longTasks.every(time => time <= 100),
          name + '长任务超过 100ms'
        );
      }
      if (record.lifecycle) {
        const stable = record.lifecycle.slice(1);
        check(
          stable[stable.length - 1] - stable[0] <= Math.max(10 * 1024 ** 2, stable[0] * 0.05),
          '销毁后稳定堆净增量超过预算'
        );
      }
    }
    assert.deepEqual(record.errors, []);
    assert.deepEqual(record.budgetFailures, []);
    record.status = 'passed';
    sample();
  } catch (error) {
    record.status = 'failed';
    record.failure = String(error);
  } finally {
    clearTimeout(timeout);
    clearInterval(sampler);
    sample();
    // 最后一次补采也参与判定，不能在标记 passed 后遗漏采样错误或峰值。
    record.rssSamplingFailures = rss.failures(baseline ? undefined : 1024 ** 3);
    finalizeCase(record, record.rssSamplingFailures);
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(results, null, 2));
    console.log(JSON.stringify(record));
  }
}

let url;
(async () => {
  fs.mkdirSync(work, { recursive: true });
  await build({
    configFile: false,
    root: fixture,
    logLevel: 'warn',
    define: {
      __DEV__: 'false',
      __VERSION__: JSON.stringify(results.environment.engine),
      __SEARCH_BASELINE__: String(!!baseline)
    },
    resolve: {
      alias: [
        { find: '@visactor/vtable/es', replacement: path.join(repo, 'packages/vtable/src') },
        { find: '@visactor/vtable-search', replacement: source('vtable-search') },
        { find: '@visactor/vtable-editors', replacement: source('vtable-editors') },
        { find: '@visactor/vtable', replacement: source('vtable') },
        { find: '@src', replacement: path.join(repo, 'packages/vtable/src') },
        { find: '@vutils-extension', replacement: path.join(repo, 'packages/vtable/src/vutil-extension-temp') }
      ]
    },
    plugins: baseline
      ? [
          {
            name: '原始源码基线',
            enforce: 'pre',
            load(id) {
              const relative = path.relative(repo, id.split('?')[0]);
              const original = path.join(baseline, relative);
              if (relative.startsWith('packages/') && fs.existsSync(original) && original.endsWith('.ts'))
                return fs.readFileSync(original, 'utf8');
            }
          }
        ]
      : [],
    build: {
      outDir: work,
      emptyOutDir: false,
      target: 'es2020',
      minify: true,
      rollupOptions: { input: [path.join(fixture, 'benchmark.html'), path.join(fixture, 'demo.html')] }
    }
  });
  const server = http.createServer((req, res) => {
    const name = path.resolve(work, '.' + new URL(req.url, 'http://localhost').pathname);
    if (!name.startsWith(work + path.sep) || !fs.existsSync(name)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : 'text/html');
    fs.createReadStream(name).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  url = 'http://127.0.0.1:' + server.address().port + '/benchmark.html';
  try {
    if (!baseline) {
      await runCase('data-stage-lifecycle', 0);
      await runCase('data-updates', 0);
      await runCase('tree-merge-cache', 0);
      await runCase('native-text', 0);
      await runCase('replacement-ranges', 0);
      await runCase('search-lifecycle', 0);
      await runCase('features', 0);
      await runCase('demo', 0);
      await runCase('demo-lifecycle', 0);
      if (args['dev-url']) await runCase('demo-host', 0);
    }
    for (let run = 0; !checksOnly && run < repeat; run++) {
      for (const mode of baseline ? ['dense'] : ['dense', 'large', 'complex']) await runCase(mode, run);
      await runCase('large', run, false);
    }
    if (baseline && args.stress) await runCase('dense-stress', 0);
  } finally {
    server.close();
  }
  if (results.cases.some(item => item.status !== 'passed')) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
