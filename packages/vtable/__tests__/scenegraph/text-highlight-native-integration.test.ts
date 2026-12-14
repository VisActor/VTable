import { ListTable } from '../../src';
import { createDiv } from '../dom';
import { SearchHighlightPlugin } from '../../../vtable-plugins/src/search-highlight';

(global as any).__VERSION__ = 'none';

describe('原生文字装饰与快速更新整合', () => {
  it('数值命中在焦点、几何和原始值类型更新后仍遵循原生裁剪', () => {
    const container = createDiv();
    const plugin = new SearchHighlightPlugin();
    const table = new ListTable({
      container,
      columns: [{ field: 'name', width: 700, style: { fontSize: 30 } }],
      records: [{ name: 12345678 }],
      maxCharactersNumber: 3,
      plugins: [plugin]
    });
    const mark = () => table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    const visible = () =>
      mark()
        ._vtableTextHighlightState.visibleRanges.map((item: any) => item.text)
        .join('');
    try {
      plugin.setQuery('78');
      const original = mark();
      expect(mark().attribute.text).toBe('12345678');
      expect(visible()).toBe('78');
      plugin.setFocusCell({ col: 0, row: 1 });
      expect(mark()).toBe(original);
      expect(visible()).toBe('78');
      table.setColWidth(0, 600);
      expect(visible()).toBe('78');
      table.changeCellValue(0, 1, 87654378);
      expect(mark().attribute.text).toBe('87654378');
      expect(visible()).toBe('78');
      // 编辑入口会把纯数字字符串转回 number，这里直接更换源值类型以验证同一图元的更新路径。
      table.records[0].name = '12345678';
      table.scenegraph.updateCellContent(0, 1);
      expect(mark().attribute.text).toBe('123…');
      expect(visible()).toBe('');
      table.records[0].name = 12345678;
      table.scenegraph.updateCellContent(0, 1);
      expect(mark().attribute.text).toBe('12345678');
      expect(visible()).toBe('78');
    } finally {
      table.release();
      container.remove();
    }
  });

  it('切换焦点保持显式换行的高度裁剪，不把auto行数上限传给原生Text', () => {
    const container = createDiv();
    const plugin = new SearchHighlightPlugin();
    const table = new ListTable({
      container,
      columns: [{ field: 'name', width: 400, style: { fontSize: 30, padding: 16 } }],
      records: [{ name: 'first\r\nneedle suffix' }],
      enableLineBreak: true,
      defaultRowHeight: 80,
      plugins: [plugin]
    });
    const read = () => {
      const mark = table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
      return {
        lines: mark.multilineLayout.lines.map((line: any) => line.str),
        bounds: [mark.AABBBounds.x1, mark.AABBBounds.y1, mark.AABBBounds.x2, mark.AABBBounds.y2],
        visibleRanges: mark._vtableTextHighlightState?.visibleRanges ?? []
      };
    };
    try {
      const native = read();
      plugin.setQuery('needle');
      const before = read();
      expect(before.lines).toEqual(native.lines);
      for (const focus of [{ col: 0, row: 1 }, null, { col: 0, row: 1 }]) {
        plugin.setFocusCell(focus);
        const current = read();
        expect(current.lines).toEqual(before.lines);
        expect(current.bounds).toEqual(before.bounds);
        expect(current.visibleRanges).toEqual(before.visibleRanges);
      }
    } finally {
      table.release();
      container.remove();
    }
  });

  it.each([false, true])('默认内容的 customRender=%s 清除命中后不能保留旧装饰', customRender => {
    const container = createDiv();
    let active = true;
    const callback = jest.fn(() => null);
    const table = new ListTable({
      container,
      columns: [{ field: 'name', width: 260, ...(customRender ? { customRender: callback } : {}) }],
      records: [{ name: 'prefix needle suffix' }]
    });
    const unregister = table.registerCellTextHighlight('快速更新', ({ text }) => {
      const start = text.indexOf('needle');
      return active && start >= 0 ? { ranges: [[start, start + 6]], background: '#ffd666' } : undefined;
    });
    const mark = () => table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    try {
      table.scenegraph.updateCellContent(0, 1);
      expect(mark().type).toBe('text');
      expect(mark()._vtableTextHighlightState.visibleRanges[0].text).toBe('needle');
      active = false;
      callback.mockClear();
      table.scenegraph.updateCellContent(0, 1, true);
      expect(mark().type).toBe('text');
      expect(mark()._vtableTextHighlightState?.visibleRanges.length ?? 0).toBe(0);
      if (customRender) {
        expect(callback).toHaveBeenCalledTimes(1);
      }
      active = true;
      table.scenegraph.updateCellContent(0, 1, true);
      expect(mark()._vtableTextHighlightState.visibleRanges[0].text).toBe('needle');
    } finally {
      unregister();
      table.release();
      container.remove();
    }
  });

  it('快速更新仍把完整原文交给贡献器，并清除不再命中的文字', () => {
    const container = createDiv();
    const table = new ListTable({
      container,
      columns: [{ field: 'name', width: 260 }],
      records: [{ name: 'needle' }],
      enableLineBreak: true,
      defaultRowHeight: 80
    });
    const provider = jest.fn(({ text }: { text: string }) => {
      const start = text.indexOf('needle');
      return start >= 0 ? { ranges: [[start, start + 6]] as [number, number][], background: '#ffd666' } : undefined;
    });
    const unregister = table.registerCellTextHighlight('原文范围', provider);
    const mark = () => table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    try {
      table.scenegraph.updateCellContent(0, 1);
      table.changeCellValue(0, 1, 'first\r\nneedle suffix', false);
      expect(provider.mock.calls.some(([arg]) => arg.text === 'first\r\nneedle suffix')).toBe(true);
      expect(mark()._vtableTextHighlightState.visibleRanges.map((part: any) => part.text)).toEqual(['needle']);
      table.changeCellValue(0, 1, 'gone', false);
      expect(mark()._vtableTextHighlightState?.visibleRanges.length ?? 0).toBe(0);
      expect(mark().type).toBe('text');
    } finally {
      unregister();
      table.release();
      container.remove();
    }
  });
});
