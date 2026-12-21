import * as VTable from '@visactor/vtable';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { SearchComponent } from '@visactor/vtable-search';

type Mode = 'small' | 'dense' | 'large';
type DemoRow = { index: number; [field: string]: unknown };
const departments = ['研发部', '市场部', '销售部', '人事部', '财务部', '设计部', '运营部'];
const positions = ['前端工程师', '后端工程师', '产品经理', '数据分析师', '测试工程师', '运维工程师'];
let disposeCurrentDemo: (() => void) | undefined;

/** 稠密数据用于真实字段验证；十亿逻辑单元格按需求值。 */
function dataFor(mode: Mode) {
  const rowCount = mode === 'small' ? 20 : mode === 'dense' ? 10000 : 100000;
  const colCount = mode === 'small' ? 5 : mode === 'dense' ? 100 : 10000;
  const valueAt = (index: number, col: number) =>
    col === 0
      ? index + 1
      : col % 5 === 0
      ? departments[index % departments.length] + '数据' + col + '_' + index
      : positions[index % positions.length] + '_' + col + '_' + index;
  const records: DemoRow[] = Array.from({ length: rowCount }, (_, index) => {
    const row: DemoRow = { index };
    // 大规模形态仅存五个字段，其余根据行列确定性计算。
    for (let col = 0; col < (mode === 'large' ? 5 : colCount); col++) {
      row['col' + col] = valueAt(index, col);
    }
    return row;
  });
  const columns: VTable.ColumnsDefine = Array.from({ length: colCount }, (_, col) => ({
    field: 'col' + col,
    title: col === 0 ? '编号' : '列 ' + (col + 1),
    width: col === 0 ? 80 : 180,
    ...(mode === 'large' && col >= 5
      ? { fieldFormat: (record: DemoRow) => record['col' + col] ?? valueAt(record.index, col) }
      : {})
  }));
  return { records, columns, rowCount, colCount };
}

export function createTable() {
  disposeCurrentDemo?.();
  const host = document.getElementById('vTable')!;
  const previousHeight = host.style.height;
  host.style.height = '640px';
  const bar = document.createElement('div');
  bar.id = 'search-highlight-bar';
  bar.style.cssText =
    'padding:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:#fafafa;font-size:13px';
  const scopeOptions =
    '<option value="all">全部列</option>' +
    '<option value="visible">当前可见列</option>' +
    '<option value="first">前五列</option>';
  bar.innerHTML = `
    <button id="mode-small">小数据</button>
    <button id="mode-dense">1万行 × 100列</button>
    <button id="mode-large">10万行 × 1万列</button>
    <label><input id="sh-enabled" type="checkbox" checked>关键字高亮</label>
    <input id="sh-input" aria-label="搜索关键字" placeholder="输入关键字，如：数据、工程师" style="width:220px">
    <label>搜索范围 <select id="sh-scope">${scopeOptions}</select></label>
    <button id="sh-btn">搜索</button><button id="sh-cancel" disabled>取消</button>
    <button id="sh-prev" disabled>上一个</button><button id="sh-next" disabled>下一个</button>
    <button id="sh-clear">清除</button>
    <span id="sh-result" role="status" aria-live="polite"></span>
    <div id="sh-description" style="width:100%;color:#666"></div>`;
  host.parentElement!.insertBefore(bar, host);
  const input = bar.querySelector<HTMLInputElement>('#sh-input')!;
  const scope = bar.querySelector<HTMLSelectElement>('#sh-scope')!;
  const enabled = bar.querySelector<HTMLInputElement>('#sh-enabled')!;
  const status = bar.querySelector<HTMLElement>('#sh-result')!;
  const description = bar.querySelector<HTMLElement>('#sh-description')!;
  const cancelButton = bar.querySelector<HTMLButtonElement>('#sh-cancel')!;
  const prevButton = bar.querySelector<HTMLButtonElement>('#sh-prev')!;
  const nextButton = bar.querySelector<HTMLButtonElement>('#sh-next')!;
  let mode: Mode = 'small';
  let table: VTable.ListTable;
  let plugin: SearchHighlightPlugin;
  let search: SearchComponent;
  let controller: AbortController | undefined;
  let revision = 0;
  let resultStatus = '';
  let activeKeyword = '';
  let disposed = false;
  const listeners = new AbortController();

  const resetSearch = () => {
    revision++;
    controller?.abort();
    controller = undefined;
    search?.clear();
    plugin?.clearHighlights();
    activeKeyword = '';
    resultStatus = '';
    cancelButton.disabled = true;
    prevButton.disabled = nextButton.disabled = true;
  };
  const focus = () => {
    if (disposed || table.isReleased) {
      return;
    }
    const item = search.queryResult[search.currentIndex];
    plugin.setFocusCell(
      item && item.col !== undefined && item.row !== undefined ? { col: item.col, row: item.row } : null
    );
    status.textContent = '当前第 ' + (item ? search.currentIndex + 1 : 0) + ' 条 · ' + resultStatus;
  };
  const rebuild = (nextMode: Mode) => {
    if (disposed) {
      return;
    }
    resetSearch();
    search?.release();
    table?.release();
    host.innerHTML = '';
    mode = nextMode;
    const data = dataFor(mode);
    plugin = new SearchHighlightPlugin();
    table = new VTable.ListTable({
      container: host,
      records: data.records,
      columns: data.columns,
      plugins: [plugin],
      defaultRowHeight: 32,
      defaultHeaderRowHeight: 36,
      widthMode: 'standard',
      heightMode: 'standard',
      frozenColCount: 1,
      select: { disableSelect: true },
      autoWrapText: false
    });
    search = new SearchComponent({
      table,
      skipHeader: true,
      highlightMode: 'none',
      queryMethod: (query, value) => value != null && String(value).toLowerCase().includes(query.toLowerCase())
    });
    // 供演示宿主释放实例，也供自动化读取真实表格状态。
    (window as any).tableInstance = table;
    (window as any).__searchHighlightDemo = { table, plugin, search, runSearch, mode, dispose };
    description.textContent =
      data.rowCount.toLocaleString() +
      ' 行 × ' +
      data.colCount.toLocaleString() +
      ' 列。' +
      (mode === 'large' ? '五个字段实际存储，其余按需计算。' : '所有单元格值实际存储。') +
      '搜索最多保留前 1000 个命中，可取消；黄色表示命中，橙色表示当前单元格。';
    status.textContent = '就绪';
  };
  async function runSearch() {
    if (disposed || table.isReleased) {
      return;
    }
    resetSearch();
    const ownRevision = revision;
    const keyword = input.value.trim();
    if (!keyword) {
      status.textContent = '0/0';
      return;
    }
    activeKeyword = keyword;
    if (enabled.checked) {
      plugin.setQuery(keyword);
    }
    controller = new AbortController();
    cancelButton.disabled = false;
    status.textContent = '搜索中…';
    let columns: number[] | undefined;
    if (scope.value === 'first') {
      columns = Array.from({ length: Math.min(5, table.colCount) }, (_, col) => col);
    }
    if (scope.value === 'visible') {
      const range = table.getBodyVisibleColRange();
      columns = range
        ? Array.from({ length: range.colEnd - range.colStart + 1 }, (_, index) => range.colStart + index)
        : [];
    }
    const started = performance.now();
    try {
      const result = await search.searchAsync(keyword, {
        columns,
        maxResults: 1000,
        timeSliceMs: 8,
        signal: controller.signal,
        onProgress: progress => {
          if (revision === ownRevision) {
            status.textContent =
              '已检查 ' + progress.scannedCells.toLocaleString() + ' 个单元格，找到 ' + progress.matchedCells + ' 个';
          }
        }
      });
      if (disposed || revision !== ownRevision || table.isReleased) {
        return;
      }
      cancelButton.disabled = true;
      if (result.status === 'cancelled') {
        status.textContent = '搜索已取消';
        return;
      }
      resultStatus =
        (result.status === 'limited'
          ? '已找到前 ' + result.results.length + ' 条，可能还有更多'
          : '共 ' + result.results.length + ' 条（扫描完成）') +
        '，' +
        Math.round(performance.now() - started) +
        'ms';
      prevButton.disabled = nextButton.disabled = !result.results.length;
      if (result.results.length) {
        search.next();
      }
      focus();
    } catch (error) {
      if (revision === ownRevision) {
        cancelButton.disabled = true;
        status.textContent = '搜索失败：' + String(error);
      }
    }
  }
  const dispose = () => {
    if (disposed) {
      return;
    }
    disposed = true;
    revision++;
    controller?.abort();
    controller = undefined;
    listeners.abort();
    search?.release();
    if (!table?.isReleased) {
      table?.release();
    }
    bar.remove();
    // 旧演示的重复释放不能清空后来创建的演示及其宿主。
    if ((window as any).tableInstance === table) {
      delete (window as any).tableInstance;
      host.innerHTML = '';
      host.style.height = previousHeight;
    }
    if ((window as any).__searchHighlightDemo?.dispose === dispose) {
      delete (window as any).__searchHighlightDemo;
    }
    if (disposeCurrentDemo === dispose) {
      disposeCurrentDemo = undefined;
    }
  };
  const listenerOptions = { signal: listeners.signal };
  bar.querySelector('#mode-small')!.addEventListener('click', () => rebuild('small'), listenerOptions);
  bar.querySelector('#mode-dense')!.addEventListener('click', () => rebuild('dense'), listenerOptions);
  bar.querySelector('#mode-large')!.addEventListener('click', () => rebuild('large'), listenerOptions);
  bar.querySelector('#sh-btn')!.addEventListener('click', runSearch, listenerOptions);
  input.addEventListener(
    'keydown',
    event => {
      if (event.key === 'Enter') {
        void runSearch();
      }
    },
    listenerOptions
  );
  cancelButton.addEventListener(
    'click',
    () => {
      controller?.abort();
      search.cancelSearch();
    },
    listenerOptions
  );
  prevButton.addEventListener(
    'click',
    () => {
      search.prev();
      focus();
    },
    listenerOptions
  );
  nextButton.addEventListener(
    'click',
    () => {
      search.next();
      focus();
    },
    listenerOptions
  );
  bar.querySelector('#sh-clear')!.addEventListener(
    'click',
    () => {
      resetSearch();
      input.value = '';
      status.textContent = '0/0';
    },
    listenerOptions
  );
  enabled.addEventListener(
    'change',
    () => {
      if (enabled.checked) {
        plugin.setQuery(activeKeyword);
        focus();
      } else {
        plugin.clearHighlights();
      }
    },
    listenerOptions
  );
  disposeCurrentDemo = dispose;
  rebuild(mode);
  return dispose;
}
