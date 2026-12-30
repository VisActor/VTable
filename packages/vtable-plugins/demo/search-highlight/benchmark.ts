import * as VTable from '@visactor/vtable';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { SearchComponent } from '@visactor/vtable-search';
import { createStageFromVRenderApp } from '../../../vtable/src/vrender-app';
import { dataUpdateChecks } from './data-update-checks';
import { treeMergeCacheChecks } from './tree-merge-cache-checks';
import { observeHighlight, observeTextLines } from './highlight-observation';
import { nativeTextChecks } from './native-text-checks';
import { replacementRangeChecks } from './replacement-range-checks';
import { searchLifecycleChecks } from './search-lifecycle-checks';

declare const __SEARCH_BASELINE__: boolean;
let table: VTable.ListTable;
let plugin: SearchHighlightPlugin;
let search: SearchComponent;
let controller: AbortController;
let dataReady = 0;
let mountMs = 0;

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

async function create(mode: 'dense' | 'large' | 'complex' | 'features', enabled = true) {
  controller?.abort();
  (search as any)?.release?.();
  table?.release();
  document.getElementById('vTable')!.innerHTML = '';
  const rowCount = mode === 'dense' || mode === 'complex' ? 10000 : mode === 'large' ? 100000 : 10;
  const colCount = mode === 'dense' || mode === 'complex' ? 100 : mode === 'large' ? 10000 : 8;
  const start = performance.now();
  const valueAt = (row: number, col: number) =>
    col === 0 ? row + 1 : mode === 'complex' ? `مرحبا AV产品AV ${col}_${row} بالعالم` : '产品_' + col + '_' + row;
  const records = Array.from({ length: rowCount }, (_, row) => {
    const record: any = { index: row };
    for (let col = 0; col < (mode === 'large' ? 5 : colCount); col++) {
      record['c' + col] = valueAt(row, col);
    }
    return record;
  });
  const columns: VTable.ColumnsDefine = Array.from({ length: colCount }, (_, col) => ({
    field: 'c' + col,
    title: '列 ' + col,
    width: 160,
    ...(mode === 'large' && col >= 5 ? { fieldFormat: (record: any) => valueAt(record.index, col) } : {})
  }));
  dataReady = performance.now() - start;
  const mountStart = performance.now();
  plugin = new SearchHighlightPlugin();
  table = new VTable.ListTable({
    container: document.getElementById('vTable')!,
    records,
    columns,
    plugins: enabled ? [plugin] : [],
    defaultRowHeight: 32,
    defaultHeaderRowHeight: 36,
    frozenColCount: 1,
    widthMode: 'standard',
    heightMode: 'standard',
    select: { disableSelect: true }
  });
  search = new SearchComponent({
    table,
    skipHeader: true,
    ...(__SEARCH_BASELINE__
      ? { highlightCellStyle: { bgColor: 'transparent' }, focusHighlightCellStyle: { bgColor: 'transparent' } }
      : { highlightMode: 'none' as const })
  });
  await frame();
  await frame();
  mountMs = performance.now() - mountStart;
  return { rowCount, colCount, dataReady, mountMs };
}

async function query(keyword: string, options: { maxResults?: number; columns?: number[] } = {}) {
  const started = performance.now();
  if (__SEARCH_BASELINE__) {
    const result = search.search(keyword);
    plugin.setHighlights(
      result.results.map(item => ({
        col: item.col!,
        row: item.row!,
        ranges: SearchHighlightPlugin.findIndexes(item.value, keyword)
      })),
      search.currentIndex
    );
    await frame();
    await frame();
    return { elapsed: performance.now() - started, status: 'complete', count: result.results.length };
  }
  plugin.setQuery(keyword, { caseSensitive: true });
  controller = new AbortController();
  const result = await search.searchAsync(keyword, { ...options, signal: controller.signal, timeSliceMs: 8 });
  await frame();
  await frame();
  return {
    elapsed: performance.now() - started,
    status: result.status,
    count: result.results.length,
    scannedCells: result.scannedCells,
    totalCells: result.totalCells
  };
}

function navigate() {
  const started = performance.now();
  const result = search.next();
  if (__SEARCH_BASELINE__) {
    plugin.setHighlights(
      result.results.map(item => ({
        col: item.col!,
        row: item.row!,
        ranges: SearchHighlightPlugin.findIndexes(item.value, search.queryStr)
      })),
      result.index
    );
  } else {
    const item = result.results[result.index];
    plugin.setFocusCell(item ? { col: item.col!, row: item.row! } : null);
  }
  return { elapsed: performance.now() - started, index: result.index };
}

/** 直接检查真实场景图；文字内容相同还不足够，业务图元和图标也必须保留。 */
async function featureChecks() {
  await create('features');
  const rows = Array.from({ length: 4 }, (_, index) => ({
    index,
    c0: index + 1,
    c1: '前缀 产品 后缀',
    c2: '前缀 产品 后缀',
    c3: '前缀 产品 后缀',
    c4: '前缀 产品 后缀',
    c5: '产品很长的文字需要折行并省略，产品很长的文字需要折行并省略',
    c6: '前缀 产品 后缀',
    c7: '第一行 产品\n第二行 产品很长的文字'
  }));
  table.setRecords(rows);
  table.updateColumns([
    { field: 'c0', title: '数字', width: 100 },
    { field: 'c1', title: '左对齐', width: 180, style: { padding: 4 } },
    {
      field: 'c2',
      title: '右对齐与逐行样式',
      width: 180,
      style: ({ row }) => ({
        textAlign: 'right',
        color: row === 1 ? 'red' : 'blue',
        fontWeight: 'bold',
        fontStyle: 'italic',
        padding: 8
      })
    },
    { field: 'c3', title: '居中', width: 180, style: { textAlign: 'center' } },
    {
      field: 'c4',
      title: '业务描边',
      width: 180,
      customRender: () => ({
        renderDefault: true,
        expectedWidth: 0,
        expectedHeight: 0,
        elements: [
          {
            type: 'rect',
            name: 'business-frame',
            x: 2,
            y: 2,
            width: 160,
            height: 28,
            stroke: 'green',
            fill: 'transparent'
          }
        ]
      })
    },
    { field: 'c5', title: '换行', width: 160, style: { autoWrapText: true, lineClamp: 2 } },
    {
      field: 'c6',
      title: '图标',
      width: 180,
      icon: {
        type: 'svg',
        name: 'business-icon',
        width: 12,
        height: 12,
        positionType: 'left' as any,
        svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="green"/></svg>'
      }
    },
    { field: 'c7', title: '显式多行', width: 160, style: { autoWrapText: false } }
  ]);
  table.setRowHeight(1, 80);
  await frame();
  const read = (col: number, row = 1) => {
    const group = table.scenegraph.getCell(col, row);
    const text: any = group.getChildByName('text');
    if (!text) {
      return { type: null as string | null };
    }
    const bounds = text.AABBBounds;
    const lines = observeTextLines(text);
    return {
      type: text.type,
      lines,
      x: bounds.x1,
      y: bounds.y1,
      fill: text.attribute.fill,
      overflow: table.getCellOverflowText(col, row),
      ...observeHighlight(text)
    };
  };
  const native = [1, 2, 3, 4, 5, 6, 7].map(col => read(col));
  plugin.setQuery('产品');
  await frame();
  const highlighted = [1, 2, 3, 4, 5, 6, 7].map(col => read(col));
  const names: string[] = [];
  const visit = (node: any) => {
    if (node.name) {
      names.push(node.name);
    }
    node.forEachChildren?.(visit);
  };
  visit(table.scenegraph.getCell(4, 1));
  visit(table.scenegraph.getCell(6, 1));
  plugin.setFocusCell({ col: 2, row: 1 });
  const focused = read(2);
  table.setRecords(rows.map(row => ({ ...row })));
  await frame();
  const afterRecords = read(2);
  table.setColWidth(1, 80);
  table.scenegraph.updateCellContent(1, 1);
  await frame();
  const resized = read(1);
  plugin.clearHighlights();
  await frame();
  const resizedNative = read(1);
  plugin.setQuery('2');
  await frame();
  const numeric = read(0, 2);
  plugin.clearHighlights();
  let calls = 0;
  let custom = false;
  table.updateColumns([
    {
      field: 'c1',
      title: '业务回调',
      width: 180,
      customRender: () => {
        calls++;
        // 模拟 JavaScript 调用方不返回图元、但明确关闭默认内容的边界。
        return custom ? ({ renderDefault: false } as VTable.TYPES.ICustomRenderObj) : null;
      }
    }
  ]);
  calls = 0;
  table.scenegraph.updateCellContent(0, 1);
  const defaultCallbackCalls = calls;
  calls = 0;
  custom = true;
  table.scenegraph.updateCellContent(0, 1);
  const customCallbackCalls = calls;
  const customText = table.scenegraph.getCell(0, 1).getChildByName('text');
  return {
    native,
    highlighted,
    names,
    focused,
    afterRecords,
    resized,
    resizedNative,
    numeric,
    defaultCallbackCalls,
    customCallbackCalls,
    hiddenDefaultText: !customText
  };
}

/** 使用真实数据入口与外部 stage 验证增量失效和生命周期。 */
async function dataStageLifecycleChecks() {
  await create('features');
  table.setRecords([{ c1: 'needle' }, { c1: 'other' }]);
  await search.searchAsync('needle', { columns: [1] });
  const beforeAdd = table.cellTextHighlightRevision;
  table.addRecord({ c1: 'not a match' }, 0, false);
  const incremental = {
    revisionChanged: table.cellTextHighlightRevision > beforeAdd,
    remainingResults: search.next().results.length,
    firstValue: table.getCellValue(1, 1)
  };
  const pending = search.searchAsync('needle', { columns: [1] });
  table.updateRecords([{ c1: 'updated' }], [1], false);
  const updateStatus = (await pending).status;

  const treeHost = document.createElement('div');
  treeHost.style.cssText = 'width:800px;height:400px';
  document.body.appendChild(treeHost);
  const tree = new VTable.ListTable({
    container: treeHost,
    columns: [
      { field: 'name', title: '名称', tree: true, width: 160 },
      { field: 'other', title: '其他', width: 160 }
    ],
    records: [{ name: 'Alpha', other: 'Needle' }]
  });
  const treeSearch = new SearchComponent({ table: tree, highlightMode: 'none' });
  let scopedHits: number;
  try {
    scopedHits = (await treeSearch.searchAsync('Needle', { columns: [0] })).results.length;
  } finally {
    treeSearch.release();
    tree.release();
    treeHost.remove();
  }

  const stages = [];
  for (const borrowed of [true, false]) {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 400;
    document.body.appendChild(canvas);
    let userRenderCalls = 0;
    const userBeforeRender = () => {
      userRenderCalls++;
    };
    const external = borrowed
      ? createStageFromVRenderApp(
          { canvas, width: 800, height: 400, beforeRender: userBeforeRender },
          { mode: 'browser', scope: 'search-data-stage-lifecycle' }
        )
      : undefined;
    const highlight = new SearchHighlightPlugin();
    const instance = new VTable.ListTable({
      canvas,
      viewBox: { x1: 0, y1: 0, x2: 800, y2: 400 },
      ...(external ? { stage: external.stage } : { renderOption: { beforeRender: userBeforeRender } }),
      columns: Array.from({ length: 100 }, (_, col) => ({ field: 'c' + col, title: '列 ' + col, width: 100 })),
      records: Array.from({ length: 30 }, () =>
        Object.fromEntries(Array.from({ length: 100 }, (_, col) => ['c' + col, 'needle']))
      ),
      plugins: [highlight],
      defaultRowHeight: 32
    });
    try {
      highlight.setQuery('needle');
      instance.render();
      await frame();
      await frame();
      const beforeScrollCalls = userRenderCalls;
      instance.scrollLeft = 2000;
      instance.render();
      await frame();
      await frame();
      const rows = instance.getBodyVisibleRowRange()!;
      const cols = instance.getBodyVisibleColRange()!;
      let misses = 0;
      let hits = 0;
      for (let row = rows.rowStart; row <= rows.rowEnd; row++) {
        for (let col = cols.colStart; col <= cols.colEnd; col++) {
          hits++;
          if (!observeHighlight(instance.scenegraph.getCell(col, row).getChildByName('text')).highlighted) {
            misses++;
          }
        }
      }
      const afterScrollCalls = userRenderCalls;
      instance.release();
      let callbacksAfterRelease = 0;
      if (external) {
        const previous = userRenderCalls;
        external.stage.render();
        callbacksAfterRelease = userRenderCalls - previous;
      }
      stages.push({ borrowed, hits, misses, beforeScrollCalls, afterScrollCalls, callbacksAfterRelease });
    } finally {
      if (!instance.isReleased) {
        instance.release();
      }
      external?.stage.release();
      external?.releaseAppRef();
      canvas.remove();
    }
  }
  return { incremental, updateStatus, scopedHits, stages };
}

export const harness = {
  create,
  query,
  navigate,
  featureChecks,
  dataStageLifecycleChecks,
  dataUpdateChecks,
  treeMergeCacheChecks,
  nativeTextChecks,
  replacementRangeChecks,
  searchLifecycleChecks,
  cancel: () => controller?.abort(),
  clear: () => {
    search.clear();
    plugin.clearHighlights();
  },
  get table() {
    return table;
  },
  get plugin() {
    return plugin;
  },
  get search() {
    return search;
  },
  release: () => {
    controller?.abort();
    (search as any)?.release?.();
    table.release();
  }
};
