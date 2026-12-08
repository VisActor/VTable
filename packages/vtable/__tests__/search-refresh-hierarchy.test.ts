import { ListTable } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

describe('源刷新和层级视图的搜索失效', () => {
  let table: ListTable;
  let search: SearchComponent;
  const createTable = (options: any = {}) => {
    const container = createDiv();
    container.style.cssText = 'width:800px;height:400px';
    table = new ListTable({
      container,
      columns: [{ field: 'name', title: '名称', width: 160, sort: true }],
      records: [{ name: 'needle' }, { name: 'aaa' }],
      ...options
    });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
  };
  afterEach(() => {
    search?.release();
    table?.release();
    jest.restoreAllMocks();
  });

  test('公开源刷新作为显式源变更通知，更新数据版本并清除旧导航', async () => {
    const records = [{ name: 'needle' }, { name: 'aaa' }];
    createTable({ records, sortState: { field: 'name', order: 'asc' } });
    expect((await search.searchAsync('needle', { columns: [0] })).results[0].row).toBe(2);
    const revision = table.cellTextHighlightRevision;
    records[0].name = '000';
    table.refreshAfterSourceChange();
    expect(table.getCellValue(0, 2)).toBe('aaa');
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
  });

  test('公开刷新完成后再失效，也覆盖刷新过程中重入的同步搜索', () => {
    let reenter = false;
    const queried = jest.fn();
    createTable({
      columns: [
        {
          field: 'name',
          width: 160,
          customRender: (): null => {
            if (reenter) {
              reenter = false;
              queried();
              search.search('aaa');
            }
            return null;
          }
        }
      ]
    });
    reenter = true;
    table.refreshAfterSourceChange();
    expect(queried).toHaveBeenCalledTimes(1);
    expect(search.next().results).toEqual([]);
  });

  test('内部同值单条和批量自动刷新不无谓增加数据或视图版本', () => {
    createTable();
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    table.changeCellValueByRecord(0, 'name', 'needle');
    table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: 'needle' }]);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBe(view);
  });

  test('替换子记录使旧树路径命中和在途搜索失效，包括重复传入已原地修改的数组', async () => {
    createTable({
      columns: [{ field: 'name', tree: true, width: 160 }],
      hierarchyExpandLevel: 2,
      records: [{ name: 'root', children: [{ name: 'needle' }] }]
    });
    expect((await search.searchAsync('needle', { columns: [0] })).results).toHaveLength(1);
    const revision = table.cellTextHighlightRevision;
    table.setRecordChildren([{ name: 'gone' }], 0, 1);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(revision);
    expect(search.next().results).toEqual([]);
    const pending = search.searchAsync('gone', { columns: [0] });
    const children = table.records[0].children;
    children[0].name = 'updated';
    table.setRecordChildren(children, 0, 1);
    expect((await pending).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  function createGroupedTable() {
    createTable({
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
  }

  test('分组折叠只递增视图版本，但依赖可见行的旧导航不能继续使用', async () => {
    createGroupedTable();
    expect((await search.searchAsync('needle', { columns: [1] })).results[0].row).toBe(5);
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    table.toggleHierarchyState(0, 1);
    expect(table.getCellValue(1, 3)).toBe('needle');
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test('片段间折叠和展开后行数相同，普通/分组查询仍按视图版本取消', async () => {
    createGroupedTable();
    table.toggleHierarchyState(0, 4);
    const count = table.rowCount;
    const data = table.cellTextHighlightRevision;
    let now = 0;
    const original = table.getCellValue.bind(table);
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(table, 'getCellValue').mockImplementation((col, row) => {
      now++;
      return original(col, row);
    });
    let changed = false;
    const result = await search.searchAsync('first', {
      columns: [1],
      timeSliceMs: 3,
      onProgress() {
        if (changed) {
          return;
        }
        changed = true;
        table.toggleHierarchyState(0, 1);
        table.toggleHierarchyState(0, 2);
      }
    });
    expect(changed).toBe(true);
    expect(table.rowCount).toBe(count);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(result.status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test('原始树路径查询在纯展开/折叠后保持有效，next自身展开不清空后续导航', async () => {
    createTable({
      columns: [{ field: 'name', tree: true, width: 160 }],
      hierarchyExpandLevel: 1,
      records: [{ name: 'root', children: [{ name: 'needle1' }, { name: 'needle2' }] }]
    });
    const data = table.cellTextHighlightRevision;
    const result = await search.searchAsync('needle', { columns: [0] });
    expect(result.results).toHaveLength(2);
    expect(search.next().results[0].indexNumber).toEqual([0, 0]);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(search.next().index).toBe(1);
    expect(search.prev().index).toBe(0);
    const pending = search.searchAsync('needle', { columns: [0] });
    table.toggleHierarchyState(0, 1);
    expect((await pending).status).toBe('complete');
    expect(search.queryResult).toHaveLength(2);
  });

  test.each([
    ['嵌套表头和隐藏列', {}],
    ['嵌套表头和系列号偏移', { rowSeriesNumber: { title: '序号', width: 40 } }],
    ['转置表头', { transpose: true, rowSeriesNumber: { title: '序号', width: 40 } }]
  ])('%s 的字段映射与真实首个表头地址一致', async (_name, options) => {
    const record: Record<string, string> = { tree: 'root', value: '值', duplicate: '重复', hidden: '隐藏' };
    createTable({
      columns: [
        { field: 'tree', title: '树', tree: true, width: 160 },
        {
          title: '组',
          columns: [
            { field: 'hidden', title: '隐藏', hide: true, width: 160 },
            { field: 'value', title: '值', width: 160 },
            { field: 'duplicate', title: '重复一', width: 160 },
            { field: 'duplicate', title: '重复二', width: 160 }
          ]
        }
      ],
      records: [record],
      ...(options as object)
    });
    const fields = ['value', 'duplicate', 'tree', 'duplicate', 'hidden'];
    const expected = fields.flatMap(field => {
      const address = table.internalProps.layoutMap.getHeaderCellAddressByField(field);
      return address ? [[record[field], address.col]] : [];
    });
    const calls: [unknown, number][] = [];
    search.fieldsToSearch = fields;
    search.queryMethod = (_query, value, option) => {
      calls.push([value, option.col]);
      return false;
    };
    search.treeQueryMethod = () => false;
    await search.searchAsync('absent');
    expect(calls).toEqual(expected);
  });
});
