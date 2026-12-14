import { ListTable } from '@visactor/vtable';
import type { ListTableConstructorOptions } from '@visactor/vtable/es/ts-types';
import { SearchComponent } from '@visactor/vtable-search';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { observeHighlight } from './highlight-observation';

function fixture(options: ListTableConstructorOptions) {
  const host = document.createElement('div');
  host.style.cssText = 'width:800px;height:400px';
  document.body.appendChild(host);
  const table = new ListTable({ container: host, ...options });
  const search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
  return {
    table,
    search,
    host,
    release() {
      search.release();
      table.release();
      host.remove();
    }
  };
}
const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** 验证公共入口及宽树、合并、冻结缓存的边界。 */
export async function treeMergeCacheChecks() {
  const columns = [{ field: 'name', width: 160, sort: true }];
  const tree = fixture({
    columns: [{ field: 'name', tree: true, width: 160 }],
    hierarchyExpandLevel: 2,
    records: [{ name: 'root', children: [{ name: 'needle' }] }]
  });
  let treeReplace;
  try {
    await tree.search.searchAsync('needle', { columns: [0] });
    const before = tree.table.cellTextHighlightRevision;
    tree.table.setRecordChildren([{ name: 'gone' }], 0, 1);
    treeReplace = {
      revisionChanged: tree.table.cellTextHighlightRevision > before,
      actual: tree.table.records[0].children[0].name,
      remaining: tree.search.next().results.length
    };
  } finally {
    tree.release();
  }

  const records = [{ name: 'needle' }, { name: 'aaa' }];
  const source = fixture({ columns, records, sortState: { field: 'name', order: 'asc' } });
  let publicRefresh;
  try {
    await source.search.searchAsync('needle', { columns: [0] });
    const before = source.table.cellTextHighlightRevision;
    records[0].name = '000';
    source.table.refreshAfterSourceChange();
    publicRefresh = {
      revisionChanged: source.table.cellTextHighlightRevision > before,
      rowTwo: source.table.getCellValue(0, 2),
      remaining: source.search.next().results.length
    };
  } finally {
    source.release();
  }

  const grouped = fixture({
    columns: [
      { field: 'category', width: 160 },
      { field: 'name', width: 160 }
    ],
    groupBy: ['category'],
    hierarchyExpandLevel: 2,
    records: [
      { category: 'A', name: 'first' },
      { category: 'A', name: 'second' },
      { category: 'B', name: 'needle' },
      { category: 'B', name: 'last' }
    ]
  });
  let groupView;
  try {
    const before = await grouped.search.searchAsync('needle', { columns: [1] });
    const dataRevision = grouped.table.cellTextHighlightRevision;
    const viewRevision = grouped.table.cellTextHighlightViewRevision;
    grouped.table.toggleHierarchyState(0, 1);
    groupView = {
      originalRow: before.results[0]?.row,
      rowThree: grouped.table.getCellValue(1, 3),
      dataUnchanged: grouped.table.cellTextHighlightRevision === dataRevision,
      viewChanged: grouped.table.cellTextHighlightViewRevision > viewRevision,
      remaining: grouped.search.next().results.length
    };
  } finally {
    grouped.release();
  }

  const stable = fixture({
    columns: [{ field: 'name', tree: true, width: 160 }],
    hierarchyExpandLevel: 1,
    records: [{ name: 'root', children: [{ name: 'needle first' }, { name: 'needle second' }] }]
  });
  let stablePaths;
  try {
    await stable.search.searchAsync('needle', { columns: [0] });
    const dataRevision = stable.table.cellTextHighlightRevision;
    const first = stable.search.next();
    const firstPath = first.results[first.index]?.indexNumber;
    const second = stable.search.next();
    stablePaths = {
      firstPath,
      secondPath: second.results[second.index]?.indexNumber,
      resultCount: second.results.length,
      dataUnchanged: stable.table.cellTextHighlightRevision === dataRevision
    };
  } finally {
    stable.release();
  }

  const wideColumns = Array.from({ length: 10000 }, (_, index) => ({
    field: 'c' + index,
    width: 100,
    ...(index ? {} : { tree: true })
  }));
  const wide = fixture({
    columns: wideColumns,
    records: [Object.fromEntries(wideColumns.map(column => [column.field, 'data']))]
  });
  let wideBudget;
  try {
    const original = (wide.search as any).asyncTreeCandidates;
    let generatedSteps = 0;
    let maxStepMs = 0;
    (wide.search as any).asyncTreeCandidates = function* (cols: number[]) {
      const generator = original.call(this, cols);
      while (true) {
        const start = performance.now();
        const next = generator.next();
        maxStepMs = Math.max(maxStepMs, performance.now() - start);
        generatedSteps++;
        if (next.done) {
          return;
        }
        yield next.value;
      }
    };
    const started = performance.now();
    const result = await wide.search.searchAsync('absent', { columns: [9999], timeSliceMs: 8 });
    wideBudget = {
      maxStepMs,
      generatedSteps,
      elapsed: performance.now() - started,
      status: result.status,
      scannedCells: result.scannedCells,
      matches: result.results.length
    };
  } finally {
    wide.release();
  }

  const frozen = [];
  for (const entry of ['method', 'property']) {
    const plugin = new SearchHighlightPlugin();
    const f = fixture({
      columns: Array.from({ length: 20 }, (_, col) => ({ field: 'c' + col, width: 160 })),
      records: Array.from({ length: 20 }, () =>
        Object.fromEntries(Array.from({ length: 20 }, (_, col) => ['c' + col, 'prefix needle suffix']))
      ),
      frozenColCount: 2,
      plugins: [plugin]
    });
    try {
      plugin.setQuery('needle');
      await frames();
      const geometry = f.table.cellTextHighlightGeometryRevision;
      if (entry === 'method') {
        f.table.setFrozenColCount(0);
      } else {
        f.table.frozenColCount = 0;
      }
      plugin.setQuery('prefix');
      await frames();
      frozen.push({
        entry,
        geometryChanged: f.table.cellTextHighlightGeometryRevision > geometry,
        cells: Array.from({ length: 5 }, (_, col) => ({
          col,
          visible: f.table.isCellTextHighlightVisible(col, 1),
          type: f.table.scenegraph.getCell(col, 1).getChildByName('text')?.type,
          ...observeHighlight(f.table.scenegraph.getCell(col, 1).getChildByName('text'))
        }))
      });
    } finally {
      f.release();
    }
  }

  const plugin = new SearchHighlightPlugin();
  const text = 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx needle';
  const merge = fixture({
    columns: Array.from({ length: 20 }, (_, col) => ({ field: 'c' + col, width: 80 })),
    records: Array.from({ length: 20 }, () => ({ c0: text })),
    plugins: [plugin],
    customMergeCell: [{ range: { start: { col: 0, row: 1 }, end: { col: 8, row: 1 } }, text }]
  });
  merge.host.style.width = '400px';
  merge.table.resize();
  let merged;
  try {
    const read = () => {
      const range = merge.table.getBodyVisibleColRange()!;
      return Array.from({ length: Math.min(range.colEnd, 8) - range.colStart + 1 }, (_, index) => {
        const col = range.colStart + index;
        const mark = merge.table.scenegraph.getCell(col, 1).getChildByName('text', true) as any;
        return {
          col,
          type: mark?.type,
          ...observeHighlight(mark)
        };
      });
    };
    plugin.setHighlights([{ col: 0, row: 1, ranges: [[41, 47]] }]);
    merge.table.scrollLeft = 240;
    await frames();
    const external = read();
    plugin.setFocusCell({ col: 0, row: 1 });
    await frames();
    const externalFocus = read();
    plugin.setQuery('needle');
    await frames();
    const query = read();
    plugin.setFocusCell({ col: 0, row: 1 });
    await frames();
    const queryFocus = read();
    merge.table.scrollLeft = 0;
    await frames();
    plugin.setFocusCell(null);
    await frames();
    merge.table.scrollLeft = 240;
    await frames();
    const unfocused = read();
    plugin.clearHighlights();
    await frames();
    merged = { external, externalFocus, query, queryFocus, unfocused, cleared: read() };
  } finally {
    merge.release();
  }
  return { treeReplace, publicRefresh, groupView, stablePaths, wideBudget, frozen, merged };
}
