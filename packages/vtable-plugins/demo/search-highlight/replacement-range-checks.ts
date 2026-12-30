import { ListTable } from '@visactor/vtable';
import { DataSource } from '../../../vtable/src/data/DataSource';
import { SearchComponent } from '@visactor/vtable-search';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { observeSearchStyledCellCount, observeHighlight } from './highlight-observation';

const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
function fixture(options: any = {}) {
  const host = document.createElement('div');
  host.style.cssText = 'width:720px;height:240px';
  document.body.appendChild(host);
  const table = new ListTable({
    container: host,
    columns: [
      { field: 'name', width: 180, sort: true },
      { field: 'other', width: 180 }
    ],
    records: [
      { name: 'needle', other: 'x' },
      { name: 'aaa', other: 'y' }
    ],
    ...options
  });
  return {
    table,
    host,
    release() {
      table.release();
      host.remove();
    }
  };
}

/** 使用真实构造和渲染回调验证替换、预配置范围与类型映射边界。 */
export async function replacementRangeChecks() {
  const replacements = [];
  for (const operation of ['records', 'sort', 'columns', 'page', 'filter', 'source', 'options']) {
    const f = fixture(operation === 'page' ? { pagination: { currentPage: 0, perPageCount: 1 } } : {});
    const search = new SearchComponent({ table: f.table, skipHeader: true, highlightMode: 'none' });
    let armed = true;
    let snapshotRevision = -1;
    let snapshotMatches = 0;
    const remove = f.table.registerCellTextHighlight(
      '前置回调回归',
      () => undefined,
      () => {
        if (!armed) {
          return;
        }
        armed = false;
        snapshotMatches = search.search('needle').results.length;
        snapshotRevision = f.table.cellTextHighlightRevision;
      }
    );
    try {
      switch (operation) {
        case 'records':
          f.table.setRecords([{ name: 'gone' }, { name: 'aaa' }]);
          break;
        case 'sort':
          f.table.updateSortState({ field: 'name', order: 'asc' });
          break;
        case 'columns':
          f.table.updateColumns([
            { field: 'other', width: 180 },
            { field: 'name', width: 180 }
          ]);
          break;
        case 'page':
          f.table.updatePagination({ currentPage: 1, perPageCount: 1 });
          break;
        case 'filter':
          f.table.updateFilterRules([{ filterKey: 'name', filteredValues: ['aaa'] }]);
          break;
        case 'source':
          f.table.dataSource = new DataSource({ records: [{ name: 'gone' }, { name: 'aaa' }] });
          break;
        case 'options':
          await f.table.updateOption({ ...f.table.options, records: [{ name: 'gone' }, { name: 'aaa' }] });
          break;
      }
      replacements.push({
        operation,
        snapshotMatches,
        snapshotRevision,
        finalRevision: f.table.cellTextHighlightRevision,
        remaining: search.next().results.length
      });
    } finally {
      remove();
      search.release();
      f.release();
    }
  }

  const initialReentry = [];
  for (const kind of ['async', 'sync', 'clear', 'overlap']) {
    let search!: SearchComponent;
    let armed = false;
    let pending: ReturnType<SearchComponent['searchAsync']> | undefined;
    const callbacks: string[] = [];
    const f = fixture({
      records: [{ name: kind === 'overlap' ? 'old new' : 'old' }, { name: 'old' }, { name: 'new' }],
      customRender: (): null => {
        if (armed) {
          armed = false;
          if (kind === 'async') {
            pending = search.searchAsync('new', { columns: [0] });
          } else if (kind === 'sync' || kind === 'overlap') {
            search.search('new');
          } else {
            search.clear();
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
      const baseFill = f.table.scenegraph.getCell(0, 2).attribute.fill;
      await search.searchAsync('old', { columns: [0] });
      const oldFill = f.table.scenegraph.getCell(0, 2).attribute.fill;
      callbacks.length = 0;
      armed = true;
      const result = await search.searchAsync('old', { columns: [0] });
      const inner = pending ? await pending : undefined;
      initialReentry.push({
        kind,
        status: result.status,
        innerStatus: inner?.status,
        callbacks,
        query: search.queryStr,
        values: search.queryResult.map(item => item.value),
        baseFill,
        oldFill,
        remainingOldFill: f.table.scenegraph.getCell(0, 2).attribute.fill,
        currentFill: f.table.scenegraph.getCell(0, 1).attribute.fill,
        expectedCurrentFill: f.table.getCellStyle(0, 1).bgColor,
        searchStyledCellCount: observeSearchStyledCellCount(f.table)
      });
    } finally {
      search?.release();
      f.release();
    }
  }

  const preconfigured = [];
  for (const merged of [false, true]) {
    const plugin = new SearchHighlightPlugin();
    plugin.setHighlights([{ col: merged ? 1 : 0, row: 1, ranges: [[0, 6]] }], 0);
    const f = fixture({
      plugins: [plugin],
      records: [{ name: 'needle gap needle', other: 'needle gap needle' }],
      ...(merged
        ? {
            customMergeCell: [
              { range: { start: { col: 0, row: 1 }, end: { col: 1, row: 1 } }, text: 'needle gap needle' }
            ]
          }
        : {})
    });
    try {
      // 必须在构造返回后立即检查和更新，不能依赖异步 INITIALIZED 事件修补状态。
      const initial = f.table.getCellTextHighlight(0, 1, 'needle gap needle');
      const ready = f.table.cellTextHighlightDataReady;
      const firstMark = f.table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
      const decoration = observeHighlight(firstMark);
      f.table.setRecords([{ name: 'gone', other: 'gone' }]);
      preconfigured.push({
        merged,
        ready,
        initial,
        decoration,
        registeredAfterReplacement: f.table.hasCellTextHighlight
      });
    } finally {
      f.release();
    }
  }

  const rangeWork = [];
  {
    const count = 4000;
    const value = 'a '.repeat(count);
    const plugin = new SearchHighlightPlugin();
    const f = fixture({
      columns: Array.from({ length: count }, (_, index) => ({ field: 'c' + index, width: 40 })),
      records: [{ c0: value }],
      plugins: [plugin],
      customMergeCell: [{ range: { start: { col: 0, row: 1 }, end: { col: count - 1, row: 1 } }, text: value }]
    });
    const normalize = SearchHighlightPlugin.normalizeRanges;
    let processed = 0;
    try {
      SearchHighlightPlugin.normalizeRanges = ranges => {
        processed += ranges.length;
        return normalize(ranges);
      };
      for (const size of [1000, 4000]) {
        processed = 0;
        const cells = Array.from({ length: size }, (_, col) => ({ col, row: 1, ranges: [[col * 2, col * 2 + 1]] }));
        const start = performance.now();
        plugin.setHighlights(cells);
        rangeWork.push({
          size,
          processed,
          elapsed: performance.now() - start,
          logicalRanges: f.table.getCellTextHighlight(0, 1, value)?.ranges.length
        });
      }
    } finally {
      SearchHighlightPlugin.normalizeRanges = normalize;
      f.release();
    }
  }

  const numeric = [];
  for (const value of [12345678, '12345678', false]) {
    const query = typeof value === 'boolean' ? 'se' : '78';
    const plugin = new SearchHighlightPlugin();
    const f = fixture({
      columns: [{ field: 'name', width: 700, style: { fontSize: 30 } }],
      records: [{ name: value }],
      plugins: [plugin],
      maxCharactersNumber: 3
    });
    const read = () => {
      const mark = f.table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
      return { text: mark.attribute.text, ...observeHighlight(mark) };
    };
    try {
      await frames();
      plugin.setQuery(query);
      await frames();
      const initial = read();
      plugin.setFocusCell({ col: 0, row: 1 });
      f.table.setColWidth(0, 600);
      await frames();
      numeric.push({ value, valueType: typeof value, query, initial, focused: read() });
    } finally {
      f.release();
    }
  }
  return { replacements, initialReentry, preconfigured, rangeWork, numeric };
}
