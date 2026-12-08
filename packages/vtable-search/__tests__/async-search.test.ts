import { SearchComponent } from '../src';

function createTable(rowCount = 100, colCount = 10) {
  return {
    rowCount,
    colCount,
    isReleased: false,
    cellTextHighlightRevision: 0,
    options: { columns: [{ field: 'value' }] },
    getCellValue: jest.fn((_col: number, row: number) => String(row)),
    getCellRange: jest.fn((col: number, row: number) => ({ start: { col, row }, end: { col, row } })),
    isHeader: jest.fn((_col: number, row: number) => row === 0),
    registerCustomCellStyle: jest.fn(),
    arrangeCustomCellStyle: jest.fn(),
    scenegraph: { updateCellContent: jest.fn(), updateNextFrame: jest.fn() },
    getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: 10 }),
    getBodyVisibleColRange: () => ({ colStart: 0, colEnd: 5 }),
    scrollToCell: jest.fn()
  };
}

describe('可取消、有界的异步搜索', () => {
  afterEach(() => jest.restoreAllMocks());

  function suspendSparseSearch() {
    const table = createTable(2, 2);
    table.options.columns = [{ field: 'value', tree: true } as any];
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', callback });
    const visited = jest.fn();
    // 第一项计入扫描数量，后续候选全部缺少限定字段，稳定覆盖稀疏分支。
    (search as any).asyncTreeCandidates = function* () {
      yield { col: 1, row: 0, value: '新查询', indexNumber: [0] };
      for (let index = 1; index < 1000; index++) {
        visited();
        yield { col: 0, row: 0, skip: true };
      }
    };
    let resume!: () => void;
    let notify!: () => void;
    const suspended = new Promise<void>(resolve => (notify = resolve));
    const gate = new Promise<void>(resolve => (resume = resolve));
    jest.spyOn(search as any, 'yieldToMain').mockImplementationOnce(() => {
      notify();
      return gate;
    });
    let now = 0;
    // 有效候选不耗时，下一次检查发生在稀疏候选中，稳定覆盖 skip 的 await 恢复。
    jest.spyOn(Date, 'now').mockImplementation(() => Math.max(0, ++now - 2));
    return { table, search, callback, visited, suspended, resume };
  }

  test.each(['abort', 'cancel', 'release', 'revision'])('稀疏候选让出执行权后立即响应 %s', async action => {
    const { table, search, callback, visited, suspended, resume } = suspendSparseSearch();
    const controller = new AbortController();
    const pending = search.searchAsync('旧查询', { columns: [1], timeSliceMs: 1, signal: controller.signal });
    await suspended;
    expect(visited).toHaveBeenCalledTimes(1);
    if (action === 'abort') {
      controller.abort();
    }
    if (action === 'cancel') {
      search.cancelSearch();
    }
    if (action === 'release') {
      search.release();
    }
    if (action === 'revision') {
      table.cellTextHighlightRevision++;
    }
    resume();
    const result = await pending;
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(1);
    expect(visited).toHaveBeenCalledTimes(1);
    expect(callback).not.toHaveBeenCalled();
    expect(search.queryResult).toEqual([]);
  });

  test('稀疏旧任务暂停后重入新查询，恢复旧任务不能访问余下节点或覆盖结果', async () => {
    const { search, callback, visited, suspended, resume } = suspendSparseSearch();
    const old = search.searchAsync('旧查询', { columns: [1], timeSliceMs: 1 });
    await suspended;
    const current = await search.searchAsync('新查询', { columns: [1], maxResults: 1 });
    expect(current.status).toBe('limited');
    resume();
    expect((await old).status).toBe('cancelled');
    expect(visited).toHaveBeenCalledTimes(1);
    expect(search.queryStr).toBe('新查询');
    expect(search.queryResult).toEqual(current.results);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('稀疏候选即使未到时间分片，也按访问数量检查取消', async () => {
    const table = createTable(2, 2);
    table.options.columns = [{ field: 'value', tree: true } as any];
    const controller = new AbortController();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none' });
    const visited = jest.fn();
    (search as any).asyncTreeCandidates = function* () {
      yield { col: 1, row: 0, value: '无命中', indexNumber: [0] };
      for (let index = 1; index < 1000; index++) {
        visited();
        if (index === 2) {
          controller.abort();
        }
        yield { col: 0, row: 0, skip: true };
      }
    };
    jest.spyOn(Date, 'now').mockReturnValue(0);
    const result = await search.searchAsync('不存在', { columns: [1], signal: controller.signal });
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(1);
    expect(visited).toHaveBeenCalledTimes(127);
  });

  test('十亿逻辑单元格达到结果上限即停止，关键字模式不登记整格样式', async () => {
    const table = createTable(100001, 10000);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', queryMethod: () => true });
    const result = await search.searchAsync('命中', { maxResults: 7 });
    expect(result.status).toBe('limited');
    expect(result.totalCells).toBe(1000010000);
    expect(result.results).toHaveLength(7);
    expect(table.getCellValue).toHaveBeenCalledTimes(7);
    expect(table.registerCustomCellStyle).not.toHaveBeenCalled();
    expect(table.scenegraph.updateCellContent).not.toHaveBeenCalled();
    search.next();
    search.prev();
    expect(table.arrangeCustomCellStyle).not.toHaveBeenCalled();
  });

  test('限定列并跳过表头，数字转为显示字符串，完整扫描无漏项', async () => {
    const table = createTable(4, 5);
    table.getCellValue.mockImplementation((_col, row) => row as any);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', skipHeader: true });
    const result = await search.searchAsync('2', { columns: [1, 3, 1] });
    expect(result.status).toBe('complete');
    expect(result.scannedCells).toBe(8);
    expect(result.results.map(item => [item.col, item.row, item.value])).toEqual([
      [1, 2, '2'],
      [3, 2, '2']
    ]);
    expect(table.getCellValue.mock.calls.every(([col]) => col === 1 || col === 3)).toBe(true);
  });

  test('预先取消与空查询都不访问数据', async () => {
    const table = createTable();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none' });
    const controller = new AbortController();
    controller.abort();
    expect((await search.searchAsync('a', { signal: controller.signal })).status).toBe('cancelled');
    expect((await search.searchAsync('')).status).toBe('complete');
    expect(table.getCellValue).not.toHaveBeenCalled();
  });

  test('无命中全范围任务分片让出执行权并可取消，不发布半成品', async () => {
    const table = createTable(100000, 10000);
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', callback });
    const controller = new AbortController();
    const progress = jest.fn(() => controller.abort());
    const result = await search.searchAsync('不存在', {
      signal: controller.signal,
      timeSliceMs: 1,
      onProgress: progress
    });
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBeGreaterThan(0);
    expect(result.scannedCells).toBeLessThan(1000000000);
    expect(progress).toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
    expect(search.queryResult).toEqual([]);
  });

  test.each(['queryMethod', 'getCellValue'])('按 %s 的实际耗时分片，不等满固定候选数量', async source => {
    const table = createTable(32, 1);
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    if (source === 'getCellValue') {
      table.getCellValue.mockImplementation(() => {
        now++;
        return '无命中';
      });
    }
    const search = new SearchComponent({
      table: table as any,
      highlightMode: 'none',
      queryMethod: () => {
        if (source === 'queryMethod') {
          now++;
        }
        return false;
      }
    });
    jest.spyOn(search as any, 'yieldToMain').mockResolvedValue(undefined);
    const progress: number[] = [];
    const result = await search.searchAsync('不存在', {
      timeSliceMs: 8,
      onProgress: snapshot => progress.push(snapshot.scannedCells)
    });
    expect(result.status).toBe('complete');
    expect(progress.slice(0, 4)).toEqual([8, 16, 24, 32]);
    expect(table.getCellValue).toHaveBeenCalledTimes(32);
  });

  test('有计算成本的匹配在首个时间片即可取消，不拖成一百毫秒长任务', async () => {
    const table = createTable(512, 1);
    const controller = new AbortController();
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const search = new SearchComponent({
      table: table as any,
      highlightMode: 'none',
      queryMethod: () => {
        now++;
        return false;
      }
    });
    const result = await search.searchAsync('不存在', {
      timeSliceMs: 8,
      signal: controller.signal,
      onProgress: () => controller.abort()
    });
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(8);
    expect(now).toBe(8);
    expect(search.queryResult).toEqual([]);
  });

  test('新查询取消旧查询，旧任务不覆盖新结果', async () => {
    const table = createTable(10, 2);
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', callback });
    const old = search.searchAsync('旧查询');
    const current = search.searchAsync('2');
    expect((await old).status).toBe('cancelled');
    expect((await current).status).toBe('complete');
    expect(search.queryStr).toBe('2');
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('同尺寸数据视图替换使扫描失效，旧结果也不能继续导航', async () => {
    const table = createTable(100000, 10000);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none' });
    const result = await search.searchAsync('不存在', {
      timeSliceMs: 1,
      onProgress: () => {
        table.cellTextHighlightRevision++;
      }
    });
    expect(result.status).toBe('cancelled');
    await search.searchAsync('1', { maxResults: 2 });
    table.cellTextHighlightRevision++;
    expect(search.next().results).toEqual([]);
  });

  test('合并单元格只保存一次；非法预算与列号明确报错', async () => {
    const table = createTable(2, 2);
    table.getCellRange.mockImplementation(() => ({ start: { col: 0, row: 0 }, end: { col: 1, row: 1 } }));
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', queryMethod: () => true });
    expect((await search.searchAsync('a')).results).toHaveLength(1);
    await expect(search.searchAsync('a', { columns: [-1] })).rejects.toThrow(RangeError);
    await expect(search.searchAsync('a', { maxResults: 0 })).rejects.toThrow(RangeError);
    await expect(search.searchAsync('a', { timeSliceMs: Infinity })).rejects.toThrow(RangeError);
  });
});
