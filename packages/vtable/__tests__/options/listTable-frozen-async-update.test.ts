import { data, ListTable } from '../../src';
import { createDiv, removeDom } from '../dom';

(global as typeof globalThis & { __VERSION__: string }).__VERSION__ = 'none';

test.each([2, 5])(
  'keeps body rows in place with %i frozen rows when updating an async record',
  async frozenRowCount => {
    const container = createDiv();
    container.style.width = '875px';
    container.style.height = '556px';
    const table = new ListTable(container, {
      columns: [
        { field: 'id', title: 'ID', width: 120 },
        { field: 'email', title: 'Email', width: 200 },
        {
          title: 'Name',
          columns: [
            { field: 'firstName', title: 'First name', width: 200 },
            { field: 'lastName', title: 'Last name', width: 200 }
          ]
        }
      ],
      frozenRowCount,
      defaultRowHeight: 40
    });

    try {
      const batch = Promise.resolve(
        Array.from({ length: 100 }, (_, index) => ({
          id: index + 1,
          email: `${index + 1}@example.test`,
          firstName: 'First',
          lastName: 'Last'
        }))
      );
      table.dataSource = new data.CachedDataSource({
        get: index => batch.then(records => records[index]),
        length: 100
      });
      await batch;
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(table.getCellValue(0, 11)).toBe(10);
      const rowY = () =>
        Array.from({ length: 11 }, (_, index) => {
          const group = table.scenegraph.getCell(0, index + frozenRowCount);
          expect(group.role).toBe('cell');
          return group.attribute.y;
        });
      const before = rowY();

      table.updateRecords([{ id: 99999 }], [9]);

      expect(table.getCellValue(0, 11)).toBe(99999);
      const expectedY = Array.from({ length: 11 }, (_, index) => index * 40);
      expect(before).toEqual(expectedY);
      expect(rowY()).toEqual(expectedY);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      expect(rowY()).toEqual(expectedY);
    } finally {
      table.release();
      removeDom(container);
    }
  }
);
