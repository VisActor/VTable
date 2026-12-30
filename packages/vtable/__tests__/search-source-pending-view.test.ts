import { ListTable } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

describe('源刷新积压与同步校验的搜索失效', () => {
  let table: ListTable;
  let search: SearchComponent;
  let container: HTMLElement;
  const createTable = (options: any = {}) => {
    container = createDiv();
    container.style.cssText = 'width:600px;height:300px';
    table = new ListTable({
      container,
      columns: [{ field: 'name', width: 160, sort: true }],
      records: [{ name: 'needle' }, { name: 'aaa' }],
      sortState: { field: 'name', order: 'asc' },
      ...options
    });
    search = new SearchComponent({ table, highlightMode: 'none', skipHeader: true });
  };
  const write = (batch: boolean, options?: { triggerEvent?: boolean; autoRefresh?: boolean }) => {
    if (batch) {
      table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: '000' }], options);
    } else {
      table.changeCellValueByRecord(0, 'name', '000', options);
    }
  };
  const revisions = () => [table.cellTextHighlightRevision, table.cellTextHighlightViewRevision];
  afterEach(() => {
    search?.release();
    table?.release();
    container?.remove();
    jest.restoreAllMocks();
  });

  test.each(
    [false, true].flatMap(batchWrite =>
      [false, true].flatMap(batchRefresh => [false, true].map(silent => [batchWrite, batchRefresh, silent] as const))
    )
  )('积压写入=%s、刷新=%s、静默=%s时同值刷新仍使重排坐标失效', async (batchWrite, batchRefresh, silent) => {
    createTable();
    write(
      batchWrite,
      silent ? { triggerEvent: false, ...(batchWrite ? { autoRefresh: false } : {}) } : { autoRefresh: false }
    );
    expect([table.getCellValue(0, 1), table.getCellValue(0, 2)]).toEqual(['aaa', '000']);
    expect((await search.searchAsync('aaa', { columns: [0] })).results[0].row).toBe(1);
    const [data, view] = revisions();
    write(batchRefresh);
    expect([table.getCellValue(0, 1), table.getCellValue(0, 2)]).toEqual(['000', 'aaa']);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
    const consumed = revisions();
    write(batchRefresh);
    expect(revisions()).toEqual(consumed);
  });

  test.each([false, true])('筛选视图的积压变更也由同值源刷新消费（批量=%s）', async batch => {
    createTable({ sortState: null });
    table.updateFilterRules([{ filterKey: 'name', filteredValues: ['needle', 'aaa'] }]);
    table.changeCellValueByRecord(0, 'name', 'gone', { autoRefresh: false });
    expect((await search.searchAsync('aaa', { columns: [0] })).results[0].row).toBe(2);
    const view = table.cellTextHighlightViewRevision;
    if (batch) {
      table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value: 'gone' }]);
    } else {
      table.changeCellValueByRecord(0, 'name', 'gone');
    }
    expect(table.rowCount).toBe(2);
    expect(table.getCellValue(0, 1)).toBe('aaa');
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test.each([false, true].flatMap(source => [false, true].map(batch => [source, batch] as const)))(
    '其他单格写入入口也登记积压（源字段=%s、批量消费=%s）',
    async (source, batch) => {
      createTable();
      if (source) {
        table.changeSourceCellValue(0, 'name', '000');
      } else {
        table.changeCellValue(0, 2, '000', false, false, true);
      }
      expect((await search.searchAsync('aaa', { columns: [0] })).results[0].row).toBe(1);
      const view = table.cellTextHighlightViewRevision;
      write(batch);
      expect(table.getCellValue(0, 2)).toBe('aaa');
      expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
      expect(search.next().results).toEqual([]);
    }
  );

  test('普通批量单元格写入没有重放筛选时保留积压', async () => {
    createTable({ sortState: null });
    table.updateFilterRules([{ filterKey: 'name', filteredValues: ['needle', 'aaa'] }]);
    await table.changeCellValues(0, 1, [['gone']], false, false, true);
    expect((await search.searchAsync('aaa', { columns: [0] })).results[0].row).toBe(2);
    const view = table.cellTextHighlightViewRevision;
    table.changeCellValueByRecord(0, 'name', 'gone');
    expect(table.getCellValue(0, 1)).toBe('aaa');
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test('批量写入已内部完成排序后，同值源刷新不重复失效', async () => {
    createTable();
    // 当前批量入口仍通过兼容标识识别排序字段，显式覆盖已有的内部排序分支。
    Object.defineProperty(table.dataSource, 'lastOrderField', { value: 'name', configurable: true });
    await table.changeCellValues(0, 2, [['000']], false, false, true);
    expect(table.getCellValue(0, 1)).toBe('000');
    const consumed = revisions();
    write(false);
    expect(revisions()).toEqual(consumed);
  });

  test('内部排序回调的新写入不被开始前的重排快照误消费', async () => {
    let armed = false;
    createTable({
      columns: [
        {
          field: 'name',
          width: 160,
          sort: (a: string, b: string) => {
            if (armed) {
              armed = false;
              table.changeCellValueByRecord(1, 'name', '-1', { triggerEvent: false });
            }
            return String(a).localeCompare(String(b));
          }
        }
      ]
    });
    Object.defineProperty(table.dataSource, 'lastOrderField', { value: 'name', configurable: true });
    armed = true;
    await table.changeCellValues(0, 2, [['000']], false, false, true);
    expect(armed).toBe(false);
    const view = table.cellTextHighlightViewRevision;
    table.changeCellValueByRecord(1, 'name', '-1');
    expect(table.getCellValue(0, 1)).toBe('-1');
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    const consumed = revisions();
    table.changeCellValueByRecord(1, 'name', '-1');
    expect(revisions()).toEqual(consumed);
  });

  test.each([false, true])('表头标题修改不登记源数据积压（批量=%s）', async batch => {
    createTable();
    if (batch) {
      await table.changeCellValues(0, 0, [['新标题']], false, false, true);
    } else {
      table.changeCellValue(0, 0, '新标题', false, false, true);
    }
    const unchanged = revisions();
    table.changeCellValueByRecord(0, 'name', 'needle');
    expect(revisions()).toEqual(unchanged);
  });

  test('公开刷新成功后消费积压，随后同值写入不再增加版本', () => {
    createTable();
    write(false, { triggerEvent: false });
    table.refreshAfterSourceChange();
    const consumed = revisions();
    write(true);
    expect(revisions()).toEqual(consumed);
  });

  test('分组视图消费积压源变更后清除旧坐标，但不重复失效', async () => {
    createTable({
      sortState: null,
      groupBy: ['category'],
      hierarchyExpandLevel: 2,
      columns: [
        { field: 'category', width: 160 },
        { field: 'name', width: 160 }
      ],
      records: [
        { category: 'A', name: 'needle' },
        { category: 'A', name: 'aaa' }
      ]
    });
    table.changeCellValueByRecord(0, 'category', 'B', { autoRefresh: false });
    await search.searchAsync('needle', { columns: [1] });
    const view = table.cellTextHighlightViewRevision;
    table.changeCellValueByRecord(0, 'category', 'B');
    expect(table.dataSource.records).toHaveLength(2);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
    const consumed = revisions();
    table.changeCellValueByRecord(0, 'category', 'B');
    expect(revisions()).toEqual(consumed);
  });

  test('刷新抛错不能遗失积压状态，下一次同值刷新仍会失效', () => {
    createTable();
    write(false, { triggerEvent: false });
    const render = jest.spyOn(table.scenegraph, 'createSceneGraph').mockImplementationOnce(() => {
      throw new Error('模拟刷新失败');
    });
    expect(() => table.refreshAfterSourceChange()).toThrow('模拟刷新失败');
    render.mockRestore();
    const view = table.cellTextHighlightViewRevision;
    write(true);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    const consumed = revisions();
    write(false);
    expect(revisions()).toEqual(consumed);
  });

  test('刷新业务回调中的新源写入留给下一次刷新，不被旧刷新误消费', async () => {
    let armed = false;
    createTable({
      columns: [
        {
          field: 'name',
          width: 160,
          sort: true,
          customRender: (): null => {
            if (armed) {
              armed = false;
              table.changeCellValueByRecord(1, 'name', '-1', { triggerEvent: false });
            }
            return null;
          }
        }
      ]
    });
    write(false, { triggerEvent: false });
    armed = true;
    table.refreshAfterSourceChange();
    expect(armed).toBe(false);
    expect((await search.searchAsync('000', { columns: [0] })).results[0].row).toBe(1);
    const view = table.cellTextHighlightViewRevision;
    table.changeCellValueByRecord(1, 'name', '-1');
    expect(table.getCellValue(0, 2)).toBe('000');
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(search.next().results).toEqual([]);
  });

  test('关闭排序重放的公开刷新不提前消费尚未应用的排序积压', () => {
    createTable();
    write(false, { triggerEvent: false });
    table.refreshAfterSourceChange({ reapplySort: false, reapplyFilter: false });
    const view = table.cellTextHighlightViewRevision;
    write(true);
    expect(table.getCellValue(0, 1)).toBe('000');
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
  });

  test('没有筛选排序的同值刷新，以及新数据源后的同值刷新不无谓失效', () => {
    createTable({ sortState: null });
    write(false, { triggerEvent: false });
    const plain = revisions();
    write(true);
    expect(revisions()).toEqual(plain);
    table.updateSortState({ field: 'name', order: 'asc' });
    table.changeCellValueByRecord(0, 'name', '999', { triggerEvent: false });
    table.setRecords([{ name: '000' }, { name: 'aaa' }]);
    const replaced = revisions();
    write(false);
    expect(revisions()).toEqual(replaced);
  });

  test.each(['同步校验', '编辑器工厂'])('%s重入搜索后，后续静默批写不能保留旧坐标', async mode => {
    let queriedRevision = -1;
    const query = () => {
      expect(search.search('needle').results[0].row).toBe(2);
      queriedRevision = table.cellTextHighlightRevision;
    };
    const editor = {
      validateValue: (_value: string, _old: string, cell: { row: number }) => {
        if (mode === '同步校验' && cell.row === 2) {
          query();
        }
        return true;
      }
    };
    createTable({
      sortState: null,
      records: [{ name: 'first' }, { name: 'needle' }],
      columns: [
        {
          field: 'name',
          width: 160,
          editor:
            mode === '编辑器工厂'
              ? (cell: { row: number }) => {
                  if (cell.row === 2) {
                    query();
                  }
                  return editor;
                }
              : editor
        }
      ]
    });
    await table.changeCellValues(0, 1, [['changed-first'], ['gone']], true, false, true);
    expect(queriedRevision).toBeGreaterThan(-1);
    expect(table.cellTextHighlightRevision).toBeGreaterThan(queriedRevision);
    expect(table.getCellValue(0, 2)).toBe('gone');
    expect(search.next().results).toEqual([]);
  });

  test('无需调用编辑器的同步连续批写仍合并失效，纯同值写入不失效', async () => {
    createTable({ sortState: null });
    const data = table.cellTextHighlightRevision;
    await table.changeCellValues(0, 1, [['first'], ['second']], false, false, true);
    expect(table.cellTextHighlightRevision).toBe(data + 1);
    const unchanged = revisions();
    await table.changeCellValues(0, 1, [['first'], ['second']], false, false, true);
    expect(revisions()).toEqual(unchanged);
  });

  test('异步校验暂停期间的新查询在后续实际写入时失效', async () => {
    let releaseSecond!: (value: boolean) => void;
    const editor = {
      validateValue: (_value: string, _old: string, cell: { row: number }) =>
        cell.row === 1 ? true : new Promise<boolean>(resolve => (releaseSecond = resolve))
    };
    createTable({
      sortState: null,
      records: [{ name: 'first' }, { name: 'needle' }],
      columns: [{ field: 'name', width: 160, editor }]
    });
    const updating = table.changeCellValues(0, 1, [['changed-first'], ['gone']], true, false, true);
    const pending = search.searchAsync('needle', { columns: [0] });
    releaseSecond(true);
    await updating;
    expect((await pending).status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test('同步校验拒绝后续写入时，其重入的新查询仍有效', async () => {
    let queriedRevision = -1;
    const editor = {
      validateValue: (_value: string, _old: string, cell: { row: number }) => {
        if (cell.row === 1) {
          return true;
        }
        search.search('needle');
        queriedRevision = table.cellTextHighlightRevision;
        return false;
      }
    };
    createTable({
      sortState: null,
      records: [{ name: 'first' }, { name: 'needle' }],
      columns: [{ field: 'name', width: 160, editor }]
    });
    await table.changeCellValues(0, 1, [['changed-first'], ['gone']], true, false, true);
    expect(table.cellTextHighlightRevision).toBe(queriedRevision);
    expect(search.next().results[0].value).toBe('needle');
  });

  test('贡献器的首个失效回调重入搜索后，静默批次不会遗留中间快照', async () => {
    createTable({ sortState: null, records: [{ name: 'first' }, { name: 'needle' }] });
    let armed = true;
    let queriedRevision = -1;
    const remove = table.registerCellTextHighlight(
      '批写重入测试',
      () => undefined,
      () => {
        if (!armed) {
          return;
        }
        armed = false;
        search.search('needle');
        queriedRevision = table.cellTextHighlightRevision;
      }
    );
    try {
      await table.changeCellValues(0, 1, [['changed-first'], ['gone']], false, false, true);
      expect(armed).toBe(false);
      expect(table.cellTextHighlightRevision).toBeGreaterThan(queriedRevision);
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test.each(
    [false, true].flatMap(triggerEvent => [false, true].map(skipAggregate => [triggerEvent, skipAggregate] as const))
  )('失效回调注销自身再查询不遗留中间快照（单格事件=%s、关闭聚合=%s）', async (triggerEvent, skipAggregate) => {
    createTable({ sortState: null, records: [{ name: 'first' }, { name: 'needle' }] });
    let queriedRevision = -1;
    const remove = table.registerCellTextHighlight(
      '自注销贡献器',
      () => undefined,
      () => {
        remove();
        expect(table.hasCellTextHighlight).toBe(false);
        expect(search.search('needle').results[0].row).toBe(2);
        queriedRevision = table.cellTextHighlightRevision;
      }
    );
    try {
      await table.changeCellValues(0, 1, [['changed-first'], ['gone']], false, triggerEvent, skipAggregate);
      expect(queriedRevision).toBeGreaterThan(-1);
      expect(table.hasCellTextHighlight).toBe(false);
      expect(table.getCellValue(0, 2)).toBe('gone');
      if (!triggerEvent && skipAggregate) {
        expect(table.cellTextHighlightRevision).toBeGreaterThan(queriedRevision);
      }
      expect(search.next().results).toEqual([]);
    } finally {
      remove();
    }
  });

  test.each(['提交渲染', '完成回调'].flatMap(phase => [false, true].map(newQuery => [phase, newQuery] as const)))(
    '真实数据事件取消旧任务后清除旧样式并保留新查询（%s、新查询=%s）',
    async (phase, newQuery) => {
      let armed = false;
      const callbacks: string[] = [];
      const change = () => {
        if (!armed) {
          return;
        }
        armed = false;
        table.changeCellValue(0, 2, 'changed');
        if (newQuery) {
          search.search('changed');
        }
      };
      createTable({
        sortState: null,
        columns: [
          {
            field: 'name',
            width: 160,
            customRender: (): null => {
              if (phase === '提交渲染') {
                change();
              }
              return null;
            }
          }
        ]
      });
      search.release();
      search = new SearchComponent({
        table,
        skipHeader: true,
        callback: result => {
          callbacks.push(result.queryStr);
          if (phase === '完成回调') {
            change();
          }
        }
      });
      const normalBackground = table.getCellStyle(0, 1).bgColor;
      armed = true;
      const result = await search.searchAsync('needle');
      expect(armed).toBe(false);
      expect(result.status).toBe('cancelled');
      expect(table.getCellStyle(0, 1).bgColor).toBe(normalBackground);
      if (newQuery) {
        expect(search.queryStr).toBe('changed');
        expect(search.queryResult.map(item => item.row)).toEqual([2]);
        expect(table.getCellStyle(0, 2).bgColor).toBe('rgba(255, 255, 0, 0.2)');
        expect(callbacks[callbacks.length - 1]).toBe('changed');
      } else {
        expect(search.queryStr).toBe('');
        expect(search.queryResult).toEqual([]);
        expect(table.customCellStylePlugin.customCellStyleArrangement).toHaveLength(0);
      }
    }
  );
});
