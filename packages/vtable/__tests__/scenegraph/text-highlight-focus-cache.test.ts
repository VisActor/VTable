import { Scenegraph } from '../../src/scenegraph/scenegraph';
import { Group } from '../../src/scenegraph/graphic/group';

describe('逻辑焦点范围的缓存片段失效', () => {
  function fixture() {
    const scene = Object.create(Scenegraph.prototype) as Scenegraph;
    const cells = new Map<number, Group>();
    scene.tableGroup = new Group({});
    for (let col = 0; col < 5; col++) {
      const column = new Group({});
      column.role = 'column';
      const cell = new Group({});
      cell.role = 'cell';
      cell.col = col;
      cell.row = 1;
      (cell as any)._vtableTextHighlightRevision = 5;
      column.add(cell);
      scene.tableGroup.add(column);
      cells.set(col, cell);
    }
    return { scene, cells };
  }

  it('只标记存在且在范围内的缓存节点，不按巨大范围创建节点或下钻业务图元', () => {
    const { scene, cells } = fixture();
    const business = new Group({});
    business.role = 'cell';
    business.col = 2;
    business.row = 1;
    (business as any)._vtableTextHighlightRevision = 5;
    cells.get(0)!.add(business);
    scene.markCellTextHighlightRangesDirty([{ start: { col: 1, row: 0 }, end: { col: 1000000000, row: 1000000000 } }]);
    expect((cells.get(0) as any)._vtableTextHighlightRevision).toBe(5);
    for (let col = 1; col < 5; col++) {
      expect((cells.get(col) as any)._vtableTextHighlightRevision).toBe(-1);
    }
    expect((business as any)._vtableTextHighlightRevision).toBe(5);
    expect(scene.tableGroup.childrenCount).toBe(5);
    expect(cells.get(0)!.childrenCount).toBe(1);
  });

  it('同视口立即补刷可见片段，离屏缓存进入视口后按新焦点补刷', () => {
    const { scene, cells } = fixture();
    let start = 0;
    scene.clear = false;
    scene.proxy = {} as any;
    scene.table = {
      hasCellTextHighlight: true,
      cellTextHighlightRenderRevision: 5,
      cellTextHighlightGeometryRevision: 0,
      frozenRowCount: 0,
      frozenColCount: 0,
      bottomFrozenRowCount: 0,
      rightFrozenColCount: 0,
      rowCount: 2,
      colCount: 5,
      getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: 1 }),
      getBodyVisibleColRange: () => ({ colStart: start, colEnd: start + 1 })
    } as any;
    scene.getCell = jest.fn(col => cells.get(col) as Group);
    scene.updateCellContent = jest.fn(col => {
      const cell = cells.get(col)!;
      (cell as any)._vtableTextHighlightRevision = 5;
      return cell;
    });
    (scene as any).updateVisibleTextHighlights();
    expect(scene.updateCellContent).not.toHaveBeenCalled();
    scene.markCellTextHighlightRangesDirty([{ start: { col: 0, row: 1 }, end: { col: 2, row: 1 } }]);
    expect(scene.updateCellContent).not.toHaveBeenCalled();
    (scene as any).updateVisibleTextHighlights();
    expect((scene.updateCellContent as jest.Mock).mock.calls).toEqual([
      [0, 1],
      [1, 1]
    ]);
    expect((cells.get(2) as any)._vtableTextHighlightRevision).toBe(-1);
    start = 2;
    (scene as any).updateVisibleTextHighlights();
    expect((scene.updateCellContent as jest.Mock).mock.calls).toEqual([
      [0, 1],
      [1, 1],
      [2, 1]
    ]);
  });
});
