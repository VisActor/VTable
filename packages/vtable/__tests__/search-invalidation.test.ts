import { ListTable } from '../src';
import { createDiv } from './dom';

describe('增量数据接口使搜索高亮版本失效', () => {
  let table: ListTable;
  const createTable = (options: any = {}) => {
    const container = createDiv();
    container.style.width = '600px';
    container.style.height = '300px';
    table = new ListTable({
      container,
      columns: [{ field: 'name' }, { field: 'value' }],
      records: [
        { name: '甲', value: 3 },
        { name: '乙', value: 1 },
        { name: '丙', value: 2 }
      ],
      ...options
    });
    return table;
  };
  const expectInvalidated = (operation: () => void) => {
    const revision = table.cellTextHighlightRevision;
    operation();
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
  };
  afterEach(() => table?.release());

  test('所有增量入口在关闭事件时仍使已有搜索坐标失效', () => {
    createTable();
    const listener = jest.fn();
    table.on('add_record', listener);
    table.on('delete_record', listener);
    table.on('update_record', listener);
    expectInvalidated(() => table.addRecord({ name: '新增' }, 0, false));
    expectInvalidated(() => table.addRecords([{ name: '批量新增' }], 1, false));
    expectInvalidated(() => table.updateRecords([{ name: '替换' }], [0], false));
    expectInvalidated(() => table.deleteRecords([1], false));
    expect(listener).not.toHaveBeenCalled();
  });

  test('空操作及越界目标不递增版本，同对象更新仍使搜索失效', () => {
    createTable();
    const revision = table.cellTextHighlightRevision;
    table.addRecords([], undefined, false);
    table.updateRecords([], [], false);
    table.deleteRecords([], false);
    table.updateRecords([{ name: '越界' }], [99], false);
    table.deleteRecords([99], false);
    expect(table.cellTextHighlightRevision).toBe(revision);
    const record = table.records[0];
    record.name = '已原地修改';
    expectInvalidated(() => table.updateRecords([record], [0], false));
  });

  test('折叠树的深层节点更新和删除不依赖可见行数或根节点数量', () => {
    createTable({
      columns: [{ field: 'name', tree: true }],
      records: [{ name: '根', children: [{ name: '子0' }, { name: '子1', children: [{ name: '孙' }] }] }]
    });
    expectInvalidated(() => table.updateRecords([{ name: '孙更新' }], [[0, 1, 0]], false));
    expect(table.records[0].children[1].children[0].name).toBe('孙更新');
    expectInvalidated(() => table.addRecord({ name: '子新增' }, [0, 2], false));
    expectInvalidated(() => table.deleteRecords([[0, 2]], false));
    const revision = table.cellTextHighlightRevision;
    table.deleteRecords([[0, 9]], false);
    expect(table.cellTextHighlightRevision).toBe(revision);
  });

  test('排序和过滤后有效目标仍递增版本', () => {
    createTable({ sortState: { field: 'value', order: 'asc' } });
    expectInvalidated(() => table.updateRecords([{ name: '排序后替换', value: 4 }], [2], false));
    table.updateFilterRules([{ filterKey: 'value', filteredValues: [4] }]);
    expectInvalidated(() => table.updateRecords([{ name: '过滤后替换', value: 4 }], [0], false));
    expectInvalidated(() => table.deleteRecords([0], false));
  });

  test('不等长更新沿用底层写入行为并使版本失效', () => {
    createTable();
    expectInvalidated(() => table.updateRecords([], [0], false));
    expect(table.records[0]).toBeUndefined();
  });

  test('树更新末级越界沿用 splice 追加行为并使版本失效', () => {
    createTable({
      columns: [{ field: 'name', tree: true }],
      records: [{ name: '根', children: [{ name: '子' }] }]
    });
    expectInvalidated(() => table.updateRecords([{ name: '追加' }], [[0, 9]], false));
    expect(table.records[0].children.map((record: { name: string }) => record.name)).toEqual(['子', '追加']);
  });

  test('分组标题不失效，超过根节点数量的有效叶子路径更新和删除仍失效', () => {
    createTable({
      groupBy: ['category'],
      records: [
        { category: '同组', name: '甲' },
        { category: '同组', name: '乙' },
        { category: '同组', name: '丙' }
      ]
    });
    const revision = table.cellTextHighlightRevision;
    table.updateRecords([{ category: '同组', name: '标题不能更新' }], [0], false);
    table.deleteRecords([0], false);
    expect(table.cellTextHighlightRevision).toBe(revision);
    expectInvalidated(() => table.updateRecords([{ category: '同组', name: '叶子更新' }], [[0, 2]], false));
    expect(table.records[0].children[2].name).toBe('叶子更新');
    expectInvalidated(() => table.deleteRecords([[0, 2]], false));
    expect(table.records[0].children).toHaveLength(2);
  });
});
