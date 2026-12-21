import { SearchHighlightPlugin } from '../src/search-highlight';

jest.mock('@visactor/vtable', () => ({ TABLE_EVENT_TYPE: {} }));

type Cell = { col: number; row: number };
type Range = { start: Cell; end: Cell };
const key = (col: number, row: number) => `${col}|${row}`;

function fixture(merge?: Range, options: Record<string, any> = {}) {
  let provider: ((args: any) => any) | undefined;
  let invalidate: (() => void) | undefined;
  const painted = new Map<string, any>();
  const cached = new Map<string, any>();
  const text = options.highlightText ?? 'prefix needle suffix';
  const getCached = (col: number, row: number) => {
    const id = key(col, row);
    if (!cached.has(id)) {
      cached.set(id, { col, row, role: 'cell', _vtableTextHighlightRevision: 3 });
    }
    return cached.get(id);
  };
  const table = {
    rowCount: 100001,
    colCount: 10000,
    frozenRowCount: 0,
    frozenColCount: 0,
    bottomFrozenRowCount: 0,
    rightFrozenColCount: 0,
    isReleased: false,
    internalProps: { layoutMap: {} },
    isHeader: (_col: number, row: number) => row === 0,
    getBodyVisibleRowRange: jest.fn(() => ({ rowStart: 1, rowEnd: 2 })),
    getBodyVisibleColRange: jest.fn(() => ({ colStart: 3, colEnd: 7 })),
    getCellRange: jest.fn((col: number, row: number) =>
      merge && col >= merge.start.col && col <= merge.end.col && row >= merge.start.row && row <= merge.end.row
        ? { start: { ...merge.start }, end: { ...merge.end } }
        : { start: { col, row }, end: { col, row } }
    ),
    registerCellTextHighlight: jest.fn((_id, callback, onInvalidate) => {
      provider = callback;
      invalidate = onInvalidate;
      return () => (provider = undefined);
    }),
    ...options,
    scenegraph: {
      getCell: getCached,
      markCellTextHighlightRangesDirty: jest.fn((ranges: Range[]) => {
        for (const cell of cached.values()) {
          if (
            ranges.some(
              range =>
                cell.col >= range.start.col &&
                cell.col <= range.end.col &&
                cell.row >= range.start.row &&
                cell.row <= range.end.row
            )
          ) {
            cell._vtableTextHighlightRevision = -1;
          }
        }
      }),
      updateCellContent: jest.fn((col: number, row: number) => {
        painted.set(key(col, row), provider?.({ col, row, text }));
        getCached(col, row)._vtableTextHighlightRevision = table.isCellTextHighlightVisible(col, row) ? 3 : -1;
      }),
      updateNextFrame: jest.fn()
    },
    isCellTextHighlightVisible: (col: number, row: number) => {
      const rows = table.getBodyVisibleRowRange();
      const cols = table.getBodyVisibleColRange();
      return (
        (row < table.frozenRowCount ||
          row >= table.rowCount - table.bottomFrozenRowCount ||
          (row >= rows.rowStart && row <= rows.rowEnd)) &&
        (col < table.frozenColCount ||
          col >= table.colCount - table.rightFrozenColCount ||
          (col >= cols.colStart && col <= cols.colEnd))
      );
    }
  };
  const plugin = new SearchHighlightPlugin();
  const highlight = (col: number, row: number) => provider?.({ col, row, text });
  const paintPending = () => {
    for (const cell of cached.values()) {
      if (cell._vtableTextHighlightRevision === -1 && table.isCellTextHighlightVisible(cell.col, cell.row)) {
        table.scenegraph.updateCellContent(cell.col, cell.row);
      }
    }
  };
  return {
    table,
    plugin,
    painted,
    cached,
    paintPending,
    highlight,
    invalidate: () => invalidate?.(),
    init: () => plugin.init(table as any)
  };
}

describe('合并单元格的关键字范围与焦点', () => {
  const horizontal: Range = { start: { col: 0, row: 1 }, end: { col: 8, row: 1 } };

  test('外部锚点范围作用于当前可见虚拟片段，锚点离屏也能绘制且输入隔离', () => {
    const f = fixture(horizontal);
    f.init();
    const cells = [{ col: 0, row: 1, ranges: [[7, 13]] }];
    f.plugin.setHighlights(cells);
    cells[0].ranges[0][1] = 100;
    for (let col = 3; col <= 7; col++) {
      expect(f.painted.get(key(col, 1))).toMatchObject({ ranges: [[7, 13]], background: '#ffd666' });
    }
    expect(f.highlight(0, 1)).toBeUndefined();
    expect(f.highlight(3, 2)).toBeUndefined();
    f.plugin.release();
  });

  test('范围输入和焦点都可指向合并内部坐标，逻辑重复区间归并', () => {
    const f = fixture(horizontal);
    f.init();
    f.plugin.setHighlights(
      [
        { col: 3, row: 1, ranges: [[7, 10]] },
        { col: 6, row: 1, ranges: [[9, 13]] }
      ],
      1
    );
    expect((f.plugin as any).highlights.size).toBe(1);
    for (let col = 3; col <= 7; col++) {
      expect(f.painted.get(key(col, 1))).toMatchObject({ ranges: [[7, 13]], background: '#ff9a3c' });
    }
    f.plugin.setFocusCell(null);
    expect(f.painted.get(key(4, 1)).background).toBe('#ffd666');
    f.plugin.release();
  });

  test('查询焦点更新实际可见片段，旧焦点复原；逻辑同格不重复刷新', () => {
    const f = fixture(horizontal);
    f.init();
    f.plugin.setQuery('needle');
    f.table.scenegraph.updateCellContent.mockClear();
    f.plugin.setFocusCell({ col: 0, row: 1 });
    expect(f.table.scenegraph.updateCellContent.mock.calls).toEqual([3, 4, 5, 6, 7].map(col => [col, 1]));
    for (let col = 3; col <= 7; col++) {
      expect(f.painted.get(key(col, 1)).background).toBe('#ff9a3c');
    }
    f.table.scenegraph.updateCellContent.mockClear();
    f.plugin.setFocusCell({ col: 5, row: 1 });
    expect(f.table.scenegraph.updateCellContent).not.toHaveBeenCalled();
    f.plugin.setFocusCell({ col: 4, row: 2 });
    for (let col = 3; col <= 7; col++) {
      expect(f.painted.get(key(col, 1)).background).toBe('#ffd666');
    }
    expect(f.painted.get(key(4, 2)).background).toBe('#ff9a3c');
    f.plugin.release();
  });

  test('纵向合并的隐藏锚点和底部冻结片段共同着色', () => {
    const f = fixture(
      { start: { col: 2, row: 1 }, end: { col: 2, row: 100000 } },
      {
        bottomFrozenRowCount: 1,
        getBodyVisibleRowRange: jest.fn(() => ({ rowStart: 100, rowEnd: 102 })),
        getBodyVisibleColRange: jest.fn(() => ({ colStart: 1, colEnd: 3 }))
      }
    );
    f.init();
    f.plugin.setQuery('needle');
    f.table.scenegraph.updateCellContent.mockClear();
    f.plugin.setFocusCell({ col: 2, row: 1 });
    expect(f.table.scenegraph.updateCellContent.mock.calls).toEqual([100, 101, 102, 100000].map(row => [2, row]));
    for (const row of [100, 101, 102, 100000]) {
      expect(f.painted.get(key(2, row)).background).toBe('#ff9a3c');
    }
    f.plugin.release();
  });

  test('跨左/右冻结区的合并焦点只刷新可见片段', () => {
    const f = fixture(
      { start: { col: 0, row: 1 }, end: { col: 9, row: 1 } },
      {
        colCount: 10,
        frozenColCount: 1,
        rightFrozenColCount: 1,
        getBodyVisibleColRange: jest.fn(() => ({ colStart: 3, colEnd: 5 }))
      }
    );
    f.init();
    f.plugin.setQuery('needle');
    f.table.scenegraph.updateCellContent.mockClear();
    f.plugin.setFocusCell({ col: 0, row: 1 });
    expect(f.table.scenegraph.updateCellContent.mock.calls.map(call => call[0]).sort((a, b) => a - b)).toEqual([
      0, 3, 4, 5, 9
    ]);
    for (const col of [0, 3, 4, 5, 9]) {
      expect(f.painted.get(key(col, 1)).background).toBe('#ff9a3c');
    }
    f.plugin.release();
  });

  test('覆盖十亿逻辑坐标的巨大合并区只更新16个可见交点，不逐格解析合并范围', () => {
    const f = fixture(
      { start: { col: 1, row: 1 }, end: { col: 9999, row: 100000 } },
      {
        frozenRowCount: 1,
        frozenColCount: 1,
        bottomFrozenRowCount: 1,
        rightFrozenColCount: 1,
        getBodyVisibleRowRange: jest.fn(() => ({ rowStart: 50, rowEnd: 52 })),
        getBodyVisibleColRange: jest.fn(() => ({ colStart: 400, colEnd: 402 }))
      }
    );
    f.init();
    f.plugin.setQuery('needle');
    f.table.scenegraph.updateCellContent.mockClear();
    f.table.getCellRange.mockClear();
    f.plugin.setFocusCell({ col: 1, row: 1 });
    expect(f.table.scenegraph.updateCellContent).toHaveBeenCalledTimes(16);
    expect(f.table.getCellRange).toHaveBeenCalledTimes(1);
    expect(f.painted.get(key(400, 50)).background).toBe('#ff9a3c');
    f.plugin.release();
  });

  test('普通焦点导航不扫描视口或外部结果，合并解析次数不随结果数量增长', () => {
    const f = fixture();
    f.init();
    f.plugin.setHighlights(Array.from({ length: 1000 }, (_, row) => ({ col: 4, row: row + 1, ranges: [[7, 13]] })));
    f.table.scenegraph.updateCellContent.mockClear();
    f.table.getBodyVisibleRowRange.mockClear();
    f.table.getBodyVisibleColRange.mockClear();
    f.table.getCellRange.mockClear();
    // 可见性函数独立返回常量，测量插件导航本身是否额外遍历视口。
    f.table.isCellTextHighlightVisible = () => true;
    f.plugin.setFocusCell({ col: 4, row: 1 });
    expect(f.table.scenegraph.updateCellContent).toHaveBeenCalledTimes(1);
    expect(f.table.getCellRange.mock.calls.length).toBeLessThanOrEqual(2);
    expect(f.table.getBodyVisibleRowRange).not.toHaveBeenCalled();
    expect(f.table.getBodyVisibleColRange).not.toHaveBeenCalled();
    f.plugin.release();
  });

  test.each([false, true])('离屏缓存的旧/新焦点返回视口后颜色正确（合并：%s）', merged => {
    const f = fixture(merged ? horizontal : undefined, {
      getBodyVisibleColRange: jest.fn(() => ({ colStart: 0, colEnd: 4 }))
    });
    f.init();
    f.plugin.setQuery('needle');
    const col = merged ? 0 : 2;
    f.plugin.setFocusCell({ col, row: 1 });
    expect(f.painted.get(key(col, 1)).background).toBe('#ff9a3c');
    f.table.getBodyVisibleColRange.mockReturnValue({ colStart: 3, colEnd: 7 });
    f.plugin.setFocusCell(null);
    expect(f.cached.get(key(col, 1))._vtableTextHighlightRevision).toBe(-1);
    f.table.getBodyVisibleColRange.mockReturnValue({ colStart: 0, colEnd: 4 });
    f.paintPending();
    expect(f.painted.get(key(col, 1)).background).toBe('#ffd666');

    f.table.getBodyVisibleColRange.mockReturnValue({ colStart: 3, colEnd: 7 });
    f.plugin.setFocusCell({ col, row: 1 });
    expect(f.cached.get(key(col, 1))._vtableTextHighlightRevision).toBe(-1);
    f.table.getBodyVisibleColRange.mockReturnValue({ colStart: 0, colEnd: 4 });
    f.paintPending();
    expect(f.painted.get(key(col, 1)).background).toBe('#ff9a3c');
    if (merged) {
      expect(f.table.scenegraph.markCellTextHighlightRangesDirty).toHaveBeenCalled();
    } else {
      expect(f.table.scenegraph.markCellTextHighlightRangesDirty).not.toHaveBeenCalled();
    }
    f.plugin.release();
  });

  test('预先设置范围时构造期不读布局，首次绘制再归一；清除、失效和释放无残留', () => {
    const f = fixture(horizontal);
    f.plugin.setHighlights([{ col: 6, row: 1, ranges: [[7, 13]] }], 0);
    f.init();
    expect(f.table.getCellRange).not.toHaveBeenCalled();
    expect(f.highlight(4, 1)).toMatchObject({ ranges: [[7, 13]], background: '#ff9a3c' });
    f.plugin.clearHighlights();
    expect(f.painted.get(key(4, 1))).toBeUndefined();
    f.plugin.setQuery('needle');
    f.plugin.setFocusCell({ col: 0, row: 1 });
    f.invalidate();
    expect(f.painted.get(key(4, 1)).background).toBe('#ffd666');
    f.plugin.setHighlights([{ col: 0, row: 1, ranges: [[7, 13]] }], 0);
    f.invalidate();
    expect(f.painted.get(key(4, 1))).toBeUndefined();
    f.plugin.setQuery('needle');
    f.plugin.release();
    expect(f.painted.get(key(4, 1))).toBeUndefined();
    expect((f.plugin as any).table).toBeUndefined();
  });

  test('显式构造期的首批失效保留预配置副本，构造完成后的真实变更正常清空', () => {
    const f = fixture(horizontal, { cellTextHighlightDataReady: false });
    const cells = [{ col: 6, row: 1, ranges: [[7, 13]] }];
    f.plugin.setHighlights(cells, 0);
    cells[0].ranges[0][1] = 100;
    f.init();
    f.invalidate();
    f.invalidate();
    expect(f.table.getCellRange).not.toHaveBeenCalled();
    expect(f.highlight(4, 1)).toMatchObject({ ranges: [[7, 13]], background: '#ff9a3c' });
    // 首次布局可能发生在构造完成之前，后续初始化失效仍不能丢掉已经映射的范围。
    f.invalidate();
    expect(f.highlight(4, 1)).toMatchObject({ ranges: [[7, 13]], background: '#ff9a3c' });
    (f.table as any).cellTextHighlightDataReady = true;
    f.invalidate();
    expect((f.plugin as any).highlights.size).toBe(0);
    expect(f.highlight(4, 1)).toBeUndefined();
    f.plugin.release();
  });

  test.each([false, true])('4000条外部范围按逻辑格归一化一次，不重复排序累计结果（合并别名：%s）', merged => {
    const count = 4000;
    const f = fixture(merged ? { start: { col: 0, row: 1 }, end: { col: 9999, row: 1 } } : undefined, {
      highlightText: 'x'.repeat(count * 2)
    });
    f.init();
    const normalize = jest.spyOn(SearchHighlightPlugin, 'normalizeRanges');
    try {
      f.plugin.setHighlights(
        Array.from({ length: count }, (_, index) => ({
          col: merged ? index : 4,
          row: 1,
          ranges: [[index * 2, index * 2 + 1]]
        }))
      );
      expect(normalize).toHaveBeenCalledTimes(1);
      expect(normalize.mock.calls[0][0]).toHaveLength(count);
      expect((f.plugin as any).highlights.size).toBe(1);
      expect(f.highlight(4, 1).ranges).toHaveLength(count);
      expect(f.highlight(4, 1).ranges.slice(0, 2)).toEqual([
        [0, 1],
        [2, 3]
      ]);
    } finally {
      normalize.mockRestore();
      f.plugin.release();
    }
  });
});
