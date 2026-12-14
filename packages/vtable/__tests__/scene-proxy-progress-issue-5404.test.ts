// @ts-nocheck
import { SceneProxy } from '../src/scenegraph/group-creater/progress/proxy';

jest.mock('../src/scenegraph/stick-text', () => ({
  handleTextStick: jest.fn()
}));

describe('SceneProxy.progress() issue #5404', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const createMockTable = ({
    tableNoFrameWidth = 0,
    tableNoFrameHeight = 0,
    colCount = 20,
    rowCount = 50
  } = {}) => ({
    tableNoFrameWidth,
    tableNoFrameHeight,
    defaultColWidth: 80,
    defaultRowHeight: 40,
    colCount,
    rowCount,
    frozenColCount: 0,
    frozenRowCount: 0,
    rightFrozenColCount: 0,
    bottomFrozenRowCount: 0,
    columnHeaderLevelCount: 1,
    widthMode: 'standard',
    heightMode: 'standard',
    options: {},
    internalProps: { transpose: false },
    isPivotChart: () => false,
    isPivotTable: () => false,
    isAutoRowHeight: () => false,
    scenegraph: {
      updateNextFrame: jest.fn()
    }
  });

  test('does not schedule infinite progress timers when container size is 0x0 or negative, and resumes after resize', async () => {
    const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
    const table = createMockTable({ tableNoFrameWidth: 0, tableNoFrameHeight: 0, colCount: 20, rowCount: 50 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();
    proxy.currentCol = 14;
    proxy.colEnd = 14;
    proxy.colUpdatePos = 15;
    proxy.currentRow = 29;
    proxy.rowEnd = 29;
    proxy.rowUpdatePos = 30;

    expect(proxy.taskColCount).toBe(0);
    expect(proxy.taskRowCount).toBe(0);

    await proxy.progress();
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // Negative frame size (e.g. 1x1 container after subtracting border/scrollbar) also clamps to 0
    table.tableNoFrameWidth = -10;
    table.tableNoFrameHeight = -100;
    proxy.resize();
    expect(proxy.taskColCount).toBe(0);
    expect(proxy.taskRowCount).toBe(0);

    await proxy.progress();
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
    expect(setTimeoutSpy).not.toHaveBeenCalled();

    // Stub cell group creators to advance cursors like real implementation
    jest.spyOn(proxy, 'createColGroup').mockImplementation(onceCount => {
      proxy.currentCol = Math.min(proxy.totalCol, proxy.currentCol + onceCount);
      proxy.colEnd = proxy.currentCol;
      proxy.colUpdatePos = proxy.colEnd + 1;
    });
    jest.spyOn(proxy, 'createRowCellGroup').mockImplementation(onceCount => {
      proxy.currentRow = Math.min(proxy.totalRow, proxy.currentRow + onceCount);
      proxy.rowEnd = proxy.currentRow;
      proxy.rowUpdatePos = proxy.rowEnd + 1;
    });

    // Container becomes visible -> resize() recalculates positive task counts and progress() completes
    table.tableNoFrameWidth = 400;
    table.tableNoFrameHeight = 320;
    proxy.resize();
    expect(proxy.taskColCount).toBe(5);
    expect(proxy.taskRowCount).toBe(8);

    const progressDone = proxy.progress();
    expect(proxy.isProgressing).toBe(true);
    expect(proxy.progressTimer).not.toBeNull();

    await progressDone;

    expect(proxy.currentCol).toBe(proxy.totalCol);
    expect(proxy.currentRow).toBe(proxy.totalRow);
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
  });

  test('createCol() and updateColCellGroupsAsync() use taskColCount instead of taskRowCount', async () => {
    const table = createMockTable({ tableNoFrameWidth: 400, tableNoFrameHeight: 0, colCount: 20, rowCount: 10 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();

    expect(proxy.taskColCount).toBe(5);
    expect(proxy.taskRowCount).toBe(0);

    const createColGroupSpy = jest.spyOn(proxy, 'createColGroup').mockImplementation(() => {});
    const updateColGroupsSpy = jest.spyOn(proxy, 'updateColGroups').mockImplementation(() => {});

    await proxy.createCol();
    expect(createColGroupSpy).toHaveBeenCalledWith(5);

    await proxy.updateColCellGroupsAsync();
    expect(updateColGroupsSpy).toHaveBeenCalledWith(5);
  });

  test('release() cancels pending progress timer and resolves progress promise immediately', async () => {
    const clearTimeoutSpy = jest.spyOn(global, 'clearTimeout');
    const table = createMockTable({ tableNoFrameWidth: 400, tableNoFrameHeight: 320, colCount: 20, rowCount: 50 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();
    proxy.currentCol = 14;
    proxy.colEnd = 14;
    proxy.colUpdatePos = 15;

    const progressDone = proxy.progress();
    expect(proxy.isProgressing).toBe(true);
    expect(proxy.progressTimer).not.toBeNull();

    proxy.release();
    await progressDone;

    expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
    expect(proxy.isRelease).toBe(true);
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
  });

  test('still performs a single delayed updateNextFrame() for non-zero tables with no pending chunks', async () => {
    const table = createMockTable({ tableNoFrameWidth: 400, tableNoFrameHeight: 320, colCount: 5, rowCount: 10 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();
    // Simulate all columns and rows already created in first screen
    proxy.currentCol = proxy.totalCol;
    proxy.colEnd = proxy.totalCol;
    proxy.colUpdatePos = proxy.colEnd + 1;
    proxy.currentRow = proxy.totalRow;
    proxy.rowEnd = proxy.totalRow;
    proxy.rowUpdatePos = proxy.rowEnd + 1;

    await proxy.progress();

    expect(table.scenegraph.updateNextFrame).toHaveBeenCalledTimes(1);
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
  });

  test('drains row updates added while an idle delayed progress timer is already pending', async () => {
    const table = createMockTable({ tableNoFrameWidth: 720, tableNoFrameHeight: 360, colCount: 1, rowCount: 39 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();
    // Simulate initial updateOption / collapse finishing synchronously with no pending chunks
    proxy.currentCol = proxy.totalCol;
    proxy.colEnd = proxy.totalCol;
    proxy.colUpdatePos = proxy.colEnd + 1;
    proxy.currentRow = proxy.totalRow;
    proxy.rowEnd = proxy.totalRow;
    proxy.rowUpdatePos = proxy.rowEnd + 1;

    const updatedRanges = [];
    jest.spyOn(proxy, 'updateCellGroups').mockImplementation(count => {
      const distRow = Math.min(proxy.bodyBottomRow, proxy.rowUpdatePos + count);
      updatedRanges.push([proxy.rowUpdatePos, distRow]);
      proxy.rowUpdatePos = distRow + 1;
    });

    // First progress() schedules the 16ms timer while no chunks are pending
    const firstPromise = proxy.progress();
    expect(proxy.isProgressing).toBe(true);

    // Before the timer fires, a synchronous tree toggle/updateRow marks rows 21..38 for async update
    proxy.rowUpdatePos = 21;
    const secondPromise = proxy.progress();

    await Promise.all([firstPromise, secondPromise]);

    expect(updatedRanges.length).toBeGreaterThanOrEqual(2);
    expect(updatedRanges[0][0]).toBe(21);
    expect(updatedRanges[updatedRanges.length - 1][1]).toBe(proxy.rowEnd);
    expect(proxy.rowUpdatePos).toBe(proxy.rowEnd + 1);
    expect(table.scenegraph.updateNextFrame.mock.calls.length).toBe(updatedRanges.length);
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
  });

  test('continues draining when new row work arrives during an active step microtask', async () => {
    const table = createMockTable({ tableNoFrameWidth: 720, tableNoFrameHeight: 360, colCount: 1, rowCount: 39 });
    const proxy = new SceneProxy(table);
    proxy.setParamsForColumn();
    proxy.setParamsForRow();
    proxy.currentCol = proxy.totalCol;
    proxy.colEnd = proxy.totalCol;
    proxy.colUpdatePos = proxy.colEnd + 1;
    proxy.currentRow = proxy.totalRow;
    proxy.rowEnd = proxy.totalRow;
    proxy.rowUpdatePos = 35;

    let injected = false;
    jest.spyOn(proxy, 'updateRowCellGroupsAsync').mockImplementation(async () => {
      const distRow = Math.min(proxy.bodyBottomRow, proxy.rowUpdatePos + proxy.taskRowCount);
      proxy.rowUpdatePos = distRow + 1;
      if (!injected) {
        injected = true;
        // Simulate external updateRow resetting rowUpdatePos to an earlier row while step is active
        proxy.rowUpdatePos = 21;
        proxy.progress();
      }
    });

    await proxy.progress();

    expect(injected).toBe(true);
    expect(proxy.rowUpdatePos).toBe(proxy.rowEnd + 1);
    expect(proxy.isProgressing).toBe(false);
    expect(proxy.progressTimer).toBeNull();
  });
});
