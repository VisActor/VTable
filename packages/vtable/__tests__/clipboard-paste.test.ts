// @ts-nocheck
import { ListTable, TABLE_EVENT_TYPE } from '../src';
import { createDiv, removeDom } from './dom';

global.__VERSION__ = 'none';

describe('clipboard paste', () => {
  test('treats HTML source line endings as spaces but preserves explicit line breaks', async () => {
    const container = createDiv();
    container.style.width = '600px';
    container.style.height = '400px';

    const table = new ListTable(container, {
      records: [{ name: 'before' }],
      columns: [{ field: 'name', title: 'Name', editor: '' }],
      keyboardOptions: { pasteValueToCell: true }
    });

    try {
      table.selectCell(0, table.columnHeaderLevelCount);
      const pasted = new Promise(resolve => {
        table.on(TABLE_EVENT_TYPE.PASTED_DATA, resolve);
      });
      const html = '<table><tr><td>DA138-涂装车间2 \r\n  排气筒<br>\r\n第二行 &amp; 明细</td></tr></table>';
      const pasteEvent = new Event('paste', { bubbles: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          types: ['text/html'],
          getData: (type: string) => (type === 'text/html' ? html : '')
        }
      });

      table.getElement().dispatchEvent(pasteEvent);
      await pasted;
      expect(table.getCellOriginValue(0, table.columnHeaderLevelCount)).toBe('DA138-涂装车间2 排气筒\n第二行 & 明细');
    } finally {
      table.release();
      removeDom(container);
    }
  });

  test('uses paste event data before the asynchronous Clipboard API', async () => {
    const container = createDiv();
    container.style.width = '600px';
    container.style.height = '400px';

    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const read = jest.fn(() => Promise.reject(new Error('clipboard-read is unavailable')));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { read }
    });

    const table = new ListTable(container, {
      records: [{ name: 'before' }],
      columns: [{ field: 'name', title: 'Name', editor: '' }],
      keyboardOptions: {
        pasteValueToCell: true
      }
    });

    try {
      table.selectCell(0, table.columnHeaderLevelCount);
      const pasted = new Promise(resolve => {
        table.on(TABLE_EVENT_TYPE.PASTED_DATA, resolve);
      });
      const pasteEvent = new Event('paste', { bubbles: true });
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          types: ['text/plain'],
          getData: (type: string) => (type === 'text/plain' ? 'pasted in Firefox' : '')
        }
      });

      table.getElement().dispatchEvent(pasteEvent);
      await pasted;

      expect(read).not.toHaveBeenCalled();
      expect(table.getCellOriginValue(0, table.columnHeaderLevelCount)).toBe('pasted in Firefox');
    } finally {
      table.release();
      removeDom(container);
      if (clipboardDescriptor) {
        Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
      } else {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    }
  });
});
