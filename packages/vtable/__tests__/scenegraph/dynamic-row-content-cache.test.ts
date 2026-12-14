import { ListTable } from '../../src';
import { Rect } from '../../src/vrender';
import { Group } from '../../src/scenegraph/graphic/group';
import { SceneProxy } from '../../src/scenegraph/group-creater/progress/proxy';
import { updateRowContent } from '../../src/scenegraph/group-creater/progress/update-position/dynamic-set-y';
import { createDiv } from '../dom';

(global as any).__VERSION__ = 'none';

function fixture(colCount = 10000, rowCount = 1000, bottomFrozenRowCount = 0, frozenRowCount = 1) {
  const names = [
    'rowHeaderGroup',
    'rightFrozenGroup',
    'bodyGroup',
    'leftBottomCornerGroup',
    'rightBottomCornerGroup',
    'bottomFrozenGroup',
    'cornerHeaderGroup',
    'rightTopCornerGroup',
    'colHeaderGroup'
  ];
  const scene: any = { updateNextFrame: jest.fn() };
  names.forEach(name => {
    scene[name] = new Group({ height: 400 });
  });
  const cells = new Map<string, Group>();
  const empty = new Group({});
  empty.role = 'empty';
  const add = (name: string, columns: number[], rows: number[]) => {
    for (const col of columns) {
      const column = new Group({});
      column.role = 'column';
      column.col = col;
      for (const row of rows) {
        const cell = new Group({ y: row * 10, height: 10 });
        cell.role = 'cell';
        cell.col = col;
        cell.row = row;
        cells.set(`${col}:${row}`, cell);
        column.appendChild(cell);
      }
      scene[name].appendChild(column);
    }
  };
  const proxy = {
    table: {
      scenegraph: scene,
      colCount,
      rowCount,
      frozenColCount: 1,
      rightFrozenColCount: 1,
      frozenRowCount,
      bottomFrozenRowCount,
      isAutoRowHeight: () => false
    },
    bodyLeftCol: 1,
    bodyRightCol: colCount - 2,
    screenLeftCol: 7,
    screenColCount: 2,
    highPerformanceGetCell: jest.fn((col: number, row: number) => cells.get(`${col}:${row}`) || empty),
    updateCellGroupContent: jest.fn((cell: Group) => cell)
  } as unknown as SceneProxy;
  return { scene, proxy, add, cells };
}

describe('纵滚内容更新只访问实际缓存列', () => {
  test('真实一千列与一万列使用相同少量缓存，访问次数不随逻辑列增长', () => {
    const counts: number[] = [];
    for (const total of [1000, 10000]) {
      const container = createDiv();
      container.style.cssText = 'width:800px;height:400px;position:relative';
      const table = new ListTable({
        container,
        columns: Array.from({ length: total }, (_, col) => ({ field: `c${col}`, title: '', width: 80 })),
        records: Array.from({ length: 40 }, () => ({}))
      });
      try {
        const proxy = table.scenegraph.proxy;
        let cachedColumns = 0;
        table.scenegraph.bodyGroup.forEachChildren((column: Group) => {
          if (column.role === 'column') {
            cachedColumns++;
          }
        });
        const get = jest.spyOn(proxy, 'highPerformanceGetCell');
        const update = jest.spyOn(proxy, 'updateCellGroupContent').mockImplementation(cell => cell);
        try {
          expect(updateRowContent(1, 20, proxy)).toBe(true);
          expect(get).toHaveBeenCalledTimes(cachedColumns * 20);
          expect(cachedColumns).toBeLessThanOrEqual(100);
          counts.push(get.mock.calls.length);
        } finally {
          get.mockRestore();
          update.mockRestore();
        }
      } finally {
        table.release();
        container.remove();
      }
    }
    expect(counts[0]).toBeGreaterThan(0);
    expect(counts[1]).toBe(counts[0]);
  });

  test('一万逻辑列只访问一百缓存列与左右冻结列，保留目标行范围', () => {
    const f = fixture();
    const rows = Array.from({ length: 20 }, (_, index) => index + 20);
    f.add('rowHeaderGroup', [0], rows);
    f.add('rightFrozenGroup', [9999], rows);
    f.add(
      'bodyGroup',
      Array.from({ length: 100 }, (_, index) => index + 100),
      rows
    );
    expect(updateRowContent(20, 39, f.proxy)).toBe(true);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledTimes(102 * 20);
    expect(f.proxy.updateCellGroupContent).toHaveBeenCalledTimes(102 * 20);
    expect(
      (f.proxy.highPerformanceGetCell as jest.Mock).mock.calls.every(([_col, row]) => row >= 20 && row <= 39)
    ).toBe(true);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledWith(0, 20, true);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledWith(9999, 20);
    expect(f.scene.updateNextFrame).toHaveBeenCalledTimes(1);
  });

  test('异步窗口按原边界过滤正文列，左右冻结列仍更新且返回 false', () => {
    const f = fixture(1000);
    f.add('rowHeaderGroup', [0], [10, 11]);
    f.add('rightFrozenGroup', [999], [10, 11]);
    f.add('bodyGroup', [1, 4, 5, 6, 7, 8, 11, 20, 21], [10, 11]);
    expect(updateRowContent(10, 11, f.proxy, true)).toBe(false);
    const calls = (f.proxy.highPerformanceGetCell as jest.Mock).mock.calls;
    expect([...new Set(calls.map(([col]) => col))].sort((a, b) => a - b)).toEqual([0, 5, 6, 7, 8, 11, 999]);
    expect(calls).toHaveLength(14);
    expect(calls.filter(([col]) => col === 0).every(call => call[2] === true)).toBe(true);
  });

  test('异步窗口覆盖完整正文范围时仍返回 true', () => {
    const f = fixture(8);
    f.proxy.screenColCount = 10;
    f.add('bodyGroup', [2, 5], [10]);
    expect(updateRowContent(10, 10, f.proxy, true)).toBe(true);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledTimes(2);
  });

  test('全冻结无正文行时，真实底部更新入口仍刷新左下、中下和右下', () => {
    const f = fixture(10000, 3, 2, 1);
    f.add('leftBottomCornerGroup', [0], [1, 2]);
    f.add('rightBottomCornerGroup', [9999], [1, 2]);
    f.add('bottomFrozenGroup', [100, 105], [1, 2]);
    expect(f.scene.bodyGroup.childrenCount).toBe(0);
    SceneProxy.prototype.updateBottomFrozenCellGroups.call(f.proxy);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledTimes(8);
    expect(
      [...new Set((f.proxy.highPerformanceGetCell as jest.Mock).mock.calls.map(([col]) => col))].sort((a, b) => a - b)
    ).toEqual([0, 100, 105, 9999]);
    expect((f.proxy.updateCellGroupContent as jest.Mock).mock.calls.every(([cell]) => cell.role === 'cell')).toBe(true);
  });

  test('跨正文和底部冻结区的同列只查一次，不遗漏任一缓存行带', () => {
    const f = fixture(1000, 100, 1);
    f.add('rowHeaderGroup', [0], [98]);
    f.add('rightFrozenGroup', [999], [98]);
    f.add('bodyGroup', [100, 105], [98]);
    f.add('leftBottomCornerGroup', [0], [99]);
    f.add('rightBottomCornerGroup', [999], [99]);
    f.add('bottomFrozenGroup', [100, 110], [99]);
    updateRowContent(98, 99, f.proxy);
    const calls = (f.proxy.highPerformanceGetCell as jest.Mock).mock.calls;
    expect(calls).toHaveLength(10);
    expect(new Set(calls.map(([col, row]) => `${col}:${row}`)).size).toBe(10);
    expect(
      (f.proxy.updateCellGroupContent as jest.Mock).mock.calls.filter(([cell]) => cell.role === 'cell')
    ).toHaveLength(8);
  });

  test('全冻结顶部行同样取现有列，不依赖正文缓存', () => {
    const f = fixture(1000, 3, 0, 3);
    f.add('cornerHeaderGroup', [0], [0, 1, 2]);
    f.add('rightTopCornerGroup', [999], [0, 1, 2]);
    f.add('colHeaderGroup', [100, 110], [0, 1, 2]);
    updateRowContent(0, 2, f.proxy);
    expect(f.proxy.highPerformanceGetCell).toHaveBeenCalledTimes(12);
    expect((f.proxy.updateCellGroupContent as jest.Mock).mock.calls.every(([cell]) => cell.role === 'cell')).toBe(true);
  });

  test('同高不写容器或边框，不递归脏化子节点；变高仍更新', () => {
    const f = fixture();
    f.add('bodyGroup', [100], [38, 39]);
    const body = f.scene.bodyGroup as Group;
    const cell = f.cells.get('100:39')!;
    const border = new Rect({ height: 396, borderTop: 4, borderBottom: 4 } as any);
    body.border = border;
    const containerSet = jest.spyOn(body, 'setAttribute');
    const borderSet = jest.spyOn(border, 'setAttribute');
    const dirty = jest.spyOn(cell, 'addUpdateGlobalPositionTag');
    updateRowContent(38, 39, f.proxy);
    expect(containerSet).not.toHaveBeenCalled();
    expect(borderSet).not.toHaveBeenCalled();
    expect(dirty).not.toHaveBeenCalled();
    cell.setAttribute('height', 14);
    updateRowContent(38, 39, f.proxy);
    expect(containerSet).toHaveBeenCalledWith('height', 404);
    expect(borderSet).toHaveBeenCalledWith('height', 400);
    expect(body.attribute.height).toBe(404);
    expect(border.attribute.height).toBe(400);
  });

  test('容器同高但边框上下宽度改变时仍独立更新边框', () => {
    const f = fixture();
    f.add('bodyGroup', [100], [39]);
    const body = f.scene.bodyGroup as Group;
    const border = new Rect({ height: 396, borderTop: 8, borderBottom: 4 } as any);
    body.border = border;
    const containerSet = jest.spyOn(body, 'setAttribute');
    const borderSet = jest.spyOn(border, 'setAttribute');
    updateRowContent(39, 39, f.proxy);
    expect(containerSet).not.toHaveBeenCalled();
    expect(borderSet).toHaveBeenCalledWith('height', 394);
  });
});
