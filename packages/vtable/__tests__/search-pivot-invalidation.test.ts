import { PivotTable, PivotChart, TYPES } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { SearchHighlightPlugin } from '../../vtable-plugins/src/search-highlight';
import { createDiv } from './dom';

describe('透视数据与坐标变更的搜索协议', () => {
  let table: PivotTable | PivotChart;
  let search: SearchComponent;
  let host: HTMLElement;
  function create(chart = false, options: any = {}, searchOptions: any = {}) {
    host = createDiv();
    host.style.cssText = 'width:700px;height:400px';
    const optionsForTable = {
      container: host,
      rows: ['name'],
      columns: [],
      dataConfig: {},
      indicators: chart ? [] : ['amount'],
      records: chart ? [{ name: '111', amount: 111 }] : [{ name: 'A', amount: 111 }],
      ...options
    } as any;
    table = chart ? new PivotChart(optionsForTable) : new PivotTable(optionsForTable);
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: !chart, ...searchOptions });
  }
  afterEach(() => {
    search?.release();
    table?.release();
    host?.remove();
    jest.restoreAllMocks();
  });

  test.each([false, true])('同尺寸替换使已完成与在途快照失效（图表=%s）', async chart => {
    create(chart);
    expect((await search.searchAsync('111')).results.length).toBeGreaterThan(0);
    const revision = table.cellTextHighlightRevision;
    table.setRecords(chart ? [{ name: '222', amount: 222 }] : [{ name: 'A', amount: 222 }]);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
    const pending = search.searchAsync('222');
    table.setRecords(chart ? [{ name: '333', amount: 333 }] : [{ name: 'A', amount: 333 }]);
    expect((await pending).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test.each([false, true])('匹配回调内替换不能以complete发布旧值（图表=%s）', async chart => {
    let armed = false;
    create(
      chart,
      {},
      {
        queryMethod(query: string, value: unknown) {
          if (armed) {
            armed = false;
            table.setRecords(chart ? [{ name: '222', amount: 222 }] : [{ name: 'A', amount: 222 }]);
          }
          return String(value).includes(query);
        }
      }
    );
    armed = true;
    expect((await search.searchAsync('111')).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test.each([false, true])('替换前失效回调中的旧同步快照也会在收尾过期（图表=%s）', chart => {
    create(chart);
    let armed = true;
    let captured = -1;
    const remove = table.registerCellTextHighlight(
      '透视同步重入',
      () => undefined,
      () => {
        if (!armed) {
          return;
        }
        armed = false;
        search.search('111');
        captured = table.cellTextHighlightRevision;
      }
    );
    try {
      table.setRecords(chart ? [{ name: '222', amount: 222 }] : [{ name: 'A', amount: 222 }]);
      expect(captured).toBeGreaterThanOrEqual(0);
      expect(table.cellTextHighlightRevision).toBeGreaterThan(captured);
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test.each([false, true])('更新配置的完整变更范围在返回Promise前收尾（图表=%s）', async chart => {
    create(chart);
    await search.searchAsync('111');
    const revision = table.cellTextHighlightRevision;
    await table.updateOption({
      ...table.options,
      records: chart ? [{ name: '222', amount: 222 }] : [{ name: 'A', amount: 222 }]
    } as any);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
  });

  test('外部范围不会继续挂到替换后的指标文本', async () => {
    const plugin = new SearchHighlightPlugin();
    create(false, { plugins: [plugin] });
    const item = (await search.searchAsync('111')).results[0];
    plugin.setHighlights([{ col: item.col!, row: item.row!, ranges: [[0, 3]] }]);
    expect(table.getCellTextHighlight(item.col!, item.row!, '111')?.ranges).toEqual([[0, 3]]);
    table.setRecords([{ name: 'A', amount: 222 }]);
    expect(table.getCellValue(item.col!, item.row!)).toBe(222);
    expect(table.getCellTextHighlight(item.col!, item.row!, '222')).toBeUndefined();
  });

  test('筛选及指标编辑均使新异步查询检测到真实数据变化', async () => {
    create(false, {
      records: [
        { name: 'A', amount: 111 },
        { name: 'B', amount: 222 }
      ]
    });
    const cell = (await search.searchAsync('111')).results[0];
    (table as PivotTable).changeCellValue(cell.col!, cell.row!, '333');
    expect(search.next().results).toEqual([]);
    expect((await search.searchAsync('333')).results.length).toBeGreaterThan(0);
    (table as PivotTable).changeCellValues(cell.col!, cell.row!, [['444']]);
    expect(search.next().results).toEqual([]);
    await search.searchAsync('444');
    (table as PivotTable).updateFilterRules([{ filterKey: 'name', filteredValues: ['B'] }], true);
    expect(search.next().results).toEqual([]);
  });

  test('纯同值指标编辑不无谓取消有效快照', async () => {
    create();
    const cell = (await search.searchAsync('111')).results[0];
    const revision = table.cellTextHighlightRevision;
    (table as PivotTable).changeCellValue(cell.col!, cell.row!, '111');
    (table as PivotTable).changeCellValues(cell.col!, cell.row!, [['111']]);
    expect(table.cellTextHighlightRevision).toBe(revision);
    expect(search.next().results[0].value).toBe('111');
  });

  test('透视排序只更新坐标版本并清除旧导航', async () => {
    create(false, {
      records: [
        { name: 'B', amount: 111 },
        { name: 'A', amount: 222 }
      ]
    });
    await search.searchAsync('111');
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    (table as PivotTable).updateSortRules([{ sortField: 'name', sortType: TYPES.SortType.ASC }]);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test('透视折叠只更新坐标版本，在途普通坐标查询必须取消', async () => {
    create(false, {
      rows: ['name', 'child'],
      rowHierarchyType: 'tree',
      rowExpandLevel: 2,
      records: [
        { name: 'A', child: 'x', amount: 111 },
        { name: 'A', child: 'y', amount: 222 }
      ]
    });
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    const pending = search.searchAsync('111');
    table.toggleHierarchyState(0, 1);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect((await pending).status).toBe('cancelled');
  });

  test.each([false, true])('真实表头移动通过坐标协议失效（图表=%s）', async chart => {
    create(chart, {
      records: [
        { name: '111', amount: 111 },
        { name: '222', amount: 222 }
      ]
    });
    await search.searchAsync('111');
    const view = table.cellTextHighlightViewRevision;
    const source = table.getCellAddressByHeaderPaths({
      colHeaderPaths: [],
      rowHeaderPaths: [{ dimensionKey: 'name', value: '111' }],
      cellLocation: 'rowHeader'
    });
    const target = table.getCellAddressByHeaderPaths({
      colHeaderPaths: [],
      rowHeaderPaths: [{ dimensionKey: 'name', value: '222' }],
      cellLocation: 'rowHeader'
    });
    const moved = table._moveHeaderPosition(source, target);
    expect(moved).toBeTruthy();
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test('同尺寸透视翻页只更新坐标版本并撤销旧导航及外部范围', async () => {
    const plugin = new SearchHighlightPlugin();
    create(false, {
      plugins: [plugin],
      pagination: { currentPage: 0, perPageCount: 1 },
      records: [
        { name: 'A', amount: 111 },
        { name: 'B', amount: 222 }
      ]
    });
    const cell = (await search.searchAsync('111')).results[0];
    plugin.setHighlights([{ col: cell.col!, row: cell.row!, ranges: [[0, 3]] }]);
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    const pending = search.searchAsync('111');
    (table as PivotTable).updatePagination({ currentPage: 1, perPageCount: 1 });
    expect(table.getCellValue(cell.col!, cell.row!)).toBe(222);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect((await pending).status).toBe('cancelled');
    expect(search.next().results).toEqual([]);
    expect(table.getCellTextHighlight(cell.col!, cell.row!, '222')).toBeUndefined();
  });

  test('透视图节流更新在实际应用最新规则时再次失效', async () => {
    create(true, {
      records: [
        { name: '111', amount: 111 },
        { name: '222', amount: 222 }
      ]
    });
    (table as PivotChart).updateFilterRules([{ filterKey: 'name', filteredValues: ['111'] }]);
    await search.searchAsync('111');
    const revision = table.cellTextHighlightRevision;
    (table as PivotChart).updateFilterRules([{ filterKey: 'name', filteredValues: ['222'] }]);
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
  });

  test.each([false, true])('替换体抛错也会使中间快照过期并保留异常（图表=%s）', chart => {
    create(chart);
    const error = new Error('透视替换定向异常');
    let captured = -1;
    jest.spyOn((table as any).dataset, 'setRecords').mockImplementation(() => {
      search.search('111');
      captured = table.cellTextHighlightRevision;
      throw error;
    });
    expect(() => table.setRecords([{ name: 'A', amount: 222 }])).toThrow(error);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(captured);
    expect(search.next().results).toEqual([]);
  });
});
