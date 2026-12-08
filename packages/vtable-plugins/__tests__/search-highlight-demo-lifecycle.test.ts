/** @jest-environment jsdom */
import { createTable } from '../demo/search-highlight/search-highlight';
import { ListTable } from '@visactor/vtable';

jest.mock('@visactor/vtable', () => ({
  ListTable: jest.fn().mockImplementation(() => {
    const table = { isReleased: false, release: jest.fn() };
    table.release.mockImplementation(() => (table.isReleased = true));
    return table;
  })
}));
jest.mock('../src/search-highlight', () => ({
  SearchHighlightPlugin: jest.fn().mockImplementation(() => ({
    clearHighlights: jest.fn(),
    setQuery: jest.fn(),
    setFocusCell: jest.fn()
  }))
}));
jest.mock('@visactor/vtable-search', () => ({
  SearchComponent: jest.fn().mockImplementation(() => ({
    clear: jest.fn(),
    release: jest.fn(),
    cancelSearch: jest.fn(),
    searchAsync: jest.fn(),
    next: jest.fn(),
    prev: jest.fn(),
    queryResult: [],
    currentIndex: -1
  }))
}));

describe('搜索演示生命周期', () => {
  let dispose: () => void;
  const state = () => (window as any).__searchHighlightDemo;
  beforeEach(() => {
    document.body.innerHTML = '<main><div id="vTable" style="height:420px"></div></main>';
    jest.clearAllMocks();
  });
  afterEach(() => {
    dispose?.();
    delete (window as any).tableInstance;
    delete (window as any).__searchHighlightDemo;
  });

  test('退出时释放控制器与表格、移除工具栏、恢复宿主，重复退出无副作用', () => {
    dispose = createTable();
    const { table, search } = state();
    dispose();
    dispose();
    expect(search.release).toHaveBeenCalledTimes(1);
    expect(table.release).toHaveBeenCalledTimes(1);
    expect(document.getElementById('search-highlight-bar')).toBeNull();
    expect(document.getElementById('vTable')!.style.height).toBe('420px');
    expect((window as any).tableInstance).toBeUndefined();
    expect(state()).toBeUndefined();
  });

  test('退出后保留的按钮与直接搜索入口都不能重建演示', async () => {
    dispose = createTable();
    const { runSearch, search } = state();
    const oldButton = document.getElementById('mode-small')!;
    dispose();
    const foreignTable = { release: jest.fn() };
    (window as any).tableInstance = foreignTable;
    oldButton.click();
    await runSearch();
    expect(ListTable).toHaveBeenCalledTimes(1);
    expect(search.searchAsync).not.toHaveBeenCalled();
    expect((window as any).tableInstance).toBe(foreignTable);
    expect(foreignTable.release).not.toHaveBeenCalled();
  });

  test('模式重建只释放旧实例，保留可用工具栏；整体退出再释放新实例', () => {
    dispose = createTable();
    const previous = state();
    const bar = document.getElementById('search-highlight-bar');
    document.getElementById('mode-small')!.click();
    const current = state();
    expect(current.table).not.toBe(previous.table);
    expect(previous.search.release).toHaveBeenCalledTimes(1);
    expect(previous.table.release).toHaveBeenCalledTimes(1);
    expect(document.getElementById('search-highlight-bar')).toBe(bar);
    expect(current.table.isReleased).toBe(false);
    dispose();
    expect(current.table.release).toHaveBeenCalledTimes(1);
    expect(current.search.release).toHaveBeenCalledTimes(1);
  });

  test('重复挂载会清理上一演示，旧释放函数不影响新实例', () => {
    const previousDispose = createTable();
    const previous = state();
    dispose = createTable();
    const current = state();
    previousDispose();
    expect(previous.table.release).toHaveBeenCalledTimes(1);
    expect(previous.search.release).toHaveBeenCalledTimes(1);
    expect(current.table.isReleased).toBe(false);
    expect(document.querySelectorAll('#search-highlight-bar')).toHaveLength(1);
    expect((window as any).tableInstance).toBe(current.table);
    expect(document.getElementById('vTable')!.style.height).toBe('640px');
  });

  test('退出取消在途任务，旧任务晚返回不影响新演示', async () => {
    dispose = createTable();
    const previous = state();
    let resolvePending!: (value: any) => void;
    const pending = new Promise(resolve => (resolvePending = resolve));
    previous.search.searchAsync.mockReturnValueOnce(pending);
    (document.getElementById('sh-input') as HTMLInputElement).value = 'needle';
    const running = previous.runSearch();
    const signal = previous.search.searchAsync.mock.calls[0][1].signal as AbortSignal;
    dispose();
    expect(signal.aborted).toBe(true);
    dispose = createTable();
    const current = state();
    resolvePending({ status: 'complete', results: [{ col: 1, row: 1 }] });
    await running;
    expect(previous.search.next).not.toHaveBeenCalled();
    expect((window as any).tableInstance).toBe(current.table);
    expect(document.getElementById('sh-result')!.textContent).toBe('就绪');
  });

  test('失去宿主所有权后退出只清理自身，不释放其他表格或清空其他内容', () => {
    dispose = createTable();
    const previous = state();
    const foreignTable = { release: jest.fn() };
    (window as any).tableInstance = foreignTable;
    const host = document.getElementById('vTable')!;
    host.innerHTML = '<p>其他演示</p>';
    dispose();
    expect(previous.table.release).toHaveBeenCalledTimes(1);
    expect(foreignTable.release).not.toHaveBeenCalled();
    expect((window as any).tableInstance).toBe(foreignTable);
    expect(host.textContent).toBe('其他演示');
  });
});
