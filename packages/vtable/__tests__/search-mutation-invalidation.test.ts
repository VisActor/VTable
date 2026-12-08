import { ListTable } from '../src';
import { DataSource } from '../src/data';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';
import { dealSort } from '../src/state/sort';
import { endMoveCol } from '../src/state/cell-move';

describe('真实写入与重排使搜索快照失效', () => {
  let table: ListTable;
  let search: SearchComponent;
  const createTable = (options: any = {}) => {
    const container = createDiv();
    container.style.width = '600px';
    container.style.height = '300px';
    table = new ListTable({
      container,
      columns: [
        { field: 'name', title: '名称', width: 160, sort: true },
        { field: 'other', title: '其他', width: 160 }
      ],
      records: [
        { name: 'needle', other: '首行' },
        { name: 'aaa', other: '次行' }
      ],
      ...options
    });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
    return table;
  };
  afterEach(() => {
    search?.release();
    table?.release();
  });

  const silentWrites: [string, (table: ListTable) => unknown][] = [
    ['单格', table => table.changeCellValue(0, 1, 'gone', false, false)],
    ['批量', table => table.changeCellValues(0, 1, [['gone']], false, false, true)],
    [
      '离散范围',
      table =>
        table.changeCellValuesByRanges(
          [{ start: { col: 0, row: 1 }, end: { col: 0, row: 1 } }],
          'gone',
          false,
          false,
          true
        )
    ],
    ['源记录', table => table.changeCellValueByRecord(0, 'name', 'gone', { triggerEvent: false })],
    [
      '批量源记录',
      table =>
        table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: 'gone' }], { triggerEvent: false })
    ]
  ];

  test.each(silentWrites)('%s 静默写入使已完成导航与在途搜索失效', async (_name, write) => {
    createTable();
    expect((await search.searchAsync('needle', { columns: [0] })).results).toHaveLength(1);
    const listener = jest.fn();
    table.on('change_cell_value', listener);
    table.on('change_cell_values', listener);
    const revision = table.cellTextHighlightRevision;
    await write(table);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(table.getCellValue(0, 1)).toBe('gone');
    expect(search.next().results).toEqual([]);
    expect(listener).not.toHaveBeenCalled();

    table.setRecords([{ name: 'needle' }, { name: 'aaa' }]);
    const pending = search.searchAsync('needle', { columns: [0] });
    await write(table);
    expect((await pending).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test('扫描片段间的真实静默修改不能发布已经失效的命中', async () => {
    createTable();
    table.setRecords(Array.from({ length: 32 }, (_, index) => ({ name: index ? '其他' : 'needle' })));
    const original = table.getCellValue.bind(table);
    let now = 0;
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    const getValue = jest.spyOn(table, 'getCellValue').mockImplementation((col, row) => {
      now++;
      return original(col, row);
    });
    try {
      const result = await search.searchAsync('needle', {
        columns: [0],
        timeSliceMs: 8,
        onProgress: () => table.changeCellValue(0, 1, 'gone', false, false)
      });
      expect(result.status).toBe('cancelled');
      expect(result.scannedCells).toBeLessThan(33);
      expect(search.queryResult).toEqual([]);
      expect(search.next().results).toEqual([]);
    } finally {
      getValue.mockRestore();
      clock.mockRestore();
    }
  });

  test('源字段原值比较发生在实际修改前，源写入及别名均更新版本', () => {
    createTable();
    const changed = jest.fn();
    table.on('change_cell_value', changed);
    let revision = table.cellTextHighlightRevision;
    table.changeSourceCellValue(0, 'name', '直接源写入');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(table.getCellValue(0, 1)).toBe('直接源写入');
    expect(table.getCellValue(0, 2)).toBe('aaa');
    expect(changed.mock.calls[0][0]).toMatchObject({ currentValue: 'needle', changedValue: '直接源写入' });
    revision = table.cellTextHighlightRevision;
    table.changeSourceCellValue(0, 'name', '直接源写入');
    expect(table.cellTextHighlightRevision).toBe(revision);
    revision = table.cellTextHighlightRevision;
    table.changeCellValueBySource(0, 'name', '源别名', false);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    revision = table.cellTextHighlightRevision;
    table.changeCellValuesBySource([{ recordIndex: 0, field: 'name', value: '批量源别名' }], false);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
  });

  test.each(['单条', '批量'])('源%s写入事件后的自动重排使事件内启动的同步搜索失效', mode => {
    createTable();
    table.updateSortState({ field: 'name', order: 'asc' });
    let eventRevision = -1;
    let eventRow = -1;
    const listener = table.on('change_cell_values', () => {
      eventRow = search.search('aaa').results[0].row;
      eventRevision = table.cellTextHighlightRevision;
    });
    try {
      if (mode === '单条') {
        table.changeCellValueByRecord(0, 'name', '000');
      } else {
        table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: '000' }]);
      }
      expect(eventRow).toBe(1);
      expect(table.getCellValue(0, 2)).toBe('aaa');
      expect(table.cellTextHighlightRevision).toBeGreaterThan(eventRevision);
      expect(search.next().results).toEqual([]);
    } finally {
      table.off(listener);
    }
  });

  test.each(['单条', '批量'])('源%s同值自动刷新不使版本无条件增长', mode => {
    createTable();
    table.updateSortState({ field: 'name', order: 'asc' });
    const revision = table.cellTextHighlightRevision;
    if (mode === '单条') {
      table.changeCellValueByRecord(0, 'name', 'needle');
    } else {
      table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: 'needle' }]);
    }
    expect(table.cellTextHighlightRevision).toBe(revision);
  });

  test.each(['单条', '批量'])('源%s写入事件内启动的异步搜索也会在自动重排后取消', async mode => {
    createTable();
    table.updateSortState({ field: 'name', order: 'asc' });
    let pending!: ReturnType<SearchComponent['searchAsync']>;
    const listener = table.on('change_cell_values', () => {
      pending = search.searchAsync('aaa', { columns: [0] });
    });
    try {
      if (mode === '单条') {
        table.changeCellValueByRecord(0, 'name', '000');
      } else {
        table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: '000' }]);
      }
      expect((await pending).status).toBe('cancelled');
      expect(search.queryResult).toEqual([]);
    } finally {
      table.off(listener);
    }
  });

  test('同值、拒绝编辑、空批次和不支持的源字段不更新版本', async () => {
    createTable();
    const revision = table.cellTextHighlightRevision;
    table.changeCellValue(0, 1, 'needle', false, false);
    table.changeCellValue(0, 1, '拒绝写入', true, false);
    await table.changeCellValues(0, 1, [['needle']], false, false, true);
    await table.changeCellValuesByRanges([], '忽略', false, false, true);
    table.changeCellValueByRecord(0, 'name', 'needle', { triggerEvent: false });
    table.changeCellValueByRecord(0, null, '忽略', { triggerEvent: false });
    table.changeCellValuesByRecords([], { triggerEvent: false });
    const isEditable = jest.spyOn(table, 'isHasEditorDefine').mockReturnValue(true);
    const getEditor = jest.spyOn(table, 'getEditor').mockReturnValue({ validateValue: async () => false } as any);
    try {
      await table.changeCellValues(0, 1, [['校验拒绝']], true, false, true);
    } finally {
      isEditable.mockRestore();
      getEditor.mockRestore();
    }
    expect(table.cellTextHighlightRevision).toBe(revision);
  });

  test('折叠树的源字段写入按路径失效，不依赖目标节点可见', () => {
    createTable({
      columns: [{ field: 'name', title: '名称', tree: true, width: 160 }],
      records: [{ name: '根', children: [{ name: '隐藏子节点' }] }]
    });
    const revision = table.cellTextHighlightRevision;
    table.changeCellValueByRecord([0, 0], 'name', '已修改', { triggerEvent: false });
    expect(table.records[0].children[0].name).toBe('已修改');
    expect(table.records[0].name).toBe('根');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
  });

  test('异步校验的后续写入使两次写入之间启动的查询失效', async () => {
    createTable();
    let releaseFirst!: (value: boolean) => void;
    let releaseSecond!: (value: boolean) => void;
    const validateValue = jest
      .fn()
      .mockImplementationOnce(() => new Promise<boolean>(resolve => (releaseFirst = resolve)))
      .mockImplementationOnce(() => new Promise<boolean>(resolve => (releaseSecond = resolve)));
    const isEditable = jest.spyOn(table, 'isHasEditorDefine').mockReturnValue(true);
    const getEditor = jest.spyOn(table, 'getEditor').mockReturnValue({ validateValue } as any);
    try {
      const updating = table.changeCellValues(0, 1, [['第一次'], ['第二次']], true, false, true);
      releaseFirst(true);
      await Promise.resolve();
      expect(validateValue).toHaveBeenCalledTimes(2);
      const revision = table.cellTextHighlightRevision;
      const pending = search.searchAsync('aaa', { columns: [0] });
      releaseSecond(true);
      await updating;
      expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
      expect((await pending).status).toBe('cancelled');
    } finally {
      isEditable.mockRestore();
      getEditor.mockRestore();
    }
  });

  test('用户实际排序入口取消旧导航和在途任务，拦截排序时不失效', async () => {
    createTable();
    await search.searchAsync('needle', { columns: [0] });
    const revision = table.cellTextHighlightRevision;
    dealSort(0, 0, table, new MouseEvent('click'));
    expect(table.getCellValue(0, 1)).toBe('aaa');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
    const pending = search.searchAsync('needle', { columns: [0] });
    dealSort(0, 0, table, new MouseEvent('click'));
    expect((await pending).status).toBe('cancelled');
    const stopped = table.on('sort_click', () => false);
    const beforeStopped = table.cellTextHighlightRevision;
    dealSort(0, 0, table, new MouseEvent('click'));
    expect(table.cellTextHighlightRevision).toBe(beforeStopped);
    table.off(stopped);
  });

  test('实际记录重排失效，同位重排及排序状态禁止重排不失效', async () => {
    createTable();
    await search.searchAsync('needle', { columns: [0] });
    const revision = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    expect(table.getCellValue(0, 1)).toBe('aaa');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
    const beforeSame = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 1);
    expect(table.cellTextHighlightRevision).toBe(beforeSame);
    table.updateSortState({ field: 'name', order: 'asc' });
    const beforeSorted = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    expect(table.cellTextHighlightRevision).toBe(beforeSorted);
  });

  test('重排首尾引用相同仍使中间已经移动的搜索坐标失效', async () => {
    const shared = { name: '同一对象' };
    const needle = { name: 'needle' };
    createTable({ records: [shared, shared, needle, shared] });
    expect((await search.searchAsync('needle', { columns: [0] })).results[0].row).toBe(3);
    const revision = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 4);
    expect(table.records[0]).toBe(shared);
    expect(table.records[3]).toBe(shared);
    expect(table.records).toEqual([shared, needle, shared, shared]);
    expect(table.getCellValue(0, 2)).toBe('needle');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
  });

  test('实际重排只调用一次可移动回调，拒绝时保持版本和顺序', () => {
    const records = [{ name: '甲' }, { name: '乙' }];
    const canChangeOrder = jest.fn(() => true);
    createTable({ records: undefined, dataSource: new DataSource({ records, canChangeOrder }) });
    const revision = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    expect(canChangeOrder).toHaveBeenCalledTimes(1);
    expect(canChangeOrder).toHaveBeenCalledWith(0, 1);
    expect(records.map(record => record.name)).toEqual(['乙', '甲']);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    canChangeOrder.mockClear().mockReturnValue(false);
    const beforeRejected = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    expect(canChangeOrder).toHaveBeenCalledTimes(1);
    expect(records.map(record => record.name)).toEqual(['乙', '甲']);
    expect(table.cellTextHighlightRevision).toBe(beforeRejected);
  });

  test('排序状态下自定义重排委托仍优先执行且使搜索失效', async () => {
    const records = [{ name: 'needle' }, { name: 'aaa' }];
    const canChangeOrder = jest.fn(() => false);
    const changeOrder = jest.fn((sourceIndex: number, targetIndex: number) => {
      const [record] = records.splice(sourceIndex, 1);
      records.splice(targetIndex, 0, record);
    });
    createTable({ records: undefined, dataSource: new DataSource({ records, canChangeOrder, changeOrder }) });
    table.updateSortState({ field: 'name', order: 'asc' });
    await search.searchAsync('needle', { columns: [0] });
    const revision = table.cellTextHighlightRevision;
    table.changeRecordOrder(1, 2);
    expect(changeOrder).toHaveBeenCalledTimes(1);
    expect(changeOrder).toHaveBeenCalledWith(0, 1);
    expect(canChangeOrder).not.toHaveBeenCalled();
    expect(records.map(record => record.name)).toEqual(['aaa', 'needle']);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
  });

  test('数据源保持 void 返回的自定义重排覆写仍能使搜索失效', async () => {
    createTable();
    await search.searchAsync('needle', { columns: [0] });
    const changeOrder = jest.spyOn(table.dataSource, 'changeOrder').mockImplementation((sourceIndex, targetIndex) => {
      const [record] = table.records.splice(sourceIndex, 1);
      table.records.splice(targetIndex, 0, record);
    });
    try {
      const revision = table.cellTextHighlightRevision;
      table.changeRecordOrder(1, 2);
      expect(changeOrder).toHaveBeenCalledTimes(1);
      expect(table.getCellValue(0, 1)).toBe('aaa');
      expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
      expect(search.next().results).toEqual([]);
    } finally {
      changeOrder.mockRestore();
    }
  });

  test('公开表头重排与真实拖拽入口均清除旧列导航', async () => {
    createTable();
    await search.searchAsync('needle', { columns: [0] });
    const revision = table.cellTextHighlightRevision;
    expect(table.changeHeaderPosition({ source: { col: 0, row: 0 }, target: { col: 1, row: 0 } })).toBe(true);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(table.getCellValue(0, 1)).toBe('首行');
    expect(search.next().results).toEqual([]);
    await search.searchAsync('needle', { columns: [1] });
    const beforeDrag = table.cellTextHighlightRevision;
    Object.assign(table.stateManager.columnMove, {
      moving: true,
      colSource: 1,
      rowSource: 0,
      colTarget: 0,
      rowTarget: 0,
      movingColumnOrRow: 'column'
    });
    expect(endMoveCol(table.stateManager)).toBe(true);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(beforeDrag);
    expect(table.getCellValue(0, 1)).toBe('needle');
    expect(search.next().results).toEqual([]);
    const beforeSame = table.cellTextHighlightRevision;
    expect(table.changeHeaderPosition({ source: { col: 0, row: 0 }, target: { col: 0, row: 0 } })).toBe(false);
    expect(table.cellTextHighlightRevision).toBe(beforeSame);
  });
});
