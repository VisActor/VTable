import { ListTable } from '@visactor/vtable';
import { SearchComponent } from '@visactor/vtable-search';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { dealSort } from '../../../vtable/src/state/sort';
import { observeHighlight, observeTextLines } from './highlight-observation';

/** 使用真实数据更新入口验证取消与坐标失效。 */
export async function dataUpdateChecks() {
  const host = document.createElement('div');
  host.style.cssText = 'width:800px;height:400px';
  document.body.appendChild(host);
  const plugin = new SearchHighlightPlugin();
  const table = new ListTable({
    container: host,
    columns: [
      { field: 'c1', width: 160, sort: true },
      { field: 'c2', width: 160 }
    ],
    records: [],
    plugins: [plugin]
  });
  const search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
  const frames = () =>
    new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const records = () => [
    { c1: 'needle', c2: 'other' },
    { c1: 'aaa', c2: 'second' }
  ];
  try {
    const mutations = [];
    const operations = [
      { name: 'changeCellValue', run: () => table.changeCellValue(0, 1, 'gone', false, false) },
      {
        name: 'changeCellValueByRecord',
        run: () => table.changeCellValueByRecord(0, 'c1', 'gone', { triggerEvent: false })
      },
      { name: 'changeCellValues', run: () => table.changeCellValues(0, 1, [['gone']], false, false, true) },
      {
        name: 'changeCellValuesByRecords',
        run: () =>
          table.changeCellValuesByRecords([{ recordIndex: 0, field: 'c1', value: 'gone' }], { triggerEvent: false })
      },
      {
        name: 'changeCellValuesByRanges',
        run: () =>
          table.changeCellValuesByRanges(
            [{ start: { col: 0, row: 1 }, end: { col: 0, row: 1 } }],
            'gone',
            false,
            false,
            true
          )
      },
      { name: 'changeSourceCellValue', run: () => table.changeSourceCellValue(0, 'c1', 'gone') }
    ];
    for (const operation of operations) {
      table.setRecords(records());
      await search.searchAsync('needle', { columns: [0] });
      const before = table.cellTextHighlightRevision;
      await operation.run();
      mutations.push({
        name: operation.name,
        revisionChanged: table.cellTextHighlightRevision > before,
        remaining: search.next().results.length,
        actual: table.getCellValue(0, 1),
        neighbor: table.getCellValue(0, 2)
      });
    }
    table.setRecords(Array.from({ length: 10000 }, (_, index) => ({ c1: index ? 'other' : 'needle' })));
    let mutationAt = 0;
    const midscan = await search.searchAsync('needle', {
      columns: [0],
      timeSliceMs: 1,
      onProgress(progress) {
        if (!mutationAt && progress.scannedCells < progress.totalCells!) {
          mutationAt = progress.scannedCells;
          table.changeCellValue(0, 1, 'gone', false, false);
        }
      }
    });
    const inFlight = {
      status: midscan.status,
      mutationAt,
      published: search.queryResult.length,
      actual: table.getCellValue(0, 1)
    };

    const sourceRefresh = [];
    for (const batch of [false, true]) {
      table.setRecords(records());
      table.updateSortState({ field: 'c1', order: 'asc' });
      let eventRow: number | undefined;
      const listener = table.on('change_cell_values', () => {
        eventRow = search.search('aaa').results[0]?.row;
      });
      try {
        if (batch) {
          table.changeCellValuesByRecords([{ recordIndex: 0, field: 'c1', value: '000' }]);
        } else {
          table.changeCellValueByRecord(0, 'c1', '000');
        }
        sourceRefresh.push({
          batch,
          eventRow,
          afterRefreshValue: table.getCellValue(0, 2),
          remaining: search.next().results.length
        });
      } finally {
        table.off(listener);
      }
    }
    table.updateSortState(null);

    table.setRecords(records());
    plugin.setQuery('needle');
    await search.searchAsync('needle', { columns: [0] });
    plugin.setFocusCell({ col: 0, row: 1 });
    let before = table.cellTextHighlightRevision;
    dealSort(0, 0, table, new MouseEvent('click'));
    const uiSort = {
      revisionChanged: table.cellTextHighlightRevision > before,
      remaining: search.next().results.length,
      firstValue: table.getCellValue(0, 1),
      matchBackground: table.getCellTextHighlight(0, 2, 'needle')?.background
    };
    table.updateSortState(null);
    table.setRecords(records());
    plugin.setHighlights([{ col: 0, row: 1, ranges: [[0, 3]] }]);
    dealSort(0, 0, table, new MouseEvent('click'));
    const externalSort = {
      firstValue: table.getCellValue(0, 1),
      staleHighlight: !!table.getCellTextHighlight(0, 1, 'aaa')
    };

    table.updateSortState(null);
    table.setRecords(records());
    await search.searchAsync('needle', { columns: [0] });
    before = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    const rowMove = {
      revisionChanged: table.cellTextHighlightRevision > before,
      remaining: search.next().results.length,
      firstValue: table.getCellValue(0, 1)
    };
    table.setRecords(records());
    await search.searchAsync('needle', { columns: [0] });
    before = table.cellTextHighlightRevision;
    const moved = table.changeHeaderPosition({ source: { col: 0, row: 0 }, target: { col: 1, row: 0 } });
    const columnMove = {
      moved,
      revisionChanged: table.cellTextHighlightRevision > before,
      remaining: search.next().results.length,
      firstValue: table.getCellValue(0, 1)
    };

    table.updateColumns(Array.from({ length: 30 }, (_, col) => ({ field: 'c' + col, width: col === 2 ? 60 : 160 })));
    table.setRecords(
      Array.from({ length: 20 }, () =>
        Object.fromEntries(Array.from({ length: 30 }, (_, col) => ['c' + col, 'prefix needle suffix']))
      )
    );
    plugin.setQuery('needle');
    await frames();
    const read = () => {
      const mark = table.scenegraph.getCell(2, 1).getChildByName('text', true);
      return {
        type: mark?.type,
        text: observeTextLines(mark).join('\n'),
        ...observeHighlight(mark),
        maxLineWidth: (mark?.attribute as any)?.maxLineWidth
      };
    };
    const clipped = read();
    table.scrollLeft = 800;
    await frames();
    table.setColWidth(2, 160);
    await frames();
    table.scrollLeft = 0;
    await frames();
    const expanded = read();
    const geometry = { clipped, expanded };

    plugin.clearHighlights();
    table.setRecords(Array.from({ length: 512 }, () => ({ c0: 'data' })));
    const slices: { elapsed: number; calls: number }[] = [];
    let blockStart = 0;
    let calls = 0;
    const budgetSearch = new SearchComponent({
      table,
      highlightMode: 'none',
      skipHeader: true,
      queryMethod() {
        if (!calls) {
          blockStart = performance.now();
        }
        calls++;
        const until = performance.now() + 1;
        while (performance.now() < until) {
          /* 模拟每次1ms、低于8ms预算的业务匹配。 */
        }
        return false;
      }
    });
    try {
      const result = await budgetSearch.searchAsync('absent', {
        columns: [0],
        timeSliceMs: 8,
        onProgress() {
          if (calls) {
            slices.push({ elapsed: performance.now() - blockStart, calls });
          }
          calls = 0;
        }
      });
      return {
        mutations,
        inFlight,
        sourceRefresh,
        uiSort,
        externalSort,
        rowMove,
        columnMove,
        geometry,
        budget: {
          status: result.status,
          slices,
          maxBlockMs: Math.max(...slices.map(slice => slice.elapsed)),
          maxCalls: Math.max(...slices.map(slice => slice.calls))
        }
      };
    } finally {
      budgetSearch.release();
    }
  } finally {
    search.release();
    table.release();
    host.remove();
  }
}
