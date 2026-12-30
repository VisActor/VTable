import { SearchHighlightPlugin } from '../src/search-highlight';

// 单元测试只隔离事件常量；引擎集成由生产浏览器用例验证。
jest.mock('@visactor/vtable', () => ({
  TABLE_EVENT_TYPE: {
    CHANGE_CELL_VALUE: 'change_cell_value',
    CHANGE_CELL_VALUES: 'change_cell_values',
    ADD_RECORD: 'add_record',
    DELETE_RECORD: 'delete_record',
    UPDATE_RECORD: 'update_record',
    AFTER_SORT: 'after_sort',
    UPDATED: 'updated',
    CHANGE_HEADER_POSITION: 'change_header_position',
    TREE_HIERARCHY_STATE_CHANGE: 'tree_hierarchy_state_change'
  }
}));

function createTable() {
  let provider: any;
  let invalidate: (() => void) | undefined;
  const dispose = jest.fn(() => {
    provider = undefined;
  });
  const table = {
    rowCount: 100001,
    colCount: 10000,
    frozenRowCount: 1,
    frozenColCount: 1,
    bottomFrozenRowCount: 0,
    rightFrozenColCount: 0,
    isReleased: false,
    isHeader: (_col: number, row: number) => row === 0,
    getCellRange: (col: number, row: number) => ({ start: { col, row }, end: { col, row } }),
    getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: 2 }),
    getBodyVisibleColRange: () => ({ colStart: 1, colEnd: 2 }),
    registerCellTextHighlight: jest.fn((_id, callback, onInvalidate) => {
      provider = callback;
      invalidate = onInvalidate;
      return dispose;
    }),
    scenegraph: {
      getCell: (col: number, row: number) => ({ col, row, role: col < 3 && row < 3 ? 'cell' : 'empty' }),
      updateCellContent: jest.fn(),
      updateNextFrame: jest.fn()
    }
  };
  return {
    table,
    dispose,
    invalidate: () => invalidate?.(),
    highlight: (text: string, col = 1, row = 1) => provider?.({ text, col, row, table })
  };
}

describe('原生文本高亮插件', () => {
  test('数字、特殊符号、大小写与 Unicode 的范围使用原串下标', () => {
    expect(SearchHighlightPlugin.findIndexes(123, '2')).toEqual([[1, 2]]);
    expect(SearchHighlightPlugin.findIndexes('aLPHa Alpha', 'alpha')).toEqual([
      [0, 5],
      [6, 11]
    ]);
    expect(SearchHighlightPlugin.findIndexes('aLPHa Alpha', 'Alpha', true)).toEqual([[6, 11]]);
    expect(SearchHighlightPlugin.findIndexes('产品 [1]', '[1]')).toEqual([[3, 6]]);
    expect(SearchHighlightPlugin.findIndexes('İabc', 'abc')).toEqual([[1, 4]]);
    expect(SearchHighlightPlugin.findIndexes(null, 'a')).toEqual([]);
    expect(SearchHighlightPlugin.findIndexes('😀abc', 'abc')).toEqual([[2, 5]]);
  });

  test('重叠范围归并且不修改调用方输入', () => {
    const ranges = [
      [2, 4],
      [0, 8],
      [8, 10],
      [-1, 2],
      [NaN, 5]
    ];
    expect(SearchHighlightPlugin.normalizeRanges(ranges)).toEqual([
      [0, 8],
      [8, 10]
    ]);
    expect(ranges[0]).toEqual([2, 4]);
  });

  test('十亿逻辑单元格只刷新已有可见节点，包含冻结区域', () => {
    const { table, highlight } = createTable();
    const plugin = new SearchHighlightPlugin();
    plugin.init(table as any);
    plugin.setQuery('产品');
    expect(table.scenegraph.updateCellContent).toHaveBeenCalledTimes(9);
    expect(table.scenegraph.updateCellContent).toHaveBeenCalledWith(0, 1);
    expect(highlight('产品 1').ranges).toEqual([[0, 2]]);
    expect(highlight('产品 1', 1, 0)).toBeUndefined();
    expect(highlight('其他')).toBeUndefined();
  });

  test('焦点只刷新旧新节点，既不扫描结果也不刷新离屏节点', () => {
    const { table, highlight } = createTable();
    const plugin = new SearchHighlightPlugin();
    plugin.init(table as any);
    plugin.setQuery('a');
    table.scenegraph.updateCellContent.mockClear();
    plugin.setFocusCell({ col: 1, row: 1 });
    expect(highlight('a').background).toBe('#ff9a3c');
    table.scenegraph.updateCellContent.mockClear();
    plugin.setFocusCell({ col: 2, row: 2 });
    expect(table.scenegraph.updateCellContent.mock.calls).toEqual([
      [1, 1],
      [2, 2]
    ]);
    expect(highlight('a').background).toBe('#ffd666');
    table.scenegraph.updateCellContent.mockClear();
    plugin.setFocusCell({ col: 9000, row: 90000 });
    expect(table.scenegraph.updateCellContent.mock.calls).toEqual([[2, 2]]);
  });

  test('查询缓存有界，外部区间隔离，清除及释放断开引用', () => {
    const { table, highlight, dispose } = createTable();
    const plugin = new SearchHighlightPlugin();
    plugin.init(table as any);
    plugin.setQuery('a');
    for (let index = 0; index < 400; index++) {
      highlight('a' + index);
    }
    expect((plugin as any).rangesCache.size).toBeLessThanOrEqual(256);
    const cells = [{ col: 1, row: 1, ranges: [[0, 1]] }];
    plugin.setHighlights(cells);
    cells[0].ranges[0][1] = 2;
    expect(highlight('abc').ranges).toEqual([[0, 1]]);
    plugin.clearHighlights();
    expect(highlight('abc')).toBeUndefined();
    plugin.release();
    expect(dispose).toHaveBeenCalled();
    expect((plugin as any).table).toBeUndefined();
    expect((plugin as any).rangesCache.size).toBe(0);
  });

  test('不改写列配置，并拒绝同一实例同时绑定不同表格', () => {
    const { table } = createTable();
    const columns = Object.freeze([{ field: 'name', customRender: () => null }]);
    Object.assign(table, { options: Object.freeze({ columns }) });
    const plugin = new SearchHighlightPlugin();
    plugin.init(table as any);
    expect((table as any).options.columns).toBe(columns);
    expect(() => plugin.init(createTable().table as any)).toThrow();
    plugin.release();
  });

  test('视图失效保留查询并清除焦点，外部坐标结果失效后清空', () => {
    const { table, highlight, invalidate } = createTable();
    const plugin = new SearchHighlightPlugin();
    plugin.init(table as any);
    plugin.setQuery('a');
    plugin.setFocusCell({ col: 1, row: 1 });
    expect(highlight('abc').background).toBe('#ff9a3c');
    invalidate();
    expect(highlight('abc').background).toBe('#ffd666');
    plugin.setHighlights([{ col: 1, row: 1, ranges: [[0, 1]] }]);
    invalidate();
    expect(highlight('abc')).toBeUndefined();
    plugin.release();
  });
});
