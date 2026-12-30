import { ListTable, PivotTable, TYPES } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

const highlightId = '__search_component_highlight';
const focusId = '__search_component_focus';
const businessId = 'business-background';

describe('真实数据事件立即清理搜索覆盖层', () => {
  let table: ListTable | PivotTable;
  let search: SearchComponent;
  let host: HTMLElement;

  function createList(options: Partial<ListTable['options']> = {}) {
    host = createDiv();
    host.style.cssText = 'width:600px;height:300px';
    const list = new ListTable({
      container: host,
      columns: [{ field: 'name', width: 180, sort: true }],
      records: [{ name: 'needle Z' }, { name: 'other' }, { name: 'needle B' }],
      ...options
    });
    table = list;
    table.registerCustomCellStyle(businessId, { bgColor: '#d6eaf8', color: '#123456' });
    table.arrangeCustomCellStyle({ col: 0, row: 1 }, businessId);
    return list;
  }

  function searchStyles(col: number, row: number) {
    return table.customCellStylePlugin
      .getCustomCellStyleIds(col, row)
      .filter(id => id === highlightId || id === focusId);
  }

  function expectNoSearchStyles() {
    expect(search.queryResult.length).toBe(0);
    expect(search.queryStr).toBe('');
    for (let row = 0; row < table.rowCount; row++) {
      for (let col = 0; col < table.colCount; col++) {
        expect(searchStyles(col, row)).toEqual([]);
        const cell = table.scenegraph.getCell(col, row);
        if (cell.role === 'cell') {
          expect(cell.attribute.fill).toBe(table.getCellStyle(col, row).bgColor);
        }
      }
    }
  }

  afterEach(() => {
    search?.release();
    table?.release();
    host?.remove();
    jest.restoreAllMocks();
  });

  test.each([false, true])('编辑完成后不再导航也会移除焦点和普通高亮（批量=%s）', async batch => {
    const list = createList();
    search = new SearchComponent({ table, skipHeader: true });
    expect(search.search('needle').results.length).toBe(2);
    search.next();
    expect(searchStyles(0, 1)).toContain(focusId);
    expect(searchStyles(0, 3)).toContain(highlightId);
    if (batch) {
      await list.changeCellValues(0, 1, [['gone']]);
    } else {
      list.changeCellValue(0, 1, 'gone');
    }
    expectNoSearchStyles();
    expect(table.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual([businessId]);
    expect(table.scenegraph.getCell(0, 1).attribute.fill).toBe('#d6eaf8');
  });

  test('真实列表排序事件清除旧坐标高亮，不把颜色留给排入的其他记录', () => {
    const list = createList({ records: [{ name: 'needle Z' }, { name: 'aaa' }, { name: 'needle B' }] });
    search = new SearchComponent({ table, skipHeader: true });
    search.search('needle');
    search.next();
    // 排序逻辑允许没有图标图元，仍走真实排序及 after_sort 事件链。
    list.stateManager.triggerSort(0, 0, null!, new Event('click'));
    expect(table.getCellValue(0, 1)).toBe('aaa');
    expectNoSearchStyles();
    expect(table.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual([businessId]);
  });

  test('透视重排后的 after_sort 通知立即清除旧搜索背景', () => {
    host = createDiv();
    host.style.cssText = 'width:600px;height:300px';
    const pivot = new PivotTable({
      container: host,
      rows: ['name'],
      columns: [],
      indicators: ['amount'],
      records: [
        { name: 'B', amount: 111 },
        { name: 'A', amount: 222 }
      ]
    });
    table = pivot;
    search = new SearchComponent({ table, skipHeader: true });
    expect(search.search('111').results.length).toBe(1);
    search.next();
    expect(searchStyles(1, 1)).toContain(focusId);
    pivot.updateSortRules([{ sortField: 'name', sortType: TYPES.SortType.ASC }]);
    // 透视排序通知可由业务排序流程发出；此处保留真实重排后的场景树。
    pivot.fireListeners('after_sort', undefined);
    expect(pivot.getCellValue(1, 1)).toBe(222);
    expectNoSearchStyles();
  });

  test('公开更新配置清除旧覆盖层，不在新记录中残留颜色', async () => {
    const list = createList();
    search = new SearchComponent({ table, skipHeader: true });
    search.search('needle');
    search.next();
    await list.updateOption({ ...list.options, records: [{ name: 'gone' }, { name: 'other' }] });
    expectNoSearchStyles();
  });

  test('事件清理实际绘制中启动的新查询不被旧监听器覆盖', () => {
    let armed = false;
    const list = createList({
      records: [{ name: 'needle' }, { name: 'needle' }, { name: 'new' }],
      customRender: (): null => {
        if (armed && search.queryStr === '') {
          armed = false;
          search.search('new');
        }
        return null;
      }
    });
    const callbacks: string[] = [];
    search = new SearchComponent({ table, skipHeader: true, callback: result => callbacks.push(result.queryStr) });
    search.search('needle');
    search.next();
    callbacks.length = 0;
    armed = true;
    // 只触发单格事件，避免聚合事件作为另一条失效通知再次清理新查询。
    list.changeCellValue(0, 1, 'gone', false, true, true);
    expect(armed).toBe(false);
    expect(search.queryStr).toBe('new');
    expect(search.queryResult.map(item => item.value)).toEqual(['new']);
    expect(callbacks).toEqual(['new']);
    expect(searchStyles(0, 2)).toEqual([]);
    expect(searchStyles(0, 3)).toEqual([highlightId]);
    expect(table.scenegraph.getCell(0, 3).attribute.fill).toBe(table.getCellStyle(0, 3).bgColor);
  });

  test('编辑清理中重入新查询，也会撤回已脱离子表的旧样式并刷新其缓存', () => {
    let armed = false;
    const list = createList({
      records: [{ name: 'old' }, { name: 'new' }],
      customRender: (): null => {
        if (armed && search.queryStr === '') {
          armed = false;
          search.search('new');
        }
        return null;
      }
    });
    const detailHost = createDiv();
    detailHost.style.cssText = 'width:400px;height:200px';
    const detail = new ListTable({
      container: detailHost,
      columns: [{ field: 'name', width: 180 }],
      records: [{ name: 'old' }, { name: 'new' }]
    });
    const instances = new Map([[0, detail]]);
    Object.assign(list.internalProps, { subTableInstances: instances });
    detail.registerCustomCellStyle('detail-business', { bgColor: '#d8f0dc' });
    detail.arrangeCustomCellStyle({ col: 0, row: 1 }, 'detail-business');
    try {
      search = new SearchComponent({ table, skipHeader: true });
      expect(search.search('old').results.length).toBe(2);
      search.next();
      expect(detail.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toContain(highlightId);
      instances.clear();
      armed = true;
      list.changeCellValue(0, 1, 'gone', false, true, true);
      expect(armed).toBe(false);
      expect(search.queryStr).toBe('new');
      expect(search.queryResult.map(item => item.value)).toEqual(['new']);
      expect(searchStyles(0, 2)).toEqual([highlightId]);
      expect(detail.isReleased).toBe(false);
      expect(detail.customCellStylePlugin.getCustomCellStyleIds(0, 1)).toEqual(['detail-business']);
      expect(detail.scenegraph.getCell(0, 1).attribute.fill).toBe('#d8f0dc');
    } finally {
      detail.release();
      detailHost.remove();
    }
  });
});
