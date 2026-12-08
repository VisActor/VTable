import { ListTable } from '../../src';
import { BaseTable } from '../../src/core/BaseTable';
import { SearchHighlightPlugin } from '../../../vtable-plugins/src/search-highlight';
import { createDiv } from '../dom';

function fixture() {
  const container = createDiv();
  container.style.cssText = 'width:800px;height:400px';
  const plugin = new SearchHighlightPlugin();
  const table = new ListTable({
    container,
    columns: Array.from({ length: 20 }, (_, col) => ({ field: 'c' + col, width: 160 })),
    records: Array.from({ length: 20 }, () =>
      Object.fromEntries(Array.from({ length: 20 }, (_, col) => ['c' + col, 'prefix needle suffix']))
    ),
    frozenColCount: 2,
    plugins: [plugin]
  });
  plugin.setQuery('needle');
  (table.scenegraph as any).updateVisibleTextHighlights();
  return {
    table,
    plugin,
    release() {
      table.release();
      container.remove();
    }
  };
}

describe('冻结入口的高亮视口失效', () => {
  it.each(['method', 'property'])('通过 %s 取消冻结后，原冻结列仍能匹配新关键字', entry => {
    const f = fixture();
    try {
      const geometry = f.table.cellTextHighlightGeometryRevision;
      if (entry === 'method') {
        f.table.setFrozenColCount(0);
      } else {
        f.table.frozenColCount = 0;
      }
      f.plugin.setQuery('prefix');
      (f.table.scenegraph as any).updateVisibleTextHighlights();

      expect(f.table.cellTextHighlightGeometryRevision).toBeGreaterThan(geometry);
      expect(f.table.getBodyVisibleColRange()).toEqual({ colStart: 0, colEnd: 4 });
      for (let col = 0; col <= 4; col++) {
        expect(f.table.isCellTextHighlightVisible(col, 1)).toBe(true);
        const mark = f.table.scenegraph.getCell(col, 1).getChildByName('text') as any;
        expect(mark.type).toBe('text');
        expect(mark._vtableTextHighlightState?.visibleRanges.some((part: any) => part.text === 'prefix')).toBe(true);
      }
    } finally {
      f.release();
    }
  });

  it('冻结全部列的归零规则与内部冻结调整均清理旧视口', () => {
    const f = fixture();
    try {
      f.table.setFrozenColCount(f.table.colCount);
      expect(f.table.frozenColCount).toBe(0);
      f.plugin.setQuery('prefix');
      expect(f.table.isCellTextHighlightVisible(0, 1)).toBe(true);
      f.table.frozenColCount = 2;
      f.table.isCellTextHighlightVisible(2, 1);
      const geometry = f.table.cellTextHighlightGeometryRevision;
      f.table._setFrozenColCount(0);
      expect(f.table.cellTextHighlightGeometryRevision).toBeGreaterThan(geometry);
      expect((f.table as any).cellTextHighlightViewport).toBeUndefined();
    } finally {
      f.release();
    }
  });

  it.each(['left', 'top', 'right', 'bottom'])('缓存跟随 %s 冻结状态变化，不只依赖表格尺寸和滚动值', side => {
    const table = Object.create(BaseTable.prototype) as BaseTable;
    let frozen = 2;
    const rows = jest.fn(() => ({ rowStart: side === 'top' ? frozen : 1, rowEnd: side === 'bottom' ? 4 - frozen : 4 }));
    const cols = jest.fn(() => ({ colStart: side === 'left' ? frozen : 0, colEnd: side === 'right' ? 4 - frozen : 4 }));
    Object.defineProperties(table, {
      scrollLeft: { value: 0 },
      scrollTop: { value: 0 },
      tableNoFrameWidth: { value: 800 },
      tableNoFrameHeight: { value: 400 },
      rowCount: { value: 20 },
      colCount: { value: 20 },
      frozenColCount: { get: () => (side === 'left' ? frozen : 0) },
      frozenRowCount: { get: () => (side === 'top' ? frozen : 0) },
      rightFrozenColCount: { get: () => (side === 'right' ? frozen : 0) },
      bottomFrozenRowCount: { get: () => (side === 'bottom' ? frozen : 0) }
    });
    table.getBodyVisibleRowRange = rows;
    table.getBodyVisibleColRange = cols;
    table.isCellTextHighlightVisible(3, 3);
    frozen = 0;
    expect(table.isCellTextHighlightVisible(0, 1)).toBe(true);
    expect(rows).toHaveBeenCalledTimes(2);
    expect(cols).toHaveBeenCalledTimes(2);
  });
});
