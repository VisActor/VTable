import { ListTable, PivotTable, PivotChart } from '@visactor/vtable';
import { SearchComponent } from '@visactor/vtable-search';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { observeSearchStyledCellCount } from './highlight-observation';

function createHost() {
  const host = document.createElement('div');
  host.style.cssText = 'width:720px;height:260px';
  document.body.appendChild(host);
  return host;
}

function listFixture(options: any = {}) {
  const host = createHost();
  const table = new ListTable({
    container: host,
    columns: [{ field: 'name', width: 180, sort: true }],
    records: [{ name: 'old' }, { name: 'new' }],
    ...options
  });
  return {
    table,
    release() {
      table.release();
      host.remove();
    }
  };
}

/** 使用真实公开入口与业务绘制验证搜索生命周期和数据异常收尾。 */
export async function searchLifecycleChecks() {
  let cancelRefresh;
  {
    let search!: SearchComponent;
    let armed = false;
    const rows: number[] = [];
    const f = listFixture({
      records: [{ name: 'old' }],
      customRender: (args: { row: number }): null => {
        if (armed) {
          rows.push(args.row);
          // 原实现会无限重排；护栏使失败案例也能及时返回报告。
          if (rows.length > 12) {
            throw new Error('纯取消补刷未终止');
          }
          search.cancelSearch();
        }
        return null;
      }
    });
    try {
      search = new SearchComponent({ table: f.table, skipHeader: true });
      const baseFill = f.table.scenegraph.getCell(0, 1).attribute.fill;
      await search.searchAsync('old', { columns: [0] });
      const oldFill = f.table.scenegraph.getCell(0, 1).attribute.fill;
      armed = true;
      search.clear();
      cancelRefresh = {
        rows,
        baseFill,
        oldFill,
        fill: f.table.scenegraph.getCell(0, 1).attribute.fill,
        expectedFill: f.table.getCellStyle(0, 1).bgColor,
        query: search.queryStr,
        remaining: search.queryResult.length,
        searchStyledCellCount: observeSearchStyledCellCount(f.table)
      };
    } finally {
      armed = false;
      search?.release();
      f.release();
    }
  }

  const releaseReentry = [];
  for (const kind of ['sync', 'async']) {
    let search!: SearchComponent;
    let armed = false;
    let attempts = 0;
    let inner: ReturnType<SearchComponent['searchAsync']> | undefined;
    let syncResults = -1;
    const callbacks: string[] = [];
    const f = listFixture({
      customRender: (): null => {
        if (armed) {
          armed = false;
          attempts++;
          if (kind === 'sync') {
            syncResults = search.search('new').results.length;
          } else {
            inner = search.searchAsync('new', { columns: [0] });
          }
        }
        return null;
      }
    });
    try {
      search = new SearchComponent({
        table: f.table,
        skipHeader: true,
        callback: result => callbacks.push(result.queryStr)
      });
      await search.searchAsync('old', { columns: [0] });
      callbacks.length = 0;
      armed = true;
      search.release();
      const innerResult = inner ? await inner : undefined;
      // 释放期间及释放后的新查询都必须停留在终止状态。
      const afterSync = search.search('new');
      const afterAsync = await search.searchAsync('new', { columns: [0] });
      releaseReentry.push({
        kind,
        attempts,
        syncResults,
        innerStatus: innerResult?.status,
        innerResults: innerResult?.results.length,
        afterSyncResults: afterSync.results.length,
        afterAsyncStatus: afterAsync.status,
        query: search.queryStr,
        remaining: search.queryResult.length,
        searchStyledCellCount: observeSearchStyledCellCount(f.table),
        callbacks
      });
    } finally {
      armed = false;
      search?.release();
      f.release();
    }
  }

  const pivotReplacement = [];
  for (const chart of [false, true]) {
    const host = createHost();
    const plugin = new SearchHighlightPlugin();
    const records = (value: number) => [{ name: chart ? String(value) : 'A', amount: value }];
    const options = {
      container: host,
      rows: ['name'],
      columns: [] as string[],
      // 透视图扫描真实维度表头；该目标按插件规则不高亮，不代表图表内部标签支持文字高亮。
      indicators: chart ? [] : ['amount'],
      records: records(111),
      plugins: [plugin]
    };
    const table = chart ? new PivotChart(options) : new PivotTable(options);
    let invalidationNotifications = 0;
    const removeInvalidation = chart
      ? table.registerCellTextHighlight(
          '透视图替换失效通知',
          () => undefined,
          () => invalidationNotifications++
        )
      : (): void => undefined;
    let armed = false;
    let replacements = 0;
    const callbacks: string[] = [];
    const search = new SearchComponent({
      table,
      skipHeader: !chart,
      highlightMode: 'none',
      callback: result => callbacks.push(result.queryStr),
      queryMethod: (query, value) => {
        if (armed) {
          armed = false;
          replacements++;
          table.setRecords(records(333));
        }
        return String(value).includes(query);
      }
    });
    try {
      const first = await search.searchAsync('111');
      const cell = first.results.find(item => item.value === '111');
      if (cell?.col === undefined || cell.row === undefined) {
        throw new Error('透视检查未建立真实文字命中');
      }
      const { col, row } = cell;
      plugin.setHighlights([{ col, row, ranges: [[0, 3]] }]);
      const initialHighlight = table.getCellTextHighlight(col, row, '111') ?? null;
      const initialRanges = initialHighlight?.ranges;
      const targetIsHeader = table.isHeader(col, row);
      const before = table.cellTextHighlightRevision;
      table.setRecords(records(222));
      const afterCompleted = table.cellTextHighlightRevision;
      const completedNotifications = invalidationNotifications;
      const completedRemaining = search.next().results.length;
      const completedValue = String(table.getCellValue(col, row));
      const completedHighlight = table.getCellTextHighlight(col, row, completedValue) ?? null;
      const second = await search.searchAsync('222');
      plugin.setHighlights([{ col, row, ranges: [[0, 3]] }]);
      callbacks.length = 0;
      armed = true;
      const inFlight = await search.searchAsync('222');
      const inFlightValue = String(table.getCellValue(col, row));
      pivotReplacement.push({
        chart,
        targetKind: chart ? 'dimension-header' : 'body-indicator',
        targetIsHeader,
        initialHighlight,
        initialMatches: first.results.length,
        initialRanges,
        before,
        afterCompleted,
        completedNotifications,
        completedRemaining,
        completedValue,
        completedHighlight,
        secondMatches: second.results.length,
        replacements,
        inFlightStatus: inFlight.status,
        inFlightRemaining: search.next().results.length,
        inFlightValue,
        inFlightHighlight: table.getCellTextHighlight(col, row, inFlightValue) ?? null,
        finalRevision: table.cellTextHighlightRevision,
        finalNotifications: invalidationNotifications,
        callbacks
      });
    } finally {
      removeInvalidation();
      search.release();
      table.release();
      host.remove();
    }
  }

  const sourceRefreshError = [];
  for (const batch of [false, true]) {
    let fail = false;
    let triggerRefresh = false;
    let renderThrows = 0;
    let caught: unknown;
    const failure = new Error('源重排业务绘制失败');
    const f = listFixture({
      records: [{ name: 'needle' }, { name: 'aaa' }],
      sortState: { field: 'name', order: 'asc' },
      customRender: (): null => {
        if (fail) {
          fail = false;
          renderThrows++;
          throw failure;
        }
        return null;
      }
    });
    const write = () => {
      if (batch) {
        f.table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: '000' }]);
      } else {
        f.table.changeCellValueByRecord(0, 'name', '000');
      }
    };
    const search = new SearchComponent({
      table: f.table,
      skipHeader: true,
      highlightMode: 'none',
      queryMethod: (query, value) => {
        if (triggerRefresh) {
          triggerRefresh = false;
          fail = true;
          try {
            write();
          } catch (error) {
            caught = error;
          }
        }
        return String(value).includes(query);
      }
    });
    try {
      f.table.changeCellValueByRecord(0, 'name', '000', { triggerEvent: false, autoRefresh: false });
      const beforeData = f.table.cellTextHighlightRevision;
      const beforeView = f.table.cellTextHighlightViewRevision;
      triggerRefresh = true;
      const result = await search.searchAsync('aaa');
      sourceRefreshError.push({
        batch,
        status: result.status,
        remaining: search.next().results.length,
        errorPreserved: caught === failure,
        errorMessage: caught instanceof Error ? caught.message : String(caught),
        renderThrows,
        beforeData,
        afterData: f.table.cellTextHighlightRevision,
        beforeView,
        afterView: f.table.cellTextHighlightViewRevision,
        values: [f.table.getCellValue(0, 1), f.table.getCellValue(0, 2)]
      });
    } finally {
      fail = false;
      search.release();
      f.release();
    }
  }

  let pagination;
  {
    const host = createHost();
    const plugin = new SearchHighlightPlugin();
    const table = new PivotTable({
      container: host,
      rows: ['name'],
      columns: [],
      indicators: ['amount'],
      pagination: { currentPage: 0, perPageCount: 1 },
      records: [
        { name: 'A', amount: 111 },
        { name: 'B', amount: 222 }
      ],
      plugins: [plugin]
    });
    const search = new SearchComponent({ table, skipHeader: true, highlightMode: 'none' });
    try {
      const initial = await search.searchAsync('111');
      const cell = initial.results.find(item => item.value === '111');
      if (cell?.col === undefined || cell.row === undefined) {
        throw new Error('透视分页未建立首页文字命中');
      }
      const { col, row } = cell;
      plugin.setHighlights([{ col, row, ranges: [[0, 3]] }]);
      const initialRanges = table.getCellTextHighlight(col, row, '111')?.ranges;
      const beforeData = table.cellTextHighlightRevision;
      const beforeView = table.cellTextHighlightViewRevision;
      const pending = search.searchAsync('111');
      table.updatePagination({ currentPage: 1, perPageCount: 1 });
      const result = await pending;
      pagination = {
        initialRanges,
        status: result.status,
        beforeData,
        afterData: table.cellTextHighlightRevision,
        beforeView,
        afterView: table.cellTextHighlightViewRevision,
        value: table.getCellValue(col, row),
        remaining: search.next().results.length,
        highlight: table.getCellTextHighlight(col, row, '222') ?? null
      };
    } finally {
      search.release();
      table.release();
      host.remove();
    }
  }

  const synchronousRelease = [];
  for (const kind of ['flat', 'tree-field', 'tree-node']) {
    const tree = kind !== 'flat';
    const f = listFixture({
      columns: [{ field: 'name', width: 180, ...(tree ? { tree: true } : {}) }],
      records: [{ name: 'old', ...(tree ? { children: [{ name: 'child' }] } : {}) }, { name: 'later' }]
    });
    let search!: SearchComponent;
    let released = false;
    let queryCalls = 0;
    let treeCalls = 0;
    let callsAfterRelease = 0;
    const callbacks: string[] = [];
    const release = () => {
      search.release();
      released = true;
    };
    try {
      search = new SearchComponent({
        table: f.table,
        skipHeader: true,
        highlightMode: 'none',
        fieldsToSearch: ['name'],
        callback: result => callbacks.push(result.queryStr),
        queryMethod: (query, value) => {
          queryCalls++;
          if (released) {
            callsAfterRelease++;
          }
          if (kind === 'tree-node') {
            return false;
          }
          release();
          return String(value).includes(query);
        },
        ...(kind === 'tree-node'
          ? {
              treeQueryMethod: () => {
                treeCalls++;
                if (released) {
                  callsAfterRelease++;
                }
                release();
                return true;
              }
            }
          : {})
      });
      const result = search.search('old');
      synchronousRelease.push({
        kind,
        queryCalls,
        treeCalls,
        callsAfterRelease,
        returned: result.results.length,
        query: search.queryStr,
        remaining: search.queryResult.length,
        callbacks
      });
    } finally {
      search?.release();
      f.release();
    }
  }
  return { cancelRefresh, releaseReentry, pivotReplacement, sourceRefreshError, pagination, synchronousRelease };
}
