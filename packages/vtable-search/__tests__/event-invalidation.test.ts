import { SearchComponent } from '../src';
import { CustomCellStylePlugin } from '../../vtable/src/plugins/custom-cell-style';

const events = ['before_update_option', 'after_sort', 'change_cell_value', 'change_cell_values'] as const;
const highlightId = '__search_component_highlight';
const focusId = '__search_component_focus';

function fixture() {
  const listeners = new Map<number, { event: string; callback: () => void }>();
  let nextId = 0;
  const table = {
    rowCount: 3,
    colCount: 1,
    options: { columns: [{ field: 'name' }] },
    isReleased: false,
    cellTextHighlightRevision: 0,
    cellTextHighlightViewRevision: 0,
    isHeader: (_col: number, row: number) => row === 0,
    getCellValue: (_col: number, row: number) => (row === 1 ? 'old' : 'new'),
    getCellRange: (col: number, row: number) => ({ start: { col, row }, end: { col, row } }),
    scenegraph: { updateCellContent: jest.fn(), updateNextFrame: jest.fn() },
    getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: 2 }),
    getBodyVisibleColRange: () => ({ colStart: 0, colEnd: 0 }),
    scrollToCell: jest.fn(),
    on: (event: string, callback: () => void) => {
      listeners.set(++nextId, { event, callback });
      return nextId;
    },
    off: (id: number) => listeners.delete(id)
  };
  // 使用真实样式插件，确保回归观察独立覆盖层，而不是旧登记数组。
  const plugin = new CustomCellStylePlugin(
    table as any,
    [],
    [{ cellPosition: { col: 0, row: 1 }, customStyleId: 'business-style' }]
  );
  plugin.setCustomCellStyleOverlay('business-overlay', { col: 0, row: 2 }, 'business-overlay-style');
  return Object.assign(table, {
    customCellStylePlugin: plugin,
    registerCustomCellStyle: jest.fn(plugin.registerCustomCellStyle.bind(plugin)),
    hasCustomCellStyle: plugin.hasCustomCellStyle.bind(plugin),
    emit: (event: string) => {
      for (const listener of [...listeners.values()]) {
        if (listener.event === event) {
          listener.callback();
        }
      }
    }
  });
}

function searchIds(table: ReturnType<typeof fixture>, row: number) {
  return table.customCellStylePlugin.getCustomCellStyleIds(0, row).filter(id => id === highlightId || id === focusId);
}

describe('数据事件立即撤回搜索覆盖层', () => {
  test.each(events)('%s立即清理主从表旧样式，保留业务登记与覆盖层', event => {
    const detail = fixture();
    const table = Object.assign(fixture(), { internalProps: { subTableInstances: new Map([[0, detail]]) } });
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    try {
      expect(search.search('old').results.length).toBe(2);
      search.next();
      expect(searchIds(table, 1)).toEqual([focusId]);
      expect(searchIds(detail, 1)).toEqual([highlightId]);
      // 子表退出当前集合但尚未释放时，仍须清理已记录的旧搜索样式。
      table.internalProps.subTableInstances.clear();
      table.scenegraph.updateCellContent.mockClear();
      detail.scenegraph.updateCellContent.mockClear();
      table.emit(event);
      expect(search.queryStr).toBe('');
      expect(search.queryResult.length).toBe(0);
      expect(search.currentIndex).toBe(-1);
      for (const target of [table, detail]) {
        expect(searchIds(target, 1)).toEqual([]);
        expect(target.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual(['business-style']);
        expect(target.customCellStylePlugin.getCustomCellStyleIds(0, 2)).toEqual(['business-overlay-style']);
        expect(target.scenegraph.updateCellContent).toHaveBeenCalledWith(0, 1, true);
      }
    } finally {
      search.release();
    }
  });

  test.each(events.flatMap(event => (['sync', 'async'] as const).map(kind => [event, kind] as const)))(
    '%s清理绘制重入%s查询后保留新样式，并清除已脱离子表的旧样式',
    async (event, kind) => {
      const detail = fixture();
      const table = Object.assign(fixture(), { internalProps: { subTableInstances: new Map([[0, detail]]) } });
      const callbacks: string[] = [];
      const search = new SearchComponent({
        table: table as any,
        skipHeader: true,
        callback: result => callbacks.push(result.queryStr)
      });
      let pending: ReturnType<SearchComponent['searchAsync']> | undefined;
      let armed = true;
      try {
        expect(search.search('old').results.length).toBe(2);
        expect(searchIds(detail, 1)).toEqual([highlightId]);
        table.internalProps.subTableInstances.clear();
        detail.scenegraph.updateCellContent.mockClear();
        callbacks.length = 0;
        table.scenegraph.updateCellContent.mockImplementation(() => {
          if (!armed) {
            return;
          }
          armed = false;
          if (kind === 'sync') {
            search.search('new');
          } else {
            pending = search.searchAsync('new');
          }
        });
        table.emit(event);
        expect(armed).toBe(false);
        if (pending) {
          expect((await pending).status).toBe('complete');
        }
        expect(search.queryStr).toBe('new');
        expect(search.queryResult.map(item => item.value)).toEqual(['new']);
        expect(search.currentIndex).toBe(-1);
        expect(callbacks).toEqual(['new']);
        expect(searchIds(table, 1)).toEqual([]);
        expect(searchIds(table, 2)).toEqual([highlightId]);
        expect(table.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual(['business-style']);
        expect(table.customCellStylePlugin.getCustomCellStyleIds(0, 2)).toContain('business-overlay-style');
        expect(searchIds(detail, 1)).toEqual([]);
        expect(detail.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual(['business-style']);
        expect(detail.scenegraph.updateCellContent).toHaveBeenCalledWith(0, 1, true);
      } finally {
        search.release();
      }
    }
  );

  test.each(events)('%s在关键字模式仅清查询，不登记整格样式或补刷', event => {
    const table = fixture();
    const plugin = table.customCellStylePlugin;
    const setOverlay = jest.spyOn(plugin, 'setCustomCellStyleOverlay');
    const clearOverlay = jest.spyOn(plugin, 'clearCustomCellStyleOverlay');
    const search = new SearchComponent({ table: table as any, skipHeader: true, highlightMode: 'none' });
    try {
      expect(search.search('old').results.length).toBe(1);
      table.emit(event);
      expect(search.queryStr).toBe('');
      expect(search.queryResult.length).toBe(0);
      expect(search.currentIndex).toBe(-1);
      expect(table.registerCustomCellStyle).not.toHaveBeenCalled();
      expect(setOverlay).not.toHaveBeenCalled();
      expect(clearOverlay).not.toHaveBeenCalled();
      expect(table.scenegraph.updateCellContent).not.toHaveBeenCalled();
      expect(table.scenegraph.updateNextFrame).not.toHaveBeenCalled();
    } finally {
      search.release();
    }
  });
});
