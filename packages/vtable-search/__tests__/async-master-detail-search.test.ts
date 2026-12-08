import { SearchComponent } from '../src';

function createTable(values: string[][]) {
  return {
    id: '同名表格',
    options: { columns: values[0].map((_, index) => ({ field: `c${index}` })) },
    rowCount: values.length + 1,
    colCount: values[0].length,
    isReleased: false,
    cellTextHighlightRevision: 0,
    cellTextHighlightViewRevision: 0,
    isHeader: (_col: number, row: number) => row === 0,
    getCellValue: jest.fn((col: number, row: number) => (row === 0 ? '表头' : values[row - 1][col])),
    getCellRange: jest.fn((col: number, row: number) => ({ start: { col, row }, end: { col, row } })),
    scenegraph: { updateCellContent: jest.fn(), updateNextFrame: jest.fn() },
    getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: values.length }),
    getBodyVisibleColRange: () => ({ colStart: 0, colEnd: values[0].length - 1 }),
    scrollToCell: jest.fn()
  };
}

function createMaster(values: string[][], detail: ReturnType<typeof createTable>) {
  return Object.assign(createTable(values), {
    internalProps: { subTableInstances: new Map([[0, detail]]) }
  });
}

describe('异步主从表快照', () => {
  test('共享结果上限并保留表归属、唯一表标识和父行', async () => {
    const detail = createTable([['命中子表0', '命中子表1']]);
    const table = createMaster([['命中主表0', '命中主表1']], detail);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true });
    const result = await search.searchAsync('命中', { maxResults: 3 });
    expect(result.status).toBe('limited');
    expect(result.totalCells).toBe(8);
    expect(result.results).toHaveLength(3);
    expect(result.results.map(item => item.table)).toEqual([table, table, detail]);
    expect(result.results[2].parentRow).toBe(0);
    expect(result.results[0].tableId).not.toBe(result.results[2].tableId);
    expect(detail.getCellValue).toHaveBeenCalledTimes(3);
    search.release();
  });

  test('同一列范围按每表本地列号应用，子表缺失列跳过', async () => {
    const detail = createTable([['命中子表']]);
    const table = createMaster([['不在范围', '命中主表']], detail);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true });
    const result = await search.searchAsync('命中', { columns: [1] });
    expect(result.status).toBe('complete');
    expect(result.totalCells).toBe(2);
    expect(result.results.map(item => [item.col, item.row, item.value])).toEqual([[1, 1, '命中主表']]);
    expect(detail.getCellValue).not.toHaveBeenCalled();
    await expect(search.searchAsync('命中', { columns: [2] })).rejects.toThrow(RangeError);
    search.release();
  });

  test('子表在取值过程中释放即取消，不再访问释放后的范围或提交半成品', async () => {
    const detail = createTable([['命中子表']]);
    const table = createMaster([['命中主表']], detail);
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true, callback });
    detail.getCellValue.mockImplementation((_col, row) => {
      if (row === 1) {
        detail.isReleased = true;
      }
      return '命中子表';
    });
    detail.getCellRange.mockImplementation(() => {
      throw new Error('不应读取已释放子表的范围');
    });
    expect((await search.searchAsync('命中')).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
    expect(callback).not.toHaveBeenCalled();
    expect(detail.getCellRange).not.toHaveBeenCalled();
    search.release();
  });

  test('新增子表不会在异步导航中触发同步补扫，重搜后才纳入结果', async () => {
    const first = createTable([['命中已有子表']]);
    const table = createMaster([['命中主表']], first);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true });
    expect((await search.searchAsync('命中')).results).toHaveLength(2);
    const added = createTable([['命中新子表']]);
    table.internalProps.subTableInstances.set(1, added);
    expect(search.next().results).toHaveLength(2);
    expect(added.getCellValue).not.toHaveBeenCalled();
    expect((await search.searchAsync('命中')).results).toHaveLength(3);
    expect(added.getCellValue).toHaveBeenCalled();
    first.cellTextHighlightRevision++;
    expect(search.next().results).toEqual([]);
    search.release();
  });

  test('已启动的子表被移出主表集合时取消在途扫描', async () => {
    const detail = createTable([['命中子表']]);
    const table = createMaster([['命中主表']], detail);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true });
    const pending = search.searchAsync('命中');
    table.internalProps.subTableInstances.clear();
    expect((await pending).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
    search.release();
  });

  test('grid-tree沿自定义childrenKey扫描折叠后代，并解析嵌套树列', async () => {
    const table = Object.assign(createTable([['显示值', '显示值']]), {
      rowHierarchyType: 'grid-tree',
      options: {
        childrenKey: 'nodes',
        columns: [{ field: 'other' }, { title: '分组', columns: [{ field: 'name', tree: true }] }]
      },
      records: [{ name: '父节点', nodes: [null, { name: '命中后代' }] }]
    });
    const search = new SearchComponent({ table: table as any, highlightMode: 'none' });
    const result = await search.searchAsync('命中', { columns: [1] });
    expect(result.status).toBe('complete');
    expect(result.results.map(item => [item.col, item.indexNumber, item.value])).toEqual([[1, [0, 1], '命中后代']]);
    search.release();
  });
});

describe('同步子表补扫的版本失效', () => {
  test.each(['next', 'prev'] as const)('%s补扫时静默改旧主表不能发布或导航旧结果', direction => {
    const detail = createTable([['其他子表']]);
    const mainValues = [['命中旧主表'], ['其他行']];
    const table = createMaster(mainValues, detail);
    const added = createTable([['命中新子表']]);
    const callback = jest.fn();
    let armed = false;
    const search = new SearchComponent({
      table: table as any,
      highlightMode: 'none',
      skipHeader: true,
      callback,
      queryMethod: (query, value, options) => {
        if (armed && Object.is(options?.table, added)) {
          armed = false;
          mainValues[0][0] = '主表已静默替换';
          table.cellTextHighlightRevision++;
        }
        return String(value).includes(query);
      }
    });
    expect(search.search('命中').results.length).toBe(1);
    callback.mockClear();
    const jump = jest.spyOn(search as any, 'jumpToResult');
    table.internalProps.subTableInstances.set(1, added);
    armed = true;
    const result = search[direction]();
    expect(armed).toBe(false);
    expect(result.results.length).toBe(0);
    expect(search.queryStr).toBe('');
    expect(search.queryResult.length).toBe(0);
    expect(callback).not.toHaveBeenCalled();
    expect(jump).not.toHaveBeenCalled();
    search.release();
  });

  test.each(['next', 'prev'] as const)('%s首次补扫中新子表失效，后续导航仍可重试最终数据', direction => {
    const detail = createTable([['其他子表']]);
    const table = createMaster([['命中主表'], ['其他行']], detail);
    const addedValues = [['命中子表旧值']];
    const added = createTable(addedValues);
    const callback = jest.fn();
    let armed = false;
    const search = new SearchComponent({
      table: table as any,
      highlightMode: 'none',
      skipHeader: true,
      callback,
      queryMethod: (query, value, options) => {
        if (armed && Object.is(options?.table, added)) {
          armed = false;
          addedValues[0][0] = '命中子表最终值';
          added.cellTextHighlightRevision++;
        }
        return String(value).includes(query);
      }
    });
    search.search('命中');
    callback.mockClear();
    table.internalProps.subTableInstances.set(1, added);
    armed = true;
    expect(search[direction]().results.length).toBe(1);
    expect(callback).not.toHaveBeenCalled();
    const retried = search[direction]();
    expect(retried.results.map(item => item.value)).toEqual(['命中主表', '命中子表最终值']);
    expect(added.getCellValue).toHaveBeenCalledTimes(2);
    expect(callback).toHaveBeenCalledTimes(1);
    search.release();
  });

  test.each(['next', 'prev'] as const)('%s补扫回调重入新查询后不由旧导航清理或聚焦', direction => {
    const detail = createTable([['其他子表']]);
    const mainValues = [['命中旧主表'], ['其他行']];
    const table = createMaster(mainValues, detail);
    const added = createTable([['命中新子表']]);
    const callbacks: string[] = [];
    let armed = false;
    const search = new SearchComponent({
      table: table as any,
      highlightMode: 'none',
      skipHeader: true,
      callback: result => callbacks.push(result.queryStr),
      queryMethod: (query, value, options) => {
        if (armed && Object.is(options?.table, added)) {
          armed = false;
          mainValues[0][0] = '新目标';
          table.cellTextHighlightRevision++;
          search.search('新目标');
        }
        return String(value).includes(query);
      }
    });
    search.search('命中');
    callbacks.length = 0;
    const jump = jest.spyOn(search as any, 'jumpToResult');
    table.internalProps.subTableInstances.set(1, added);
    armed = true;
    search[direction]();
    expect(armed).toBe(false);
    expect(search.queryStr).toBe('新目标');
    expect(search.queryResult.map(item => item.value)).toEqual(['新目标']);
    expect(search.currentIndex).toBe(-1);
    expect(callbacks).toEqual(['新目标']);
    expect(jump).not.toHaveBeenCalled();
    search.release();
  });
});
