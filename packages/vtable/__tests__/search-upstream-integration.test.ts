import { ListTable } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

describe('上游数据写入与搜索版本协议整合', () => {
  let table: ListTable;
  let search: SearchComponent;
  afterEach(() => {
    search?.release();
    table?.release();
    jest.restoreAllMocks();
  });

  test.each(['facts.qty', ['facts', 'qty']].flatMap(field => [false, true].map(batch => ({ field, batch }))))(
    '嵌套字段写入使搜索失效，重复写入不失效：%j',
    async ({ field, batch }) => {
      table = new ListTable({
        container: createDiv(),
        columns: [{ field, width: 160 }],
        records: [{ facts: { qty: 'needle' } }]
      });
      search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
      await search.searchAsync('needle');
      const before = table.cellTextHighlightRevision;
      const write = () => {
        if (batch) {
          table.changeCellValuesByRecords([{ recordIndex: 0, field, value: 'gone' }], {
            triggerEvent: false,
            autoRefresh: false
          });
        } else {
          table.changeCellValueByRecord(0, field, 'gone', { triggerEvent: false, autoRefresh: false });
        }
      };
      write();
      expect(table.getCellValue(0, 1)).toBe('gone');
      expect(table.cellTextHighlightRevision).toBeGreaterThan(before);
      expect(search.next().results).toEqual([]);
      const after = table.cellTextHighlightRevision;
      write();
      expect(table.cellTextHighlightRevision).toBe(after);
    }
  );

  test('字面点字段优先于嵌套字段并正确失效', async () => {
    const records = [{ 'facts.qty': 'needle', facts: { qty: 'nested' } }];
    table = new ListTable({ container: createDiv(), columns: [{ field: 'facts.qty', width: 160 }], records });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
    await search.searchAsync('needle');
    const before = table.cellTextHighlightRevision;
    table.changeCellValueByRecord(0, 'facts.qty', 'gone', { triggerEvent: false, autoRefresh: false });
    expect(records[0]).toEqual({ 'facts.qty': 'gone', facts: { qty: 'nested' } });
    expect(table.cellTextHighlightRevision).toBeGreaterThan(before);
    expect(search.next().results).toEqual([]);
  });

  test('派生分组视图保留可见坐标语义并在重分组后使导航失效', async () => {
    table = new ListTable({
      container: createDiv(),
      groupBy: ['category'],
      hierarchyExpandLevel: 2,
      columns: [
        { field: 'category', width: 160 },
        { field: 'name', width: 160 }
      ],
      records: [
        { category: 'A', name: 'needle' },
        { category: 'A', name: 'other' }
      ]
    });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
    const result = await search.searchAsync('needle', { columns: [1] });
    expect(result.results).toHaveLength(1);
    expect(result.results[0].indexNumber).toBeUndefined();
    expect(result.results[0].row).toBe(2);
    table.changeCellValueByRecord(0, 'category', 'B');
    // 先断言数量，避免失败时格式化包含完整表格实例的循环对象。
    expect(search.next().results.length).toBe(0);
  });

  test('批量异步字段写入恢复后使等待期间启动的搜索失效', async () => {
    table = new ListTable({
      container: createDiv(),
      columns: [{ field: 'name', width: 160 }],
      records: [{ name: 'needle' }, { name: 'needle' }]
    });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
    const original = table.dataSource.changeFieldValue.bind(table.dataSource);
    let finishSecond: () => void;
    jest.spyOn(table.dataSource, 'changeFieldValue').mockImplementation((...args) => {
      if (args[1] === 1) {
        return new Promise(resolve => {
          finishSecond = () => {
            original(...args);
            resolve('gone');
          };
        });
      }
      return original(...args);
    });
    const writing = table.changeCellValues(0, 1, [['gone'], ['gone']], false, false, true);
    expect(table.getCellValue(0, 1)).toBe('gone');
    const beforeSecond = table.cellTextHighlightRevision;
    const pending = search.searchAsync('needle');
    finishSecond!();
    expect(await writing).toEqual([[true], [true]]);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(beforeSecond);
    expect((await pending).status).toBe('cancelled');
    expect(search.next().results).toEqual([]);
  });
});
