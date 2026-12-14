import { ListTable, PivotTable, PivotChart } from '../src';
import { DataSource } from '../src/data/DataSource';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

describe('公开数据替换的搜索快照边界', () => {
  let table: ListTable;
  let search: SearchComponent;
  let container: HTMLElement;
  const create = (options: any = {}) => {
    container = createDiv();
    container.style.cssText = 'width:800px;height:400px';
    table = new ListTable({
      container,
      columns: [
        { field: 'name', width: 160, sort: true },
        { field: 'other', width: 160 }
      ],
      records: [
        { name: 'needle', other: 'x' },
        { name: 'aaa', other: 'y' }
      ],
      ...options
    });
    search = new SearchComponent({ table, skipHeader: true, highlightMode: 'none' });
  };
  afterEach(() => {
    search?.release();
    table?.release();
    container?.remove();
    jest.restoreAllMocks();
  });

  const mutations = ['替换记录', '排序', '换列', '翻页', '筛选', '替换数据源', '更新配置'] as const;
  type Mutations = typeof mutations;
  const mutate = (operation: Mutations[number]) => {
    switch (operation) {
      case '替换记录':
        return table.setRecords([{ name: 'gone' }, { name: 'aaa' }]);
      case '排序':
        return table.updateSortState({ field: 'name', order: 'asc' });
      case '换列':
        return table.updateColumns([
          { field: 'other', width: 160 },
          { field: 'name', width: 160 }
        ]);
      case '翻页':
        return table.updatePagination({ currentPage: 1, perPageCount: 1 });
      case '筛选':
        return table.updateFilterRules([{ filterKey: 'name', filteredValues: ['aaa'] }]);
      case '替换数据源':
        table.dataSource = new DataSource({ records: [{ name: 'gone' }, { name: 'aaa' }] });
        return;
      case '更新配置':
        return table.updateOption({ ...table.options, records: [{ name: 'gone' }, { name: 'aaa' }] });
    }
  };

  test.each(mutations)('%s：失效回调中的旧同步查询在收尾失效', operation => {
    create(operation === '翻页' ? { pagination: { perPageCount: 1, currentPage: 0 } } : {});
    let armed = true;
    let snapshotRevision = -1;
    let oldResults = 0;
    const remove = table.registerCellTextHighlight(
      '同步回调快照',
      () => undefined,
      () => {
        if (!armed) {
          return;
        }
        armed = false;
        oldResults = search.search('needle').results.length;
        snapshotRevision = table.cellTextHighlightRevision;
      }
    );
    try {
      mutate(operation);
      expect(oldResults).toBe(1);
      expect(table.cellTextHighlightRevision).toBeGreaterThan(snapshotRevision);
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test.each(mutations)('%s：失效回调中的异步查询不能发布中间快照', async operation => {
    create(operation === '翻页' ? { pagination: { perPageCount: 1, currentPage: 0 } } : {});
    let armed = true;
    let pending: ReturnType<SearchComponent['searchAsync']> | undefined;
    const remove = table.registerCellTextHighlight(
      '异步回调快照',
      () => undefined,
      () => {
        if (!armed) {
          return;
        }
        armed = false;
        pending = search.searchAsync('needle', { columns: [0] });
      }
    );
    try {
      await mutate(operation);
      expect(pending).toBeDefined();
      expect((await pending!).status).toBe('cancelled');
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test('收尾回调基于最终数据启动的新查询保持有效', () => {
    create();
    let notifications = 0;
    const remove = table.registerCellTextHighlight(
      '最终快照',
      () => undefined,
      () => {
        notifications++;
        search.search('needle');
      }
    );
    try {
      table.updateSortState({ field: 'name', order: 'asc' });
      expect(notifications).toBe(2);
      expect(search.next().results[0]).toMatchObject({ row: 2, value: 'needle' });
      expect(table.getCellValue(0, 2)).toBe('needle');
    } finally {
      remove();
    }
  });

  test('操作体抛错也使期间建立的快照失效，并保留原异常', () => {
    create();
    const error = new Error('排序回归异常');
    let snapshotRevision = -1;
    jest.spyOn(table.dataSource, 'sort').mockImplementation(() => {
      search.search('needle');
      snapshotRevision = table.cellTextHighlightRevision;
      throw error;
    });
    expect(() => table.updateSortState({ field: 'name', order: 'asc' })).toThrow(error);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(snapshotRevision);
    expect(search.next().results).toEqual([]);
  });

  test('仅更新排序图标不使有效查询失效', () => {
    create();
    search.search('needle');
    const revision = table.cellTextHighlightRevision;
    table.updateSortState({ field: 'name', order: 'asc' }, false);
    expect(table.cellTextHighlightRevision).toBe(revision);
    expect(search.next().results[0].value).toBe('needle');
  });

  test('替换树子记录的前置回调不能留下旧节点路径', () => {
    create({
      columns: [{ field: 'name', width: 160, tree: true }],
      hierarchyExpandLevel: 2,
      records: [{ name: 'root', children: [{ name: 'needle' }] }]
    });
    let armed = true;
    const remove = table.registerCellTextHighlight(
      '树节点快照',
      () => undefined,
      () => {
        if (armed) {
          armed = false;
          search.search('needle');
        }
      }
    );
    try {
      table.setRecordChildren([{ name: 'gone' }], 0, 1);
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test('业务渲染在重建期间启动的查询也在收尾失效', () => {
    let armed = false;
    let queried = false;
    create({
      customRender: (): null => {
        if (armed) {
          armed = false;
          queried = true;
          search.search('needle');
        }
        return null;
      }
    });
    armed = true;
    table.setRecords([{ name: 'needle' }, { name: 'aaa' }]);
    expect(queried).toBe(true);
    expect(search.next().results).toEqual([]);
  });

  test('三种表格构造返回时初始化标记已同步完成', () => {
    create();
    expect(table.cellTextHighlightDataReady).toBe(true);
    const others = [
      new PivotTable({
        container: createDiv(),
        rows: ['name'],
        columns: [],
        indicators: ['amount'],
        records: [{ name: 'A', amount: 1 }]
      }),
      new PivotChart({ container: createDiv(), rows: ['name'], columns: [], indicators: [], records: [] })
    ];
    try {
      others.forEach(other => expect(other.cellTextHighlightDataReady).toBe(true));
    } finally {
      others.forEach(other => other.release());
    }
  });
});
