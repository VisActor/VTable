import { Scenegraph } from '../../src/scenegraph/scenegraph';
import { createStageFromVRenderApp } from '../../src/vrender-app';
// 使用依赖的真实钩子实现，验证同名 tap 按函数引用隔离释放。
import { SyncHook } from '../../node_modules/@visactor/vrender-core/cjs/tapable/SyncHook';

jest.mock('../../src/vrender-app', () => ({ createStageFromVRenderApp: jest.fn() }));

function makeStage(beforeRender = jest.fn()) {
  const hook = new SyncHook<[unknown]>(['stage']);
  hook.tap('constructor', beforeRender);
  return {
    hooks: { beforeRender: hook },
    defaultLayer: { setTheme: jest.fn(), add: jest.fn() },
    release: jest.fn(),
    render() {
      hook.call(this);
    }
  };
}

function makeTable(options: Record<string, unknown> = {}) {
  return {
    id: '相同毫秒生成的表格标识',
    options: { mode: 'browser', ...options },
    canvas: { width: 800, height: 400 },
    theme: { textPopTipStyle: {} },
    internalProps: { pixelRatio: 1 },
    animationManager: { ticker: { start: jest.fn() } }
  } as any;
}

function makeScene(options: Record<string, unknown> = {}) {
  return new Scenegraph(makeTable(options));
}

function renderHookCount(stage: ReturnType<typeof makeStage>) {
  return stage.hooks.beforeRender.taps.filter(tap => tap.name === 'vtable-text-highlight').length;
}

describe('原生文本高亮的 stage 绘制钩子', () => {
  beforeEach(() => {
    (createStageFromVRenderApp as jest.Mock).mockImplementation((params, options) => ({
      stage: options.stage ?? makeStage(params.beforeRender),
      stageOwned: !options.stage,
      releaseAppRef: jest.fn()
    }));
    jest.spyOn(Scenegraph.prototype, 'initSceneGraph').mockImplementation(function (this: Scenegraph) {
      this.tableGroup = { parent: { removeChild: jest.fn() }, release: jest.fn() } as any;
    });
    jest.spyOn(Scenegraph.prototype, 'createComponent').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('自有 stage 保留用户回调且重复安装只注册一次', () => {
    const beforeRender = jest.fn();
    const scene = makeScene({ beforeRender });
    const update = jest.spyOn(scene as any, 'updateVisibleTextHighlights').mockImplementation(() => undefined);
    (scene as any).attachTextHighlightRenderHook();
    (scene as any).attachTextHighlightRenderHook();
    const stage = scene.stage as unknown as ReturnType<typeof makeStage>;

    stage.render();

    expect(beforeRender).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(renderHookCount(stage)).toBe(1);
    scene.releaseStage();
    expect(renderHookCount(stage)).toBe(0);
    expect(stage.release).toHaveBeenCalledTimes(1);
  });

  it('renderOption.beforeRender 不再覆盖高亮补刷', () => {
    const beforeRender = jest.fn();
    const scene = makeScene({ renderOption: { beforeRender } });
    const update = jest.spyOn(scene as any, 'updateVisibleTextHighlights').mockImplementation(() => undefined);
    const stage = scene.stage as unknown as ReturnType<typeof makeStage>;

    stage.render();

    expect(beforeRender).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
    expect(beforeRender.mock.invocationCallOrder[0]).toBeLessThan(update.mock.invocationCallOrder[0]);
    scene.releaseStage();
  });

  it('同一个借用 stage 的两张表独立补刷，重复释放不移除其他表或原钩子', () => {
    const originalBeforeRender = jest.fn();
    const stage = makeStage(originalBeforeRender);
    const first = makeScene({ stage });
    const second = makeScene({ stage });
    const firstUpdate = jest.spyOn(first as any, 'updateVisibleTextHighlights').mockImplementation(() => undefined);
    const secondUpdate = jest.spyOn(second as any, 'updateVisibleTextHighlights').mockImplementation(() => undefined);

    stage.render();
    expect(firstUpdate).toHaveBeenCalledTimes(1);
    expect(secondUpdate).toHaveBeenCalledTimes(1);
    expect(renderHookCount(stage)).toBe(2);

    first.releaseStage();
    first.releaseStage();
    stage.render();

    expect(firstUpdate).toHaveBeenCalledTimes(1);
    expect(secondUpdate).toHaveBeenCalledTimes(2);
    expect(originalBeforeRender).toHaveBeenCalledTimes(2);
    expect(renderHookCount(stage)).toBe(1);
    expect(stage.release).not.toHaveBeenCalled();

    second.releaseStage();
    stage.render();
    expect(secondUpdate).toHaveBeenCalledTimes(2);
    expect(originalBeforeRender).toHaveBeenCalledTimes(3);
    expect(renderHookCount(stage)).toBe(0);
  });

  it.each([false, true])('滚动后补齐新可见的过期节点（借用 stage：%s）', borrowed => {
    const userBeforeRender = jest.fn();
    const sharedStage = makeStage(userBeforeRender);
    const scene = makeScene(borrowed ? { stage: sharedStage } : { renderOption: { beforeRender: userBeforeRender } });
    const stage = scene.stage as unknown as ReturnType<typeof makeStage>;
    const table = scene.table as any;
    let startCol = 0;
    const cells = new Map<number, { role: string; textType: string; _vtableTextHighlightRevision: number }>();
    for (const col of [0, 1, 20, 21]) {
      cells.set(col, { role: 'cell', textType: 'text', _vtableTextHighlightRevision: -1 });
    }
    Object.assign(table, {
      hasCellTextHighlight: true,
      isReleased: false,
      cellTextHighlightRenderRevision: 2,
      cellTextHighlightGeometryRevision: 0,
      frozenRowCount: 0,
      bottomFrozenRowCount: 0,
      frozenColCount: 0,
      rightFrozenColCount: 0,
      rowCount: 2,
      colCount: 100,
      getBodyVisibleRowRange: () => ({ rowStart: 1, rowEnd: 1 }),
      getBodyVisibleColRange: () => ({ colStart: startCol, colEnd: startCol + 1 })
    });
    scene.clear = false;
    scene.proxy = {} as any;
    jest.spyOn(scene, 'getCell').mockImplementation(col => cells.get(col) as any);
    const update = jest.spyOn(scene, 'updateCellContent').mockImplementation(col => {
      const cell = cells.get(col)!;
      cell.textType = 'richtext';
      cell._vtableTextHighlightRevision = table.cellTextHighlightRenderRevision;
      return cell as any;
    });

    stage.render();
    expect(cells.get(0)!.textType).toBe('richtext');
    expect(cells.get(20)!.textType).toBe('text');
    stage.render();
    expect(update).toHaveBeenCalledTimes(2);

    startCol = 20;
    stage.render();

    expect(cells.get(20)!.textType).toBe('richtext');
    expect(cells.get(21)!.textType).toBe('richtext');
    expect(update).toHaveBeenCalledTimes(4);
    expect(userBeforeRender).toHaveBeenCalledTimes(3);
    scene.releaseStage();
    expect(renderHookCount(stage)).toBe(0);
  });
});
