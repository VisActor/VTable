import { ListTable } from '../../src';
import { createDiv } from '../dom';
import { breakString, breakStringWithSourceMap } from '../../src/scenegraph/utils/break-string';
import {
  createHighlightText,
  decorateInlineHighlight,
  getTextHighlightState
} from '../../src/scenegraph/utils/text-highlight';
import { Group } from '../../src/scenegraph/graphic/group';
import { IconPosition } from '../../src/ts-types';
import { RichText } from '../../src/vrender';

(global as any).__VERSION__ = 'none';

describe('原生整行文字高亮', () => {
  let table: ListTable;
  let container: HTMLElement;
  beforeEach(() => {
    container = createDiv();
    container.style.cssText = 'width:800px;height:300px;position:relative';
    table = new ListTable({ container, columns: [{ field: 'value', width: 700 }], records: [{ value: '' }] });
  });
  afterEach(() => {
    table.release();
    container.remove();
  });

  function mark(rawText: unknown, ranges: [number, number][], options: any = {}) {
    Object.assign(table.options, options);
    if (options.enableLineBreak !== undefined) {
      table.internalProps.enableLineBreak = options.enableLineBreak;
    }
    table.registerCellTextHighlight('原文映射回归', () => ({ ranges, background: '#ffd666', color: '#e00000' }));
    const cell = new Group({});
    cell.col = 0;
    cell.row = 1;
    const split = breakString(rawText, table);
    return createHighlightText(
      cell,
      table,
      {
        text: split.text.length === 1 ? split.text[0] : split.text,
        fontFamily: 'Arial',
        fontSize: 30,
        lineHeight: 30,
        textAlign: 'left',
        textBaseline: 'top',
        autoWrapText: false,
        whiteSpace: split.text.length === 1 ? 'no-wrap' : 'normal',
        maxLineWidth: 600,
        heightLimit: -1,
        ellipsis: '...',
        keepCenterInLine: true
      },
      rawText
    );
  }

  test.each([
    ['CRLF', 'first\r\nneedle suffix', { enableLineBreak: true }],
    ['CR', 'first\rneedle suffix', { enableLineBreak: true }],
    ['前导空行', '\n\nneedle suffix', { customConfig: { multilinesForXTable: true } }]
  ])('%s 原文 UTF-16 范围映射后只命中 needle', (_name, raw, options) => {
    const start = raw.indexOf('needle');
    const text = mark(raw, [[start, start + 6]], options);
    expect(text.type).toBe('text');
    expect(getTextHighlightState(text)!.visibleRanges.map(range => range.text)).toEqual(['needle']);
    expect(getTextHighlightState(text)!.foregroundRects.length).toBeGreaterThan(0);
  });

  test('原文在 maxCharactersNumber 后的命中不着色插入省略号', () => {
    const text = mark('a'.repeat(20) + 'needle', [[20, 26]], { maxCharactersNumber: 20 });
    expect(getTextHighlightState(text)!.visibleRanges).toEqual([]);
    expect(getTextHighlightState(text)!.rects).toEqual([]);
    const mapping = breakStringWithSourceMap('a'.repeat(20) + 'needle', table);
    expect(mapping.displayText).toBe('a'.repeat(20) + '…');
    expect(mapping.starts[20]).toBe(-1);
  });

  test.each([
    { value: 12345678, range: [6, 8], visible: '78', display: '12345678' },
    { value: false, range: [3, 5], visible: 'se', display: 'false' },
    { value: '12345678', range: [6, 8], visible: '', display: '123…' }
  ])('原生值 $value 的映射沿用实际截断语义', ({ value, range, visible, display }) => {
    const text = mark(value, [range as [number, number]], { maxCharactersNumber: 3 });
    const mapping = breakStringWithSourceMap(value, table);
    expect(mapping.displayText).toBe(display);
    expect(text.multilineLayout.lines.map(line => line.str).join('')).toBe(display);
    expect(
      getTextHighlightState(text)!
        .visibleRanges.map(item => item.text)
        .join('')
    ).toBe(visible);
    (text as any)._vtableTextHighlightUpdate({ maxLineWidth: 500 });
    expect(
      getTextHighlightState(text)!
        .visibleRanges.map(item => item.text)
        .join('')
    ).toBe(visible);
  });

  test('宽度裁剪后的命中不把原生省略号当作原文命中', () => {
    const text = mark('prefix needle suffix', [[7, 13]]);
    (text as any)._vtableTextHighlightUpdate({ maxLineWidth: 20 });
    expect(getTextHighlightState(text)!.visibleRanges).toEqual([]);
    expect(text.type).toBe('text');
  });

  test.each(['no-wrap', 'normal'])('%s 人工省略号与原文前缀同串时不能误高亮', whiteSpace => {
    const text = mark('a...bbbbbbbbbbbbbbbbbbbb', [[1, 4]]);
    (text as any)._vtableTextHighlightUpdate({
      fontSize: 16,
      lineHeight: 16,
      maxLineWidth: 25,
      heightLimit: 16,
      lineClamp: 1,
      whiteSpace,
      autoWrapText: whiteSpace === 'normal'
    });
    expect(text.multilineLayout.lines.map(line => line.str)).toEqual(['a...']);
    expect(getTextHighlightState(text)!.visibleRanges).toEqual([]);
    expect(getTextHighlightState(text)!.rects).toEqual([]);
    (text as any)._vtableTextHighlightUpdate({ maxLineWidth: 45 });
    expect(getTextHighlightState(text)!.visibleRanges.map(range => range.text)).toEqual(['...']);
  });

  test('自动换行非末行的字面省略号保留，不能因后续裁剪而误删', () => {
    const text = mark('a...bbbbbbbbbbbbbbbbbbbb', [[1, 4]]);
    (text as any)._vtableTextHighlightUpdate({
      fontSize: 16,
      lineHeight: 16,
      maxLineWidth: 25,
      heightLimit: 64,
      lineClamp: 4,
      whiteSpace: 'normal',
      autoWrapText: true,
      wordBreak: 'break-all'
    });
    expect(text.multilineLayout.lines[0].str).toBe('a...');
    expect(getTextHighlightState(text)!.visibleRanges.map(range => ({ line: range.line, text: range.text }))).toEqual([
      { line: 0, text: '...' }
    ]);
  });

  test('显式多行逐行区分字面省略号与末行人工省略号', () => {
    const text = mark(
      'a...\na...bbbbbbbbbbbbbbbbbbbb',
      [
        [1, 4],
        [6, 9]
      ],
      { enableLineBreak: true }
    );
    (text as any)._vtableTextHighlightUpdate({
      fontSize: 16,
      lineHeight: 16,
      maxLineWidth: 25,
      heightLimit: 32,
      lineClamp: 2,
      whiteSpace: 'normal'
    });
    expect(text.multilineLayout.lines.map(line => line.str)).toEqual(['a...', 'a...']);
    expect(getTextHighlightState(text)!.visibleRanges.map(range => ({ line: range.line, text: range.text }))).toEqual([
      { line: 0, text: '...' }
    ]);
  });

  test('显式多行最后一行完整容纳字面省略号时仍正常高亮', () => {
    const text = mark('hello\na...', [[7, 10]], { enableLineBreak: true });
    (text as any)._vtableTextHighlightUpdate({
      fontSize: 16,
      lineHeight: 16,
      maxLineWidth: 80,
      heightLimit: 32,
      lineClamp: 2,
      whiteSpace: 'normal'
    });
    expect(getTextHighlightState(text)!.visibleRanges.map(range => ({ line: range.line, text: range.text }))).toEqual([
      { line: 1, text: '...' }
    ]);
  });

  test('两个命中的背景与前景均为独立选区，gap 不在任何背景矩形内', () => {
    const text = mark('needle gap needle', [
      [0, 6],
      [11, 17]
    ]);
    const state = getTextHighlightState(text)!;
    expect(state.visibleRanges.map(range => range.text)).toEqual(['needle', 'needle']);
    expect(state.rects).toHaveLength(2);
    expect(state.foregroundRects).toHaveLength(2);
    expect(state.rects).toEqual(state.foregroundRects);
    const gap = (state.rects[0].x + state.rects[0].width + state.rects[1].x) / 2;
    expect(state.rects.every(rect => gap < rect.x || gap >= rect.x + rect.width)).toBe(true);
  });

  test('RTL 与英文 kerning 保持原生整行内容，选区只装饰其视觉位置', () => {
    for (const raw of ['AVAVAVAV', 'مرحبا بالعالم', 'left مرحبا right']) {
      const query = raw.includes('ح') ? 'ح' : 'A';
      const start = raw.indexOf(query);
      const text = mark(raw, [[start, start + query.length]]);
      const layout = text.multilineLayout;
      const state = getTextHighlightState(text)!;
      expect(text.type).toBe('text');
      expect(layout.lines.map(line => line.str).join('')).toBe(raw);
      expect(state.visibleRanges.map(range => range.text)).toEqual([query]);
      expect(state.rects.every(rect => rect.width > 0 && Number.isFinite(rect.x))).toBe(true);
      expect(text.multilineLayout).toBe(layout);
    }
  });

  test('可见装饰缓存随文字和宽度更新，不沿用前一个源文本', () => {
    const text = mark('needle suffix', [[0, 6]]);
    const initial = getTextHighlightState(text)!.rects[0].width;
    (text as any)._vtableTextHighlightUpdate({ fontSize: 40, _vtableTextHighlightRawText: 'needle suffix' });
    expect(getTextHighlightState(text)!.rects[0].width).toBeGreaterThan(initial);
    (text as any)._vtableTextHighlightUpdate({ maxLineWidth: 5 });
    expect(getTextHighlightState(text)!.visibleRanges).toEqual([]);
  });

  test.each(['Hello', 'AVAVAVAV', 'مرحبا بالعالم'])('%s 开关高亮时真实黑色字形像素不移动', raw => {
    table.updateColumns([
      { field: 'value', title: '', width: 700, style: { fontSize: 50, fontFamily: 'Times New Roman' } }
    ]);
    table.setRecords([{ value: raw }]);
    table.setRowHeight(1, 100);
    const pixels = () => {
      table.scenegraph.stage.render();
      const canvas = table.canvas as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      const box = [Infinity, Infinity, -1, -1];
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const index = (y * canvas.width + x) * 4;
          if (data[index] === 0 && data[index + 1] === 0 && data[index + 2] === 0 && data[index + 3] === 255) {
            box[0] = Math.min(box[0], x);
            box[1] = Math.min(box[1], y);
            box[2] = Math.max(box[2], x);
            box[3] = Math.max(box[3], y);
          }
        }
      }
      return box;
    };
    const baseline = pixels();
    table.registerCellTextHighlight('实际像素回归', () => ({ ranges: [[0, 1]], background: '#ffd666' }));
    table.scenegraph.updateCellContent(0, 1);
    expect(pixels()).toEqual(baseline);
    expect(baseline[2]).toBeGreaterThan(baseline[0]);
  });

  test('行内图标仍由真实 RichText 排版，绘制前读取装饰也能得到可见命中', () => {
    table.updateColumns([
      {
        field: 'value',
        title: '',
        width: 700,
        icon: {
          type: 'svg',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="blue"/></svg>',
          width: 12,
          height: 12,
          name: '行内图标',
          positionType: IconPosition.inlineFront
        }
      }
    ]);
    table.setRecords([{ value: 'prefix needle gap needle suffix' }]);
    table.registerCellTextHighlight('行内图标回归', () => ({
      ranges: [
        [7, 13],
        [18, 24]
      ],
      background: '#ffd666',
      color: '#e00000'
    }));
    table.scenegraph.updateCellContent(0, 1);
    const text = table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    expect(text.type).toBe('richtext');
    expect(text.attribute.textConfig.filter((part: any) => part.text).map((part: any) => part.text)).toEqual([
      'prefix needle gap needle suffix'
    ]);
    expect(text._vtableTextHighlightState.visibleRanges.map((range: any) => range.text)).toEqual(['needle', 'needle']);
    expect(text._vtableTextHighlightState.rects).toHaveLength(2);
  });

  test.each([false, true])('真实像素只在命中处绘制背景，gap 不着色（行内图标：%s）', inline => {
    // 使用一倍物理像素核验局部选区，避免宿主屏幕 DPR 改变取样坐标。
    table.setPixelRatio(1);
    table.updateColumns([
      {
        field: 'value',
        title: '',
        width: 700,
        style: { fontSize: 24, fontFamily: 'Arial', padding: 16, textAlign: 'left' },
        ...(inline
          ? {
              icon: {
                type: 'svg' as const,
                svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="blue"/></svg>',
                width: 12,
                height: 12,
                name: '间隔像素图标',
                positionType: IconPosition.inlineFront
              }
            }
          : {})
      }
    ]);
    table.setRecords([{ value: 'prefix needle gap needle suffix' }]);
    table.setRowHeight(1, 100);
    table.registerCellTextHighlight('间隔像素回归', () => ({
      ranges: [
        [7, 13],
        [18, 24]
      ],
      background: '#ffd666',
      color: '#e00000'
    }));
    table.scenegraph.updateCellContent(0, 1);
    table.scenegraph.stage.render();
    const text = table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    const rects = text._vtableTextHighlightState.rects;
    expect(rects).toHaveLength(2);
    const canvas = table.canvas as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    const count = (localX: number) => {
      let yellow = 0;
      let red = 0;
      let black = 0;
      for (let y = Math.floor(rects[0].y); y < Math.ceil(rects[0].y + rects[0].height); y++) {
        const matrix = text.globalTransMatrix;
        const point = {
          x: matrix.a * localX + matrix.c * y + matrix.e,
          y: matrix.b * localX + matrix.d * y + matrix.f
        };
        const [r, g, b, alpha] = context.getImageData(Math.round(point.x), Math.round(point.y), 1, 1).data;
        if (alpha < 200) {
          continue;
        }
        if (r === 255 && g === 214 && b === 102) {
          yellow++;
        }
        if (r > 150 && g < 80 && b < 80) {
          red++;
        }
        if (r < 80 && g < 80 && b < 80) {
          black++;
        }
      }
      return { yellow, red, black };
    };
    const first = count(rects[0].x + rects[0].width / 2);
    const second = count(rects[1].x + rects[1].width / 2);
    const gap = count((rects[0].x + rects[0].width + rects[1].x) / 2);
    expect(first.yellow).toBeGreaterThan(0);
    expect(second.yellow).toBeGreaterThan(0);
    expect(first.red).toBeGreaterThan(0);
    expect(second.red).toBeGreaterThan(0);
    expect(gap.yellow).toBe(0);
    expect(gap.red).toBe(0);
    expect(gap.black).toBeGreaterThan(0);
  });

  test('行内装饰绕过原生合并，保留业务背景和原生 backgroundOpacity', () => {
    const raw = 'needle gap needle';
    table.registerCellTextHighlight('原生透明度回归', () => ({
      ranges: [
        [0, 6],
        [11, 17]
      ],
      background: '#ffd666'
    }));
    const cell = new Group({});
    cell.col = 0;
    cell.row = 1;
    const text = new RichText({
      width: 600,
      height: 80,
      opacity: 0.5,
      textConfig: [
        { text: raw, fontSize: 24, fill: '#000', opacity: 0.5, background: '#e8e8e8', backgroundOpacity: 0.4 }
      ]
    });
    decorateInlineHighlight(cell, table, text, raw);
    const line = text.getFrameCache().lines[0] as any;
    const paragraph = line.paragraphs.find((part: any) => part.text);
    const paints: { color: string; alpha: number; x: number; width: number }[] = [];
    const context = {
      fillStyle: '#000',
      globalAlpha: 0.8,
      save: jest.fn(),
      restore: jest.fn(),
      path: [] as { x: number; width: number }[],
      beginPath() {
        this.path = [];
      },
      rect(x: number, _y: number, width: number) {
        this.path.push({ x, width });
      },
      fill() {
        this.path.forEach(rect => paints.push({ color: this.fillStyle, alpha: this.globalAlpha, ...rect }));
      },
      fillRect(x: number, _y: number, width: number) {
        paints.push({ color: this.fillStyle, alpha: this.globalAlpha, x, width });
      }
    };
    expect(
      paragraph.drawBackground(context, line.top, line.ascent, line.left, true, line.textAlign, line.height)
    ).toBeUndefined();
    expect(paints.map(paint => paint.color)).toEqual(['#e8e8e8', '#ffd666', '#ffd666']);
    expect(paints.map(paint => paint.alpha)).toEqual([0.4, 0.4, 0.4]);
    expect(paints[1].x + paints[1].width).toBeLessThan(paints[2].x);
  });

  test.each([false, true])('换行前景裁剪不泄漏，第二行字形与命中均保留（行内图标：%s）', inline => {
    table.setPixelRatio(1);
    table.updateColumns([
      {
        field: 'value',
        title: '',
        width: 250,
        style: { fontSize: 20, fontFamily: 'Arial', padding: 8, textAlign: 'center', autoWrapText: true },
        ...(inline
          ? {
              icon: {
                type: 'svg' as const,
                svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="blue"/></svg>',
                width: 12,
                height: 12,
                name: '换行图标',
                positionType: IconPosition.inlineFront
              }
            }
          : {})
      }
    ]);
    const raw = 'needle gap needle needle gap needle';
    table.setRecords([{ value: raw }]);
    table.setRowHeight(1, 130);
    const canvas = table.canvas as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    const glyphBounds = () => {
      table.scenegraph.stage.render();
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      const bounds = [Infinity, Infinity, -1, -1];
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const index = (y * canvas.width + x) * 4;
          if (
            data[index + 3] > 200 &&
            data[index + 1] < 80 &&
            data[index + 2] < 80 &&
            (data[index] < 80 || data[index] > 150)
          ) {
            bounds[0] = Math.min(bounds[0], x);
            bounds[1] = Math.min(bounds[1], y);
            bounds[2] = Math.max(bounds[2], x);
            bounds[3] = Math.max(bounds[3], y);
          }
        }
      }
      return bounds;
    };
    const before = glyphBounds();
    table.registerCellTextHighlight('换行状态回归', () => ({
      ranges: [
        [0, 6],
        [11, 17],
        [18, 24],
        [29, 35]
      ],
      background: '#ffd666',
      color: '#c00000'
    }));
    table.scenegraph.updateCellContent(0, 1);
    const after = glyphBounds();
    before.forEach((value, index) => expect(Math.abs(value - after[index])).toBeLessThanOrEqual(1));
    const text = table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    const state = text._vtableTextHighlightState;
    expect(state.visibleRanges.map((range: any) => range.text).join('')).toBe('needle'.repeat(4));
    expect(new Set(state.visibleRanges.map((range: any) => range.line)).size).toBeGreaterThanOrEqual(2);
    const sample = (rect: any, localX: number) => {
      let red = 0;
      let yellow = 0;
      let black = 0;
      // 原生 RichText 行高可能比行推进多一像素，只检查各行内部而不重复计算共用边缘。
      for (let y = Math.floor(rect.y) + 1; y < Math.ceil(rect.y + rect.height) - 1; y++) {
        const m = text.globalTransMatrix;
        const [r, g, b, alpha] = context.getImageData(
          Math.round(m.a * localX + m.c * y + m.e),
          Math.round(m.b * localX + m.d * y + m.f),
          1,
          1
        ).data;
        if (alpha < 200) {
          continue;
        }
        if (r > 150 && g < 80 && b < 80) {
          red++;
        }
        if (r === 255 && g === 214 && b === 102) {
          yellow++;
        }
        if (r < 80 && g < 80 && b < 80) {
          black++;
        }
      }
      return { red, yellow, black };
    };
    state.rects.forEach((rect: any) => expect(sample(rect, rect.x + rect.width / 2).red).toBeGreaterThan(0));
    let textGaps = 0;
    for (let index = 1; index < state.rects.length; index++) {
      const previous = state.rects[index - 1];
      const next = state.rects[index];
      if (Math.abs(previous.y - next.y) > 1 || next.x <= previous.x + previous.width + 1) {
        continue;
      }
      const gap = sample(previous, (previous.x + previous.width + next.x) / 2);
      expect(gap.red).toBe(0);
      expect(gap.yellow).toBe(0);
      if (gap.black) {
        textGaps++;
      }
    }
    expect(textGaps).toBeGreaterThan(0);
  });

  test.each([false, true])('重叠或重复范围的半透明背景只合成一次（行内图标：%s）', inline => {
    table.setPixelRatio(1);
    table.updateColumns([
      {
        field: 'value',
        title: '',
        width: 700,
        style: { fontSize: 24, fontFamily: 'Arial', padding: 16 },
        ...(inline
          ? {
              icon: {
                type: 'svg' as const,
                svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12" fill="blue"/></svg>',
                width: 12,
                height: 12,
                name: '透明度图标',
                positionType: IconPosition.inlineFront
              }
            }
          : {})
      }
    ]);
    table.setRecords([{ value: 'needle gap needle' }]);
    table.setRowHeight(1, 100);
    let ranges: [number, number][] = [
      [0, 6],
      [3, 9],
      [0, 6]
    ];
    table.registerCellTextHighlight('重叠透明度回归', () => ({ ranges, background: 'rgba(255,214,102,0.5)' }));
    const context = (table.canvas as HTMLCanvasElement).getContext('2d')!;
    const render = () => {
      table.scenegraph.updateCellContent(0, 1);
      table.scenegraph.stage.render();
      return table.scenegraph.getCell(0, 1).getChildByName('text', true) as any;
    };
    const overlapping = render();
    const rects = overlapping._vtableTextHighlightState.rects;
    const x =
      (Math.max(rects[0].x, rects[1].x) + Math.min(rects[0].x + rects[0].width, rects[1].x + rects[1].width)) / 2;
    const column = (text: any) => {
      const pixels: number[] = [];
      for (let y = Math.floor(rects[0].y) + 1; y < Math.ceil(rects[0].y + rects[0].height) - 1; y++) {
        const m = text.globalTransMatrix;
        pixels.push(
          ...context.getImageData(Math.round(m.a * x + m.c * y + m.e), Math.round(m.b * x + m.d * y + m.f), 1, 1).data
        );
      }
      return pixels;
    };
    const actual = column(overlapping);
    ranges = [[0, 9]];
    const single = render();
    const expected = column(single);
    expect(actual.length).toBeGreaterThan(0);
    expect(actual).toHaveLength(expected.length);
    // Canvas 对不同路径的 RGBA 合成可有一灰阶量化差；真正重复叠色会相差数十灰阶。
    actual.forEach((value, index) => expect(Math.abs(value - expected[index])).toBeLessThanOrEqual(1));
    expect(
      actual.some(
        (value, index) =>
          index % 4 === 0 &&
          value > 240 &&
          actual[index + 1] > 210 &&
          actual[index + 2] > 130 &&
          actual[index + 2] < 240 &&
          actual[index + 3] === 255
      )
    ).toBe(true);
  });

  test('复杂字形测量不继承宿主字距、词距或大小写转换', () => {
    const previousStyle = document.body.style.cssText;
    let observed:
      | { letterSpacing: string; wordSpacing: string; textTransform: string; fontFeatureSettings: string }
      | undefined;
    const original = Range.prototype.getClientRects;
    const spy = jest.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      const style = getComputedStyle(this.startContainer.parentElement!);
      observed = {
        letterSpacing: style.letterSpacing,
        wordSpacing: style.wordSpacing,
        textTransform: style.textTransform,
        fontFeatureSettings: style.fontFeatureSettings
      };
      return original.call(this);
    });
    try {
      document.body.style.cssText +=
        ';letter-spacing:15px;word-spacing:20px;text-transform:uppercase;font-feature-settings:"liga" 0;';
      const text = mark('host مرحبا isolated', [[7, 8]]);
      (text as any)._vtableTextHighlightUpdate({ fontSize: 37 });
      expect(getTextHighlightState(text)!.rects.length).toBeGreaterThan(0);
      expect(observed).toEqual({
        letterSpacing: 'normal',
        wordSpacing: '0px',
        textTransform: 'none',
        fontFeatureSettings: 'normal'
      });
    } finally {
      spy.mockRestore();
      document.body.style.cssText = previousStyle;
    }
  });
});
