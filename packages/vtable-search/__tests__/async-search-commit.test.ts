import { SearchComponent } from '../src';

function fixture() {
  const arrangements: any[] = [];
  const table = {
    rowCount: 3,
    colCount: 1,
    options: { columns: [{ field: 'name' }] },
    isReleased: false,
    cellTextHighlightRevision: 0,
    cellTextHighlightViewRevision: 0,
    isHeader: (_col: number, row: number) => row === 0,
    getCellValue: (_col: number, row: number): string => (row === 1 ? 'old' : 'new'),
    getCellRange: (col: number, row: number) => ({ start: { col, row }, end: { col, row } }),
    registerCustomCellStyle: jest.fn(),
    hasCustomCellStyle: () => true,
    arrangeCustomCellStyle: jest.fn(),
    customCellStylePlugin: {
      customCellStyleArrangement: arrangements,
      clearCustomCellStyleArrangement: () => arrangements.splice(0),
      addCustomCellStyleArrangement: (cellPosition: any, customStyleId = '__search_component_highlight') =>
        arrangements.push({ cellPosition, customStyleId })
    },
    scenegraph: { updateCellContent: jest.fn(), updateNextFrame: jest.fn() },
    getBodyVisibleRowRange: () => ({ rowStart: 0, rowEnd: 0 }),
    getBodyVisibleColRange: () => ({ colStart: 0, colEnd: 0 }),
    scrollToCell: jest.fn()
  };
  return table;
}

function treeFixture() {
  return Object.assign(fixture(), {
    options: { columns: [{ field: 'name', tree: true }] },
    records: [{ name: 'old' }, { name: 'new' }],
    internalProps: { layoutMap: { getHeaderCellAddressByField: () => ({ col: 0, row: 0 }) } },
    dataSource: { getTableIndex: (index: number | number[]) => (Array.isArray(index) ? index[0] : index) },
    getHierarchyState: () => 'expand',
    toggleHierarchyState: jest.fn()
  });
}

describe('异步搜索提交阶段的重入边界', () => {
  const phases = ['渲染', '跳转', '完成回调', '末次进度'] as const;
  const actions = ['同步新查询', '异步新查询', '取消', '释放', '数据变更', '信号取消'] as const;

  test.each(phases.flatMap(phase => actions.map(action => [phase, action] as const)))(
    '%s 中%s不能使旧任务晚发布或清除新状态',
    async (phase, action) => {
      const table = fixture();
      const controller = new AbortController();
      const callbacks: string[] = [];
      let armed = true;
      let nextTask: ReturnType<SearchComponent['searchAsync']> | undefined;
      const reenter = () => {
        if (!armed) {
          return;
        }
        armed = false;
        if (action === '同步新查询') {
          search.search('new');
        }
        if (action === '异步新查询') {
          nextTask = search.searchAsync('new');
        }
        if (action === '取消') {
          search.cancelSearch();
        }
        if (action === '释放') {
          search.release();
        }
        if (action === '数据变更') {
          table.cellTextHighlightRevision++;
        }
        if (action === '信号取消') {
          controller.abort();
        }
      };
      const search = new SearchComponent({
        table: table as any,
        skipHeader: true,
        autoJump: phase === '跳转',
        callback: result => {
          callbacks.push(result.queryStr);
          if (phase === '完成回调') {
            reenter();
          }
        }
      });
      if (phase === '渲染') {
        table.scenegraph.updateCellContent.mockImplementation(reenter);
      }
      if (phase === '跳转') {
        table.scrollToCell.mockImplementation(reenter);
      }
      let progressCalls = 0;
      const result = await search.searchAsync('old', {
        signal: controller.signal,
        onProgress: () => {
          progressCalls++;
          if (phase === '末次进度') {
            reenter();
          }
        }
      });
      expect(armed).toBe(false);
      expect(result.status).toBe('cancelled');
      if (nextTask) {
        expect((await nextTask).status).toBe('complete');
      }
      if (action === '同步新查询' || action === '异步新查询') {
        expect(search.queryStr).toBe('new');
        expect(search.queryResult.map(item => item.value)).toEqual(['new']);
        expect(callbacks[callbacks.length - 1]).toBe('new');
      } else {
        expect(search.queryStr).toBe('');
        expect(search.queryResult).toEqual([]);
      }
      if (phase === '渲染' || phase === '跳转') {
        expect(callbacks).not.toContain('old');
      }
      if (phase !== '末次进度') {
        expect(progressCalls).toBe(0);
      }
      search.release();
    }
  );
});

describe('搜索起始清理的任务所有权', () => {
  const actions = ['同步新查询', '异步新查询', '取消', '释放', '数据变更', '信号取消'] as const;

  test.each(actions)('清理旧样式时%s，旧异步任务不能认领新代次', async action => {
    const table = fixture();
    const controller = new AbortController();
    const callbacks: string[] = [];
    let nextTask: ReturnType<SearchComponent['searchAsync']> | undefined;
    let armed = true;
    const search = new SearchComponent({
      table: table as any,
      skipHeader: true,
      callback: result => callbacks.push(result.queryStr)
    });
    table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
    table.scenegraph.updateCellContent.mockImplementation(() => {
      if (!armed) {
        return;
      }
      armed = false;
      if (action === '同步新查询') {
        search.search('new');
      }
      if (action === '异步新查询') {
        nextTask = search.searchAsync('new');
      }
      if (action === '取消') {
        search.cancelSearch();
      }
      if (action === '释放') {
        search.release();
      }
      if (action === '数据变更') {
        table.cellTextHighlightRevision++;
      }
      if (action === '信号取消') {
        controller.abort();
      }
    });
    const result = await search.searchAsync('old', { signal: controller.signal });
    expect(armed).toBe(false);
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(0);
    expect(callbacks).not.toContain('old');
    if (nextTask) {
      expect((await nextTask).status).toBe('complete');
    }
    if (action === '同步新查询' || action === '异步新查询') {
      expect(search.queryStr).toBe('new');
      expect(search.queryResult.map(item => item.value)).toEqual(['new']);
      expect(callbacks).toEqual(['new']);
    } else {
      expect(search.queryStr).toBe('');
      expect(search.queryResult).toEqual([]);
    }
    search.release();
  });

  test.each(
    (['直接清理', '同步查询', '空异步查询'] as const).flatMap(operation =>
      (['同步新查询', '异步新查询'] as const).map(action => [operation, action] as const)
    )
  )('%s的旧样式刷新重入%s后不回写清空状态', async (operation, action) => {
    const table = fixture();
    const callbacks: string[] = [];
    let nextTask: ReturnType<SearchComponent['searchAsync']> | undefined;
    const search = new SearchComponent({
      table: table as any,
      skipHeader: true,
      callback: result => callbacks.push(result.queryStr)
    });
    let armed = true;
    table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
    table.scenegraph.updateCellContent.mockImplementation(() => {
      if (!armed) {
        return;
      }
      armed = false;
      if (action === '同步新查询') {
        search.search('new');
      }
      if (action === '异步新查询') {
        nextTask = search.searchAsync('new');
      }
    });
    if (operation === '直接清理') {
      search.clear();
    }
    if (operation === '同步查询') {
      expect(search.search('old').results).toEqual([]);
    }
    if (operation === '空异步查询') {
      expect((await search.searchAsync('')).status).toBe('cancelled');
    }
    if (nextTask) {
      expect((await nextTask).status).toBe('complete');
    }
    expect(armed).toBe(false);
    expect(search.queryStr).toBe('new');
    expect(search.queryResult.map(item => item.value)).toEqual(['new']);
    expect(callbacks).toEqual(['new']);
    search.release();
  });

  test.each(['起始清理', '提交绘制'])('%s期间直接释放表格后取消任务，不继续访问已释放的场景图', async phase => {
    const table = fixture();
    const graph = table.scenegraph;
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, skipHeader: true, callback });
    if (phase === '起始清理') {
      table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
      table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 2 });
    }
    let queuedFramesAtRelease = -1;
    graph.updateCellContent.mockImplementation(() => {
      queuedFramesAtRelease = graph.updateNextFrame.mock.calls.length;
      table.isReleased = true;
      (table as any).scenegraph = null;
      // 模拟原生绘制在业务释放回调后恢复，继续读取已释放资源的真实失败。
      throw new TypeError('绘制恢复时场景资源已释放');
    });
    expect((await search.searchAsync('old')).status).toBe('cancelled');
    expect(graph.updateCellContent).toHaveBeenCalledTimes(1);
    expect(graph.updateNextFrame).toHaveBeenCalledTimes(queuedFramesAtRelease);
    expect(search.queryResult).toEqual([]);
    expect(callback).not.toHaveBeenCalled();
    search.release();
  });

  test('活动表格的真实业务渲染错误仍向调用方抛出', async () => {
    const table = fixture();
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
    const failure = new Error('业务渲染失败');
    table.scenegraph.updateCellContent.mockImplementation(() => {
      throw failure;
    });
    await expect(search.searchAsync('old')).rejects.toBe(failure);
    expect(table.isReleased).toBe(false);
    search.release();
  });

  test('已释放表格不再读取行列布局，直接返回取消', async () => {
    const table = fixture();
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    table.isReleased = true;
    for (const property of ['rowCount', 'colCount']) {
      Object.defineProperty(table, property, {
        get: () => {
          throw new Error('释放后不能读取布局');
        }
      });
    }
    const result = await search.searchAsync('old', { columns: [0] });
    expect(result.status).toBe('cancelled');
    expect(result.scannedCells).toBe(0);
    search.release();
  });

  test.each(['异步重入', '同步重入', '直接清理', '当前格重叠'] as const)(
    '%s后按当前样式恢复全部旧缓存格，外层原生回写不能盖掉新色',
    async scenario => {
      const table = fixture();
      table.rowCount = 4;
      table.getCellValue = (_col, row) =>
        row === 1 && scenario === '当前格重叠' ? 'old new' : row === 3 ? 'new' : 'old';
      const painted = new Map([
        [1, 'base'],
        [2, 'base'],
        [3, 'base']
      ]);
      const callbacks: string[] = [];
      const search = new SearchComponent({
        table: table as any,
        skipHeader: true,
        callback: result => callbacks.push(result.queryStr)
      });
      let armed = false;
      let nextTask: ReturnType<SearchComponent['searchAsync']> | undefined;
      table.scenegraph.updateCellContent.mockImplementation((_col, row) => {
        const color = table.customCellStylePlugin.customCellStyleArrangement.some(item => item.cellPosition.row === row)
          ? 'highlight'
          : 'base';
        if (armed && row === 1) {
          armed = false;
          if (scenario === '异步重入') {
            nextTask = search.searchAsync('new');
          } else {
            search.search('new');
          }
        }
        // 原生渲染会在业务回调恢复后写回其先前计算的填色，不能只检查样式查询接口。
        painted.set(row, color);
      });
      await search.searchAsync('old');
      expect(painted.get(1)).toBe('highlight');
      expect(painted.get(2)).toBe('highlight');
      callbacks.length = 0;
      armed = true;
      if (scenario === '直接清理') {
        search.clear();
      } else {
        expect((await search.searchAsync('old')).status).toBe('cancelled');
      }
      if (nextTask) {
        expect((await nextTask).status).toBe('complete');
      }
      expect(armed).toBe(false);
      expect(search.queryStr).toBe('new');
      expect(callbacks).toEqual(['new']);
      expect(painted.get(2)).toBe('base');
      expect(painted.get(3)).toBe('highlight');
      expect(painted.get(1)).toBe(scenario === '当前格重叠' ? 'highlight' : 'base');
      expect(table.customCellStylePlugin.customCellStyleArrangement.map(item => item.cellPosition.row).sort()).toEqual(
        scenario === '当前格重叠' ? [1, 3] : [3]
      );
      expect((search as any).pendingStyleRefreshes.size).toBe(0);
      search.release();
    }
  );
});

describe('补刷队列的终止和释放', () => {
  afterEach(() => jest.useRealTimers());

  test.each(['直接清理', '同步查询', '异步查询', '重复清理'] as const)(
    '%s期间每次渲染都取消时，只清除已有缓存，不同步自我重排',
    async operation => {
      const table = fixture();
      const search = new SearchComponent({ table: table as any, skipHeader: true });
      const painted = new Map([
        [1, 'highlight'],
        [2, 'highlight']
      ]);
      table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
      table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 2 });
      let renders = 0;
      table.scenegraph.updateCellContent.mockImplementation((_col, row) => {
        // 失败时主动中断，保证回归自身不会卡住测试进程。
        if (++renders > 12) {
          throw new Error('同一缓存格补刷未终止');
        }
        const color = table.customCellStylePlugin.customCellStyleArrangement.some(item => item.cellPosition.row === row)
          ? 'highlight'
          : 'base';
        if (operation === '重复清理') {
          search.clear();
        } else {
          search.cancelSearch();
        }
        painted.set(row, color);
      });
      if (operation === '直接清理' || operation === '重复清理') {
        search.clear();
      }
      if (operation === '同步查询') {
        expect(search.search('old').results).toEqual([]);
      }
      if (operation === '异步查询') {
        expect((await search.searchAsync('old')).status).toBe('cancelled');
      }
      expect(renders).toBe(2);
      expect([...painted.values()]).toEqual(['base', 'base']);
      expect(table.customCellStylePlugin.customCellStyleArrangement).toEqual([]);
      expect((search as any).pendingStyleRefreshes.size).toBe(0);
      search.release();
    }
  );

  test('提交绘制中的持续纯取消也能清除半成品高亮并结束', async () => {
    const table = fixture();
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, skipHeader: true, callback });
    let renders = 0;
    table.scenegraph.updateCellContent.mockImplementation(() => {
      if (++renders > 12) {
        throw new Error('提交清理补刷未终止');
      }
      search.cancelSearch();
    });
    const result = await search.searchAsync('old');
    expect(result.status).toBe('cancelled');
    expect(renders).toBe(2);
    expect(search.queryResult).toEqual([]);
    expect(table.customCellStylePlugin.customCellStyleArrangement).toEqual([]);
    expect((search as any).pendingStyleRefreshes.size).toBe(0);
    expect(callback).not.toHaveBeenCalled();
    search.release();
  });

  test.each(['继续恢复', '释放后停止'] as const)('持续真实数据变更先让出执行权，随后%s', action => {
    jest.useFakeTimers();
    const table = fixture();
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
    let changing = true;
    let renders = 0;
    table.getCellValue = () => String(table.cellTextHighlightRevision);
    table.scenegraph.updateCellContent.mockImplementation(() => {
      if (++renders > 12) {
        throw new Error('持续数据变更没有让出执行权');
      }
      if (changing) {
        table.cellTextHighlightRevision++;
      }
    });
    search.clear();
    // 初次绘制加同批两次补刷后，仍有变化的坐标转到下一消息任务。
    expect(renders).toBe(3);
    expect(jest.getTimerCount()).toBe(1);
    if (action === '继续恢复') {
      changing = false;
      jest.runOnlyPendingTimers();
      expect(renders).toBe(4);
      expect((search as any).pendingStyleRefreshes.size).toBe(0);
      search.release();
    } else {
      search.release();
      const rendersAtRelease = renders;
      Object.defineProperty(table, 'scenegraph', {
        get: () => {
          throw new Error('控制器释放后不能再访问场景图');
        }
      });
      jest.runOnlyPendingTimers();
      expect(renders).toBe(rendersAtRelease);
      expect((search as any).pendingStyleRefreshes.size).toBe(0);
    }
    expect(jest.getTimerCount()).toBe(0);
  });

  test.each(['同步查询', '异步查询'] as const)('释放清理中重入%s不能重新提交，重复释放也不会重启', async action => {
    const table = fixture();
    const callback = jest.fn();
    const search = new SearchComponent({ table: table as any, skipHeader: true, callback });
    await search.searchAsync('old');
    callback.mockClear();
    const getValue = jest.spyOn(table, 'getCellValue');
    let nextTask: ReturnType<SearchComponent['searchAsync']> | undefined;
    let syncResult: ReturnType<SearchComponent['search']> | undefined;
    table.scenegraph.updateCellContent.mockImplementation(() => {
      search.release();
      if (action === '同步查询') {
        syncResult = search.search('new');
      } else {
        nextTask = search.searchAsync('new');
      }
    });
    search.release();
    if (nextTask) {
      expect((await nextTask).status).toBe('cancelled');
    }
    if (syncResult) {
      expect(syncResult.results).toEqual([]);
    }
    expect(getValue).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
    expect(search.queryStr).toBe('');
    expect(search.queryResult).toEqual([]);
    expect(table.customCellStylePlugin.customCellStyleArrangement).toEqual([]);
    expect((search as any).pendingStyleRefreshes.size).toBe(0);
  });

  test('控制器释放后查询和导航不再读取表格，订阅只解绑一次', async () => {
    const table = fixture();
    let listenerId = 0;
    const on = jest.fn(() => ++listenerId);
    const off = jest.fn();
    Object.assign(table, { on, off });
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    search.release();
    expect(off).toHaveBeenCalledTimes(4);
    for (const property of ['rowCount', 'colCount', 'isReleased', 'scenegraph', 'options']) {
      Object.defineProperty(table, property, {
        get: () => {
          throw new Error('控制器释放后不能再读取表格');
        }
      });
    }
    expect(search.search('new').results).toEqual([]);
    expect((await search.searchAsync('new', { columns: [0] })).status).toBe('cancelled');
    expect(search.next().results).toEqual([]);
    expect(search.prev().results).toEqual([]);
    search.jumpToCell({ col: 0, row: 1 });
    search.updateCellStyle();
    search.clear();
    search.release();
    expect(off).toHaveBeenCalledTimes(4);
  });

  test('释放中的活动业务异常继续抛出，控制器仍终止并解除订阅', async () => {
    const table = fixture();
    const off = jest.fn();
    Object.assign(table, { on: jest.fn(() => 1), off });
    const search = new SearchComponent({ table: table as any, skipHeader: true });
    table.customCellStylePlugin.addCustomCellStyleArrangement({ col: 0, row: 1 });
    const failure = new Error('清理期间业务渲染失败');
    table.scenegraph.updateCellContent.mockImplementation(() => {
      throw failure;
    });
    expect(() => search.release()).toThrow(failure);
    expect(off).toHaveBeenCalledTimes(4);
    expect(search.search('new').results).toEqual([]);
    expect((await search.searchAsync('new')).status).toBe('cancelled');
    search.release();
    expect(off).toHaveBeenCalledTimes(4);
  });
});

describe('同步扫描的任务所有权', () => {
  test.each(['flat', 'tree-field', 'tree-node'] as const)('%s匹配中释放后不再访问余下记录或追加旧结果', kind => {
    const table = kind === 'flat' ? fixture() : treeFixture();
    const callback = jest.fn();
    const getValue = jest.spyOn(table, 'getCellValue');
    const getRange = jest.spyOn(table, 'getCellRange');
    let queryCalls = 0;
    let nodeCalls = 0;
    const search = new SearchComponent({
      table: table as any,
      skipHeader: true,
      highlightMode: 'none',
      fieldsToSearch: ['name'],
      callback,
      queryMethod: () => {
        queryCalls++;
        if (queryCalls > 1) {
          throw new Error('释放后仍继续读取其他记录');
        }
        if (kind === 'tree-node') {
          return false;
        }
        search.release();
        return true;
      },
      treeQueryMethod: () => {
        nodeCalls++;
        if (nodeCalls > 1) {
          throw new Error('释放后仍继续匹配其他节点');
        }
        search.release();
        return true;
      }
    });
    expect(search.search('old').results).toEqual([]);
    expect(queryCalls).toBe(1);
    expect(nodeCalls).toBe(kind === 'tree-node' ? 1 : 0);
    expect(getValue).toHaveBeenCalledTimes(kind === 'flat' ? 1 : 0);
    expect(getRange).not.toHaveBeenCalled();
    expect(callback).not.toHaveBeenCalled();
    expect(search.queryStr).toBe('');
    expect(search.queryResult).toEqual([]);
  });

  test.each(
    (['flat', 'tree-field', 'tree-node'] as const).flatMap(kind =>
      (['sync', 'async'] as const).map(action => [kind, action] as const)
    )
  )('%s匹配回调中启动%s新查询，外层调用不污染新结果', async (kind, action) => {
    const table = kind === 'flat' ? fixture() : treeFixture();
    const callbacks: string[] = [];
    let armed = true;
    let pending: ReturnType<SearchComponent['searchAsync']> | undefined;
    let committed: typeof search.queryResult = [];
    const reenter = (query: string) => {
      if (!armed || query !== 'old') {
        return;
      }
      armed = false;
      if (action === 'sync') {
        search.search('new');
      } else {
        pending = search.searchAsync('new');
      }
    };
    const search = new SearchComponent({
      table: table as any,
      skipHeader: true,
      highlightMode: 'none',
      fieldsToSearch: ['name'],
      callback: result => {
        callbacks.push(result.queryStr);
        if (result.queryStr === 'new') {
          committed = result.results.map(item => ({ ...item }));
        }
      },
      queryMethod: (query, value) => {
        if (kind === 'tree-node') {
          return false;
        }
        reenter(query);
        return String(value).includes(query);
      },
      treeQueryMethod: (query, node) => {
        reenter(query);
        return String(node.name).includes(query);
      }
    });
    expect(search.search('old').results).toEqual([]);
    if (pending) {
      expect((await pending).status).toBe('complete');
    }
    expect(armed).toBe(false);
    expect(callbacks).toEqual(['new']);
    expect(search.queryStr).toBe('new');
    expect(search.queryResult).toHaveLength(1);
    expect(search.queryResult).toEqual(committed);
    search.release();
  });

  test.each(
    [false, true].flatMap(tree => (['sync', 'async', 'release'] as const).map(action => [tree, action] as const))
  )('同步完成回调中%s树表重入%s，恢复后不绘制或发布旧查询', async (tree, action) => {
    const table = tree ? treeFixture() : fixture();
    const callbacks: string[] = [];
    let pending: ReturnType<SearchComponent['searchAsync']> | undefined;
    const search = new SearchComponent({
      table: table as any,
      skipHeader: true,
      fieldsToSearch: ['name'],
      callback: result => {
        callbacks.push(result.queryStr);
        if (result.queryStr !== 'old') {
          return;
        }
        if (action === 'release') {
          search.release();
        }
        if (action === 'sync') {
          search.search('new');
        }
        if (action === 'async') {
          pending = search.searchAsync('new');
        }
      }
    });
    expect(search.search('old').results).toEqual([]);
    if (pending) {
      expect((await pending).status).toBe('complete');
    }
    expect(callbacks).toEqual(action === 'release' ? ['old'] : ['old', 'new']);
    expect(search.queryStr).toBe(action === 'release' ? '' : 'new');
    expect(search.queryResult.map(item => item.value)).toEqual(action === 'release' ? [] : ['new']);
    expect([
      ...new Set(table.customCellStylePlugin.customCellStyleArrangement.map(item => item.cellPosition.row))
    ]).toEqual(action === 'release' ? [] : [2]);
    search.release();
  });

  test('业务取值中释放控制器后不再调用匹配方法', () => {
    const table = fixture();
    const queryMethod = jest.fn(() => true);
    const search = new SearchComponent({ table: table as any, skipHeader: true, highlightMode: 'none', queryMethod });
    table.getCellValue = () => {
      search.release();
      return 'old';
    };
    expect(search.search('old').results).toEqual([]);
    expect(queryMethod).not.toHaveBeenCalled();
    expect(search.queryResult).toEqual([]);
  });
});
