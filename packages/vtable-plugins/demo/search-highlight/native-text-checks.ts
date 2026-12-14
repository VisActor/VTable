import { ListTable } from '@visactor/vtable';
import { SearchComponent } from '@visactor/vtable-search';
import { SearchHighlightPlugin } from '../../src/search-highlight';
import { observeSearchStyledCellCount, observeHighlight, observeTextLines } from './highlight-observation';

const frames = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function fixture(options: any) {
  const host = document.createElement('div');
  host.style.cssText = 'width:720px;height:200px';
  document.body.appendChild(host);
  const table = new ListTable({
    container: host,
    columns: [{ field: 'name', width: 700 }],
    defaultHeaderRowHeight: 36,
    defaultRowHeight: 110,
    ...options
  });
  return {
    table,
    host,
    mark: () => table.scenegraph.getCell(0, 1).getChildByName('text', true) as any,
    release() {
      table.release();
      host.remove();
    }
  };
}

/** 检查实际画出的深色文字，而不是仅比较图元包围盒。 */
function blackPixels(f: ReturnType<typeof fixture>, includeForeground = false) {
  const canvas = f.host.querySelector('canvas')!;
  const ratio = canvas.width / canvas.getBoundingClientRect().width;
  const rect = f.table.getCellRect(0, 1);
  const width = Math.floor(rect.width * ratio);
  const height = Math.floor(rect.height * ratio);
  const pixels = canvas
    .getContext('2d')!
    .getImageData(Math.floor(rect.left * ratio), Math.floor(rect.top * ratio), width, height).data;
  const mask = new Uint8Array(width * height);
  let count = 0;
  const box = { x1: width, y1: height, x2: -1, y2: -1 };
  const icon = { count: 0, box: { x1: width, y1: height, x2: -1, y2: -1 } };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const pixel = index * 4;
      if (
        (includeForeground || pixels[pixel] < 80) &&
        pixels[pixel + 1] < 80 &&
        pixels[pixel + 2] < 80 &&
        pixels[pixel + 3] > 200
      ) {
        mask[index] = 1;
        count++;
        box.x1 = Math.min(box.x1, x);
        box.y1 = Math.min(box.y1, y);
        box.x2 = Math.max(box.x2, x);
        box.y2 = Math.max(box.y2, y);
      }
      if (pixels[pixel] === 0 && pixels[pixel + 1] === 0 && pixels[pixel + 2] === 255 && pixels[pixel + 3] > 200) {
        icon.count++;
        icon.box.x1 = Math.min(icon.box.x1, x);
        icon.box.y1 = Math.min(icon.box.y1, y);
        icon.box.x2 = Math.max(icon.box.x2, x);
        icon.box.y2 = Math.max(icon.box.y2, y);
      }
    }
  }
  return { mask, count, box, icon };
}

/** 按真实绘制坐标采样，避免仅有两个矩形的元数据、画面却仍连成背景。 */
function sampleDecoration(f: ReturnType<typeof fixture>) {
  const mark = f.mark();
  const state = mark._vtableTextHighlightState;
  const canvas = f.host.querySelector('canvas')!;
  const ratio = canvas.width / canvas.getBoundingClientRect().width;
  const cell = f.table.getCellRect(0, 1);
  const read = (rect: { x: number; y: number; width: number; height: number }) => {
    const x = Math.max(0, Math.ceil((cell.left + mark.attribute.x + rect.x) * ratio));
    const y = Math.max(0, Math.ceil((cell.top + mark.attribute.y + rect.y) * ratio));
    const width = Math.min(canvas.width - x, Math.floor(rect.width * ratio));
    const height = Math.min(canvas.height - y, Math.floor(rect.height * ratio));
    let yellow = 0;
    let orange = 0;
    let red = 0;
    let black = 0;
    if (width > 0 && height > 0) {
      const pixels = canvas.getContext('2d')!.getImageData(x, y, width, height).data;
      for (let index = 0; index < pixels.length; index += 4) {
        if (pixels[index] === 255 && pixels[index + 1] === 214 && pixels[index + 2] === 102) {
          yellow++;
        }
        if (pixels[index] === 255 && pixels[index + 1] === 154 && pixels[index + 2] === 60) {
          orange++;
        }
        if (pixels[index] === 192 && pixels[index + 1] === 0 && pixels[index + 2] === 0) {
          red++;
        }
        if (pixels[index] < 80 && pixels[index + 1] < 80 && pixels[index + 2] < 80) {
          black++;
        }
      }
    }
    return { yellow, orange, red, black, width, height };
  };
  const rects = [...state.foregroundRects].sort((a, b) => a.y - b.y || a.x - b.x);
  const gaps = [];
  for (let index = 1; index < rects.length; index++) {
    const first = rects[index - 1];
    const second = rects[index];
    const left = first.x + first.width + 1;
    const right = second.x - 1;
    if (Math.abs(first.y - second.y) <= 1 && right > left) {
      gaps.push(
        read({
          x: left,
          // 排除相邻行共用的边缘像素，只检查本行间隔内部。
          y: Math.max(first.y, second.y) + 1,
          width: right - left,
          height: Math.max(0, Math.min(first.height, second.height) - 2)
        })
      );
    }
  }
  return { gaps, hits: rects.map(read) };
}

function comparePixels(before: ReturnType<typeof blackPixels>, after: ReturnType<typeof blackPixels>) {
  let removed = 0;
  let added = 0;
  before.mask.forEach((value, index) => {
    if (value && !after.mask[index]) {
      removed++;
    }
    if (!value && after.mask[index]) {
      added++;
    }
  });
  return {
    before: { count: before.count, box: before.box, icon: before.icon },
    after: { count: after.count, box: after.box, icon: after.icon },
    removedRatio: removed / Math.max(1, before.count),
    addedRatio: added / Math.max(1, before.count)
  };
}

export async function nativeTextChecks() {
  let sameValueReorder;
  {
    const f = fixture({
      columns: [{ field: 'name', width: 160, sort: true }],
      records: [{ name: 'needle' }, { name: 'aaa' }],
      sortState: { field: 'name', order: 'asc' }
    });
    const search = new SearchComponent({ table: f.table, highlightMode: 'none', skipHeader: true });
    try {
      f.table.changeCellValueByRecord(0, 'name', '000', { triggerEvent: false, autoRefresh: false });
      const initial = await search.searchAsync('aaa');
      const revision = { data: f.table.cellTextHighlightRevision, view: f.table.cellTextHighlightViewRevision };
      f.table.changeCellValueByRecord(0, 'name', '000');
      sameValueReorder = {
        initialRow: initial.results[0]?.row,
        actualRowOne: f.table.getCellValue(0, 1),
        dataUnchanged: revision.data === f.table.cellTextHighlightRevision,
        viewChanged: revision.view !== f.table.cellTextHighlightViewRevision,
        remaining: search.next().results.length
      };
    } finally {
      search.release();
      f.release();
    }
  }

  let syncValidation;
  {
    let duringRevision = -1;
    const f = fixture({
      records: [{ name: 'first' }, { name: 'needle' }],
      columns: [
        {
          field: 'name',
          width: 160,
          editor: {
            validateValue(_value: any, _old: any, cell: any) {
              if (cell.row === 2) {
                search.search('needle');
                duringRevision = f.table.cellTextHighlightRevision;
              }
              return true;
            }
          }
        }
      ]
    });
    const search = new SearchComponent({ table: f.table, highlightMode: 'none', skipHeader: true });
    try {
      await f.table.changeCellValues(0, 1, [['changed-first'], ['gone']], true, false, true);
      syncValidation = {
        revisionChanged: duringRevision !== f.table.cellTextHighlightRevision,
        actual: f.table.getCellValue(0, 2),
        remaining: search.next().results.length
      };
    } finally {
      search.release();
      f.release();
    }
  }

  let commitReentry;
  {
    let armed = false;
    const callbacks: string[] = [];
    const f = fixture({
      records: [{ name: 'old' }, { name: 'new' }],
      columns: [
        {
          field: 'name',
          width: 160,
          customRender: (): null => {
            if (armed) {
              armed = false;
              search.search('new');
            }
            return null;
          }
        }
      ]
    });
    const search = new SearchComponent({
      table: f.table,
      skipHeader: true,
      callback: result => callbacks.push(result.queryStr)
    });
    try {
      await frames();
      armed = true;
      const result = await search.searchAsync('old');
      commitReentry = { status: result.status, callbacks, currentQuery: search.queryStr };
    } finally {
      search.release();
      f.release();
    }
  }

  let commitDataEvent;
  {
    let armed = false;
    const callbacks: string[] = [];
    const f = fixture({
      records: [{ name: 'old' }, { name: 'other' }],
      columns: [
        {
          field: 'name',
          width: 160,
          customRender: (): null => {
            if (armed) {
              armed = false;
              f.table.changeCellValue(0, 2, 'changed');
            }
            return null;
          }
        }
      ]
    });
    const search = new SearchComponent({
      table: f.table,
      skipHeader: true,
      callback: result => callbacks.push(result.queryStr)
    });
    try {
      await frames();
      const initialBackground = f.table.getCellStyle(0, 1).bgColor;
      armed = true;
      const result = await search.searchAsync('old');
      commitDataEvent = {
        status: result.status,
        callbacks,
        currentQuery: search.queryStr,
        results: search.queryResult.length,
        actual: f.table.getCellValue(0, 2),
        backgroundRestored: f.table.getCellStyle(0, 1).bgColor === initialBackground,
        searchStyledCellCount: observeSearchStyledCellCount(f.table)
      };
    } finally {
      search.release();
      f.release();
    }
  }

  const textPixels = [];
  for (const sample of [
    { value: 'Hello', query: 'Hello', size: 14, font: 'Arial' },
    { value: '中文关键字', query: '中文关键字', size: 50, font: 'Arial' },
    { value: 'AVAVAVAV', query: 'A', size: 50, font: 'Times New Roman' },
    { value: 'office office', query: 'f', size: 50, font: 'Times New Roman' },
    { value: 'مرحبا بالعالم', query: 'ح', size: 50, font: 'Arial' },
    { value: 'abc مرحبا 123 بالعالم xyz', query: 'ح', size: 32, font: 'Arial' }
  ]) {
    const plugin = new SearchHighlightPlugin();
    const f = fixture({
      records: [{ name: sample.value }],
      plugins: [plugin],
      columns: [
        {
          field: 'name',
          width: 700,
          style: {
            fontSize: sample.size,
            fontFamily: sample.font,
            textAlign: 'right',
            padding: 16
          }
        }
      ]
    });
    try {
      await frames();
      const before = blackPixels(f);
      plugin.setQuery(sample.query);
      await frames();
      const after = blackPixels(f);
      textPixels.push({
        ...sample,
        type: f.mark().type,
        ...observeHighlight(f.mark()),
        ...comparePixels(before, after)
      });
    } finally {
      f.release();
    }
  }

  const externalRanges = [];
  const rangeSamples: { name: string; value: string; options: any; expected: string; query?: string }[] = [
    { name: 'CRLF', value: 'first\r\nneedle suffix', options: { enableLineBreak: true }, expected: 'needle' },
    {
      name: '焦点高度裁剪',
      value: 'first\r\nneedle suffix',
      options: {
        enableLineBreak: true,
        defaultRowHeight: 80,
        columns: [{ field: 'name', width: 400, style: { fontSize: 30, padding: 16 } }]
      },
      expected: ''
    },
    {
      name: '前导空行',
      value: '\nneedle suffix',
      options: { customConfig: { multilinesForXTable: true } },
      expected: 'needle'
    },
    { name: '截断', value: 'a'.repeat(20) + 'needle', options: { maxCharactersNumber: 20 }, expected: '' }
  ];
  rangeSamples.push({
    name: '字面量省略号前缀',
    value: 'a...bbbbbbbbbbbbbbbbbbbb',
    query: '...',
    options: { columns: [{ field: 'name', width: 25, style: { fontSize: 16, padding: 0 } }] },
    expected: ''
  });
  for (const sample of rangeSamples) {
    const plugin = new SearchHighlightPlugin();
    const f = fixture({ records: [{ name: sample.value }], plugins: [plugin], ...sample.options });
    try {
      plugin.setHighlights([
        {
          col: 0,
          row: 1,
          ranges: SearchHighlightPlugin.findIndexes(f.table.getCellValue(0, 1), sample.query ?? 'needle')
        }
      ]);
      await frames();
      const lines = observeTextLines(f.mark());
      const initial = observeHighlight(f.mark());
      plugin.setFocusCell({ col: 0, row: 1 });
      await frames();
      const focusedLines = observeTextLines(f.mark());
      plugin.setFocusCell(null);
      await frames();
      externalRanges.push({
        name: sample.name,
        expected: sample.expected,
        lines,
        focusedLines,
        unfocusedLines: observeTextLines(f.mark()),
        ...initial,
        finalMatches: observeHighlight(f.mark()).matches
      });
    } finally {
      f.release();
    }
  }

  const gapCases = [];
  for (const inline of [false, true]) {
    for (const variant of [
      { mode: 'query', color: false },
      { mode: 'query', color: true },
      { mode: 'external', color: true },
      { mode: 'focus', color: true },
      { mode: 'wrap', color: true },
      { mode: 'rtl', color: true }
    ]) {
      const wrap = variant.mode === 'wrap';
      const rtl = variant.mode === 'rtl';
      const value = wrap
        ? 'needle gap needle needle gap needle'
        : rtl
        ? 'مرحبا فاصل مرحبا'
        : 'prefix needle gap needle suffix';
      const query = rtl ? 'مرحبا' : 'needle';
      const plugin = new SearchHighlightPlugin({
        highlightStyle: { fill: '#ffd666', ...(variant.color ? { textColor: '#c00000' } : {}) },
        focusHighlightStyle: { fill: '#ff9a3c', ...(variant.color ? { textColor: '#c00000' } : {}) }
      });
      const f = fixture({
        records: [{ name: value }],
        plugins: [plugin],
        defaultRowHeight: wrap ? 130 : 110,
        columns: [
          {
            field: 'name',
            width: wrap ? 250 : 700,
            style: {
              fontSize: wrap ? 20 : 30,
              fontFamily: 'Arial',
              padding: wrap ? 8 : 16,
              autoWrapText: wrap,
              textAlign: wrap ? 'center' : rtl ? 'right' : 'left'
            },
            ...(inline
              ? {
                  icon: {
                    type: 'svg',
                    name: 'gap回归图标',
                    width: 12,
                    height: 12,
                    positionType: 'inlineFront',
                    svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="blue"/></svg>'
                  }
                }
              : {})
          }
        ]
      });
      try {
        await frames();
        if (inline) {
          // 首个 SVG 图标需要异步解码；必须等真实图标出现后再采集原生像素基线。
          for (let attempt = 0; attempt < 30 && blackPixels(f).icon.count === 0; attempt++) {
            await frames();
          }
        }
        const before = blackPixels(f);
        const nativeLines = observeTextLines(f.mark());
        if (variant.mode === 'external') {
          plugin.setHighlights([{ col: 0, row: 1, ranges: SearchHighlightPlugin.findIndexes(value, query) }]);
        } else {
          plugin.setQuery(query);
        }
        if (variant.mode === 'focus') {
          plugin.setFocusCell({ col: 0, row: 1 });
        }
        await frames();
        const mark = f.mark();
        const state = mark._vtableTextHighlightState;
        gapCases.push({
          inline,
          ...variant,
          query,
          expectedMatches: SearchHighlightPlugin.findIndexes(value, query).map(() => query),
          ...observeHighlight(mark),
          foregroundCount: state.foregroundRects.length,
          nativeLines,
          lines: observeTextLines(mark),
          ...sampleDecoration(f),
          ...comparePixels(before, blackPixels(f, variant.color))
        });
      } finally {
        f.release();
      }
    }
  }
  return {
    sameValueReorder,
    syncValidation,
    commitReentry,
    commitDataEvent,
    textPixels,
    externalRanges,
    gap: { cases: gapCases }
  };
}
