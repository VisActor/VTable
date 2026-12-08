import { ListTable } from '../src';
import { SearchComponent } from '../../vtable-search/src';
import { createDiv } from './dom';

describe('源自动刷新异常的搜索收尾', () => {
  let table: ListTable;
  let search: SearchComponent;
  let host: HTMLElement;
  function create(customRender?: () => null, queryMethod?: (query: string, value: unknown) => boolean) {
    host = createDiv();
    host.style.cssText = 'width:600px;height:300px';
    table = new ListTable({
      container: host,
      columns: [{ field: 'name', width: 160, sort: true, customRender }],
      records: [{ name: 'needle' }, { name: 'aaa' }],
      sortState: { field: 'name', order: 'asc' }
    });
    search = new SearchComponent({ table, skipHeader: true, highlightMode: 'none', queryMethod });
  }
  const write = (batch: boolean, value = '000', options?: { triggerEvent?: boolean; autoRefresh?: boolean }) => {
    if (batch) {
      table.changeCellValuesByRecords([{ recordIndex: 0, field: 'name', value }], options);
    } else {
      table.changeCellValueByRecord(0, 'name', value, options);
    }
  };
  const versions = () => [table.cellTextHighlightRevision, table.cellTextHighlightViewRevision];
  afterEach(() => {
    search?.release();
    table?.release();
    host?.remove();
    jest.restoreAllMocks();
  });

  test.each([false, true])('同值重排后绘制异常不能让在途搜索complete旧坐标（批量=%s）', async batch => {
    const error = new Error('源重排绘制失败');
    let fail = false;
    let trigger = false;
    let caught: unknown;
    create(
      (): null => {
        if (fail) {
          fail = false;
          throw error;
        }
        return null;
      },
      (query, value) => {
        if (trigger) {
          trigger = false;
          fail = true;
          try {
            write(batch);
          } catch (e) {
            caught = e;
          }
        }
        return String(value).includes(query);
      }
    );
    write(false, '000', { triggerEvent: false, autoRefresh: false });
    const data = table.cellTextHighlightRevision;
    const view = table.cellTextHighlightViewRevision;
    trigger = true;
    const result = await search.searchAsync('aaa');
    expect(caught).toBe(error);
    expect([table.getCellValue(0, 1), table.getCellValue(0, 2)]).toEqual(['000', 'aaa']);
    expect(table.cellTextHighlightRevision).toBe(data);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    expect(result.status).toBe('cancelled');
    expect(search.queryResult).toEqual([]);
  });

  test.each([false, true])('失败重排保留积压，重试成功后才消费且后续同值不失效（批量=%s）', batch => {
    create();
    write(false, '000', { triggerEvent: false, autoRefresh: false });
    const error = new Error('场景构造失败');
    jest.spyOn(table.scenegraph, 'createSceneGraph').mockImplementationOnce(() => {
      throw error;
    });
    const view = table.cellTextHighlightViewRevision;
    expect(() => write(batch)).toThrow(error);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(view);
    const failedView = table.cellTextHighlightViewRevision;
    write(batch);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(failedView);
    expect([table.getCellValue(0, 1), table.getCellValue(0, 2)]).toEqual(['000', 'aaa']);
    const consumed = versions();
    write(batch);
    expect(versions()).toEqual(consumed);
  });

  test.each([false, true])('实际源写入的事件查询在刷新异常后也失效（批量=%s）', batch => {
    let fail = false;
    let eventRevision = -1;
    const error = new Error('事件后绘制失败');
    create((): null => {
      if (fail) {
        fail = false;
        throw error;
      }
      return null;
    });
    const id = table.on('change_cell_values', () => {
      search.search('aaa');
      eventRevision = table.cellTextHighlightRevision;
      fail = true;
    });
    try {
      expect(() => write(batch)).toThrow(error);
      expect(table.cellTextHighlightRevision).toBeGreaterThan(eventRevision);
      expect(search.next().results).toEqual([]);
    } finally {
      table.off(id);
    }
  });

  test.each([false, true])('排序开始前的业务异常仍传播且保留待重排状态（批量=%s）', batch => {
    create();
    write(false, '000', { triggerEvent: false, autoRefresh: false });
    const error = new Error('筛选回放失败');
    jest.spyOn(table.dataSource, 'updateFilterRulesForSorted').mockImplementationOnce(() => {
      throw error;
    });
    expect(() => write(batch)).toThrow(error);
    const beforeRetry = table.cellTextHighlightViewRevision;
    write(batch);
    expect(table.cellTextHighlightViewRevision).toBeGreaterThan(beforeRetry);
    expect([table.getCellValue(0, 1), table.getCellValue(0, 2)]).toEqual(['000', 'aaa']);
  });
});
