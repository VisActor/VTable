import { ListTable } from '../src';
import { createDiv, removeDom } from './dom';

describe('scrollbar interaction while scrolling is disabled', () => {
  test.each([
    ['vScrollBar', 'verticalBarPos'],
    ['hScrollBar', 'horizontalBarPos'],
    ['frozenHScrollBar', 'frozenHorizontalBarPos'],
    ['rightFrozenHScrollBar', 'rightFrozenHorizontalBarPos']
  ] as const)('keeps the %s thumb and content stationary until scrolling is enabled', (barKey, scrollKey) => {
    const container = createDiv();
    container.style.width = '700px';
    container.style.height = '250px';

    const columns = Array.from({ length: 8 }, (_, index) => ({
      field: `column${index}`,
      title: `Column ${index}`,
      width: 120
    }));
    const table = new ListTable(container, {
      columns,
      records: Array.from({ length: 40 }, (_, index) =>
        Object.fromEntries(columns.map(column => [column.field, String(index)]))
      ),
      frozenColCount: 3,
      rightFrozenColCount: 2,
      maxFrozenWidth: 180,
      maxRightFrozenWidth: 180,
      unfreezeAllOnExceedsMaxWidth: false,
      scrollFrozenCols: true,
      scrollRightFrozenCols: true
    });
    try {
      const bar = table.scenegraph.component[barKey];
      const before = [...bar.getScrollRange()];
      const offset = table.stateManager.scroll[scrollKey];
      const thumbSize = before[1] - before[0];
      const start = (1 - thumbSize) / 2;
      const movedRange: [number, number] = [start, start + thumbSize];
      expect(movedRange).not.toEqual(before);

      table.disableScroll();
      // The scrollbar emits the same event as a thumb drag after updating its range.
      bar.setScrollRange(movedRange);
      expect(table.stateManager.scroll[scrollKey]).toBe(offset);
      expect(bar.getScrollRange()).toEqual(before);

      table.enableScroll();
      bar.setScrollRange(movedRange);
      expect(table.stateManager.scroll[scrollKey]).not.toBe(offset);
    } finally {
      table.release();
      removeDom(container);
    }
  });
});
