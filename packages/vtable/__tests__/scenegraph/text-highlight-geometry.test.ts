import { ListTable } from '../../src';
import { SceneProxy } from '../../src/scenegraph/group-creater/progress/proxy';
import { Group } from '../../src/scenegraph/graphic/group';
import { createDiv } from '../dom';

(global as any).__VERSION__ = 'none';

function fixture(options: Record<string, unknown> = {}) {
  const container = createDiv();
  container.style.cssText = 'position:relative;width:800px;height:400px';
  const table = new ListTable({
    container,
    columns: Array.from({ length: 30 }, (_, col) => ({ field: `c${col}`, width: col === 2 ? 60 : 160 })),
    records: Array.from({ length: 60 }, () =>
      Object.fromEntries(Array.from({ length: 30 }, (_, col) => [`c${col}`, 'prefix needle suffix']))
    ),
    ...options
  } as any);
  const dispose = table.registerCellTextHighlight('几何回归', ({ col, row, text }) => {
    const start = text.indexOf('needle');
    return table.isCellTextHighlightVisible(col, row) && start >= 0
      ? { ranges: [[start, start + 6]], background: '#ffff00' }
      : undefined;
  });
  const refresh = () => (table.scenegraph as any).updateVisibleTextHighlights();
  const cell = (col = 2, row = 1) => table.scenegraph.getCell(col, row) as any;
  const mark = (col = 2, row = 1) => cell(col, row).getChildByName('text', true) as any;
  const text = () => {
    mark().AABBBounds;
    return (mark().multilineLayout?.lines ?? mark().cache?.layoutData?.lines ?? [])
      .map((line: any) => line.str)
      .join('\n');
  };
  const highlighted = () => !!mark()._vtableTextHighlightState?.visibleRanges.length;
  refresh();
  return {
    table,
    refresh,
    cell,
    mark,
    text,
    highlighted,
    dispose,
    release() {
      dispose();
      table.release();
      container.remove();
    }
  };
}

describe('离屏高亮的宽高布局更新', () => {
  it('离屏调宽保存新参数，回到视口展开；再离屏调窄恢复省略', () => {
    const f = fixture();
    try {
      expect(f.mark().type).toBe('text');
      expect(f.text()).toContain('...');
      f.table.scrollLeft = 800;
      f.refresh();
      f.table.setColWidth(2, 160);
      expect(f.mark()._vtableTextHighlight.maxLineWidth).toBe(128);
      f.table.scrollLeft = 0;
      f.refresh();
      expect(f.text()).toBe('prefix needle suffix');
      expect(f.highlighted()).toBe(true);
      expect(f.cell()._vtableTextHighlightLayoutDirty).toBe(false);
      f.table.scrollLeft = 800;
      f.refresh();
      f.table.setColWidth(2, 60);
      f.table.scrollLeft = 0;
      f.refresh();
      expect(f.text()).toContain('...');
      expect(f.mark()._vtableTextHighlight.maxLineWidth).toBe(28);
    } finally {
      f.release();
    }
  });

  it('离屏调高和调低后，多行文本按新高度显示和裁剪', () => {
    const f = fixture({
      defaultRowHeight: 32,
      columns: Array.from({ length: 30 }, (_, col) => ({
        field: `c${col}`,
        width: 160,
        style: { autoWrapText: true }
      })),
      records: Array.from({ length: 60 }, () =>
        Object.fromEntries(
          Array.from({ length: 30 }, (_, col) => [`c${col}`, 'prefix needle suffix\nsecond needle line'])
        )
      )
    });
    try {
      const shortHeight = f.mark().AABBBounds.height();
      f.table.scrollTop = 800;
      f.refresh();
      f.table.setRowHeight(1, 100);
      expect(f.mark()._vtableTextHighlight.heightLimit).toBe(80);
      f.table.scrollTop = 0;
      f.refresh();
      expect(f.text()).toContain('second');
      expect(f.mark().AABBBounds.height()).toBeGreaterThan(shortHeight);
      expect(f.highlighted()).toBe(true);
      f.table.scrollTop = 800;
      f.refresh();
      f.table.setRowHeight(1, 32);
      f.table.scrollTop = 0;
      f.refresh();
      expect(f.mark().AABBBounds.height()).toBe(shortHeight);
    } finally {
      f.release();
    }
  });

  it('占位图标容器调宽后仍保留图标、限宽和内部左对齐', () => {
    const f = fixture({
      columns: Array.from({ length: 30 }, (_, col) => ({
        field: `c${col}`,
        width: col === 2 ? 60 : 160,
        icon: {
          type: 'svg',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12"/></svg>',
          width: 12,
          height: 12,
          name: '占位图标',
          positionType: 'contentLeft'
        }
      }))
    });
    try {
      f.table.scrollLeft = 800;
      f.refresh();
      f.table.setColWidth(2, 200);
      f.table.scrollLeft = 0;
      f.refresh();
      expect(f.text()).toBe('prefix needle suffix');
      expect(f.highlighted()).toBe(true);
      expect(f.mark()._vtableTextHighlight.maxLineWidth).toBe(156);
      expect(f.mark().attribute.textAlign).toBe('left');
      expect(f.cell().getChildByName('占位图标', true)).toBeDefined();
    } finally {
      f.release();
    }
  });

  it('无命中保持 Text，离屏清除高亮后返回普通 Text', () => {
    const f = fixture({ records: Array.from({ length: 20 }, () => ({ c2: '没有命中' })) });
    try {
      expect(f.mark().type).toBe('text');
      f.table.scrollLeft = 800;
      f.table.setColWidth(2, 160);
      f.table.scrollLeft = 0;
      f.refresh();
      expect(f.mark().type).toBe('text');
      expect(f.mark().attribute.maxLineWidth).toBe(128);
    } finally {
      f.release();
    }
    const active = fixture();
    try {
      active.table.scrollLeft = 800;
      active.refresh();
      active.table.setColWidth(2, 160);
      active.dispose();
      active.table.scrollLeft = 0;
      active.refresh();
      expect(active.mark().type).toBe('text');
      expect(active.mark().attribute.maxLineWidth).toBe(128);
    } finally {
      active.release();
    }
  });

  it('代理只在布局待更新节点可见时补刷，即使查询版本相同', () => {
    const proxy = Object.create(SceneProxy.prototype) as SceneProxy;
    let visible = false;
    const cell = new Group({});
    cell.role = 'cell';
    cell.col = 2;
    cell.row = 1;
    (cell as any)._vtableTextHighlightRevision = 3;
    (cell as any)._vtableTextHighlightLayoutDirty = true;
    const update = jest.fn(() => cell);
    proxy.table = {
      cellTextHighlightRenderRevision: 3,
      isCellTextHighlightVisible: () => visible,
      scenegraph: { updateCellContent: update }
    } as any;
    proxy.updateCellGroupContent(cell);
    expect(update).not.toHaveBeenCalled();
    visible = true;
    proxy.updateCellGroupContent(cell);
    expect(update).toHaveBeenCalledWith(2, 1);
  });
});
