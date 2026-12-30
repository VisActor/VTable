import { ListTable } from '../../src';
import { handleTextStick } from '../../src/scenegraph/stick-text';
import { createDiv, removeDom } from '../dom';

(global as typeof globalThis & { __VERSION__: string }).__VERSION__ = 'none';

test('keeps one rendered position for a sticky label when a merged cell extends below the viewport', () => {
  const container = createDiv();
  container.style.width = '240px';
  container.style.height = '150px';
  const table = new ListTable({
    container,
    columns: [{ field: 'category', title: 'Category', mergeCell: true, style: { textStick: 'vertical' } }],
    records: Array.from({ length: 8 }, () => ({ category: 'Merged category' })),
    defaultRowHeight: 30
  });

  try {
    expect(table.getCellRange(0, 1).end.row).toBe(8);
    handleTextStick(table);
    const positions = Array.from({ length: 8 }, (_, index) => {
      const text = table.scenegraph.getCell(0, index + 1).getChildByName('text', true);
      expect(text).toBeDefined();
      text.AABBBounds.width();
      return Math.round(text.globalAABBBounds.y1);
    });
    expect(new Set(positions).size).toBe(1);
  } finally {
    table.release();
    removeDom(container);
  }
});
