import { SearchComponent } from '../src';

function fixture(
  options: { headers?: any[]; ids?: number[][]; records?: any[]; columns?: any[]; offset?: number } = {}
) {
  const headers = options.headers ?? [
    { id: 0, field: 'tree' },
    { id: 1, field: 'value' }
  ];
  const ids = options.ids ?? [headers.map(header => header.id)];
  const lookup = jest.fn((field: string) => {
    const header = headers.find(item => item.field === field);
    if (!header) {
      return undefined;
    }
    for (let row = 0; row < ids.length; row++) {
      const col = ids[row].indexOf(header.id);
      if (col >= 0) {
        return { col: col + (options.offset ?? 0), row };
      }
    }
    return undefined;
  });
  const table = {
    rowCount: 2,
    colCount: ids[0].length + (options.offset ?? 0),
    cellTextHighlightRevision: 0,
    cellTextHighlightViewRevision: 0,
    isReleased: false,
    options: { columns: options.columns ?? [{ field: 'tree', tree: true }, { field: 'value' }] },
    records: options.records ?? [{ tree: 'root', value: 'data' }],
    internalProps: {
      layoutMap: {
        headerObjects: headers,
        _headerCellIds: ids,
        leftRowSeriesNumberColumnCount: options.offset ?? 0,
        getHeaderCellAddressByField: lookup
      }
    },
    isHeader: (_col: number, row: number) => row === 0,
    scenegraph: { updateNextFrame: jest.fn() }
  };
  return { table, lookup };
}

describe('树候选生成的预算和字段映射', () => {
  afterEach(() => jest.restoreAllMocks());

  test('一万列限定最后一列不再逐字段线性查找表头', async () => {
    const headers = Array.from({ length: 10000 }, (_, id) => ({ id, field: 'c' + id }));
    const { table, lookup } = fixture({
      headers,
      columns: [{ field: 'c0', tree: true }],
      records: [
        new Proxy(Object.fromEntries(headers.map(header => [header.field, 'data'])), {
          ownKeys() {
            throw new Error('单列范围不应枚举宽节点的全部字段');
          }
        })
      ]
    });
    const queryMethod = jest.fn((_query: string, _value: any, _option: { col: number }) => false);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', queryMethod });
    const result = await search.searchAsync('absent', { columns: [9999], timeSliceMs: 1 });
    expect(result.status).toBe('complete');
    expect(result.scannedCells).toBe(1);
    expect(queryMethod).toHaveBeenCalledTimes(1);
    expect(queryMethod).toHaveBeenCalledWith('absent', 'data', { col: 9999, row: 0, table });
    expect(lookup).not.toHaveBeenCalled();
  });

  test('表头映射准备本身可分片和取消，不计作已扫描单元格', async () => {
    let now = 0;
    let reads = 0;
    const headers = new Proxy(
      Array.from({ length: 1000 }, (_, id) => ({ id, field: 'c' + id })),
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) {
            now++;
            reads++;
          }
          return Reflect.get(target, key, receiver);
        }
      }
    );
    const { table } = fixture({ headers, columns: [{ field: 'c0', tree: true }] });
    const recordReads = jest.fn(() => [{ c0: 'root' }]);
    Object.defineProperty(table, 'records', { get: recordReads });
    reads = 0;
    now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    const controller = new AbortController();
    const progress = jest.fn(() => controller.abort());
    const search = new SearchComponent({ table: table as any, highlightMode: 'none' });
    const result = await search.searchAsync('absent', {
      timeSliceMs: 8,
      signal: controller.signal,
      onProgress: progress
    });
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(0);
    expect(reads).toBe(8);
    expect(recordReads).not.toHaveBeenCalled();
    expect(progress).toHaveBeenCalledWith({ scannedCells: 0, totalCells: undefined, matchedCells: 0 });
  });

  test('保留节点字段顺序、显式字段重复、嵌套表头首地址及系列号偏移', async () => {
    const node = { chosen: 'one', dup: 'two' };
    const { table } = fixture({
      headers: [
        { id: 1, field: 'dup' },
        { id: 2, field: 'chosen' },
        { id: 3, field: 'dup' }
      ],
      ids: [
        [99, 99, 3],
        [2, 1, 3]
      ],
      offset: 1,
      records: [node],
      columns: [{ field: 'dup', tree: true }]
    });
    const queryMethod = jest.fn((_query: string, _value: any, _option: { col: number }) => false);
    const treeQueryMethod = jest.fn((_query: string, _node: any, _fields?: string[], _option?: any) => false);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', queryMethod, treeQueryMethod });
    await search.searchAsync('absent', { columns: [1, 2] });
    expect(queryMethod.mock.calls.map(call => [call[1], call[2].col])).toEqual([
      ['one', 1],
      ['two', 2]
    ]);
    expect(treeQueryMethod).toHaveBeenLastCalledWith('absent', node, ['chosen', 'dup'], { table });
    queryMethod.mockClear();
    search.fieldsToSearch = ['dup', 'chosen', 'dup'];
    await search.searchAsync('absent', { columns: [1, 2] });
    expect(queryMethod.mock.calls.map(call => [call[1], call[2].col])).toEqual([
      ['two', 2],
      ['one', 1],
      ['two', 2]
    ]);
    expect(treeQueryMethod).toHaveBeenLastCalledWith('absent', node, ['dup', 'chosen', 'dup'], { table });
    queryMethod.mockClear();
    await search.searchAsync('absent', { columns: [3] });
    expect(queryMethod).not.toHaveBeenCalled();
  });

  test('首个重复字段没有可见地址时不错误采用后一个同名表头', async () => {
    const { table } = fixture({
      headers: [
        { id: 1, field: 'dup' },
        { id: 2, field: 'dup' },
        { id: 3, field: 'tree' }
      ],
      ids: [[2, 3]],
      records: [{ dup: 'needle', tree: 'root' }]
    });
    const queryMethod = jest.fn(() => true);
    const search = new SearchComponent({ table: table as any, highlightMode: 'none', queryMethod });
    const result = await search.searchAsync('needle', { columns: [0] });
    expect(result.results).toEqual([]);
    expect(result.scannedCells).toBe(0);
    expect(queryMethod).not.toHaveBeenCalled();
  });
});
