import { Text, vglobal, application } from '@src/vrender';
import type { RichText, IContext2d, IText } from '@src/vrender';
import type { BaseTableAPI, CellTextHighlight } from '../../ts-types/base-table';
import type { Group } from '../graphic/group';
import { convertInternal } from '../../tools/util';
import { breakStringWithSourceMap } from './break-string';
import { textMeasure } from './text-measure';

type Rect = { x: number; y: number; width: number; height: number };
type VisibleRange = { line: number; start: number; end: number; text: string };
type DrawLine = { text: string; x: number; y: number; style: any };

/** 同一批选区只合成一次背景，重复或重叠命中不会使半透明颜色叠加。 */
function fillHighlightRects(context: IContext2d, rects: Rect[], x = 0, y = 0) {
  context.beginPath();
  rects.forEach(rect => context.rect(x + rect.x, y + rect.y, rect.width, rect.height));
  context.fill();
}
export type TextHighlightState = {
  rawText: string;
  ranges: [number, number][];
  visibleRanges: VisibleRange[];
  rects: Rect[];
  foregroundRects: Rect[];
  background?: string;
  color?: string;
  lines: DrawLine[];
};

const selectionCache = new Map<string, { left: number; right: number }[][]>();
const CACHE_LIMIT = 256;
let measureContext: CanvasRenderingContext2D | undefined;

function fontOf(style: any) {
  return `${style.fontStyle || 'normal'} ${style.fontWeight || 'normal'} ${style.fontSize || 16}px ${
    style.fontFamily || 'Arial,sans-serif'
  }`;
}

function canvasDirection(table: BaseTableAPI): 'ltr' | 'rtl' {
  const canvas = table.canvas;
  return typeof HTMLElement !== 'undefined' &&
    canvas instanceof HTMLElement &&
    typeof getComputedStyle === 'function' &&
    getComputedStyle(canvas).direction === 'rtl'
    ? 'rtl'
    : 'ltr';
}

/** 常见文本使用 Canvas；涉及跨边界字距或双向成形时才惰性读取整行 DOM 选区。 */
function selectionRects(text: string, ranges: [number, number][], style: any) {
  const font = fontOf(style);
  const direction = style._vtableCanvasDirection || 'ltr';
  const key = JSON.stringify([font, direction, text, ranges]);
  const cacheable = text.length <= 4096;
  const cached = cacheable ? selectionCache.get(key) : undefined;
  if (cached) {
    selectionCache.delete(key);
    selectionCache.set(key, cached);
    return cached;
  }
  if (!measureContext) {
    const canvas = vglobal.createCanvas({ width: 1, height: 1 });
    measureContext = canvas.getContext('2d') as CanvasRenderingContext2D;
  }
  const context = measureContext!;
  context.font = font;
  const measure = (value: string) => context.measureText(value).width;
  const width = measure(text);
  const complex =
    direction === 'rtl' ||
    /[\u0590-\u08ff\ufb1d-\ufefc]/.test(text) ||
    ranges.some(([start, end]) =>
      [start, end].some(
        boundary => Math.abs(measure(text.slice(0, boundary)) + measure(text.slice(boundary)) - width) > 0.05
      )
    );
  let rectangles: { left: number; right: number }[][];
  if (complex && typeof document !== 'undefined' && document.body?.appendChild) {
    // 共享缓存只保存数值，不保留 DOM、表格或图元引用；测量节点用后立即移除。
    const span = document.createElement('span');
    span.style.cssText =
      'all:initial;position:fixed;left:0;top:0;visibility:hidden;' +
      'white-space:pre;direction:ltr;unicode-bidi:isolate;padding:0;margin:0;border:0;';
    span.style.font = font;
    span.style.direction = direction;
    // Canvas fillText 把控制空白作为同一行空格；保持 UTF-16 长度使 DOM 选区与其一致。
    span.textContent = text.replace(/[\t\r\n\f]/g, ' ');
    document.body.appendChild(span);
    try {
      const origin = span.getBoundingClientRect().left;
      rectangles = ranges.map(([start, end]) => {
        const range = document.createRange();
        range.setStart(span.firstChild!, start);
        range.setEnd(span.firstChild!, end);
        const rects = Array.from(range.getClientRects()).map(rect => ({
          left: rect.left - origin,
          right: rect.right - origin
        }));
        range.detach();
        return rects;
      });
    } finally {
      span.remove();
    }
  } else {
    rectangles = ranges.map(([start, end]) => [
      { left: measure(text.slice(0, start)), right: measure(text.slice(0, end)) }
    ]);
  }
  if (cacheable) {
    if (selectionCache.size >= CACHE_LIMIT) {
      selectionCache.delete(selectionCache.keys().next().value);
    }
    selectionCache.set(key, rectangles);
  }
  return rectangles;
}

function mappedRanges(rawRanges: number[][], starts: number[], ends: number[]) {
  const ranges: [number, number][] = [];
  for (const [from, to] of rawRanges) {
    let start = -1;
    for (let index = 0; index <= starts.length; index++) {
      const matches = index < starts.length && starts[index] >= 0 && starts[index] < to && ends[index] > from;
      if (matches && start < 0) {
        start = index;
      }
      if (!matches && start >= 0) {
        ranges.push([start, index]);
        start = -1;
      }
    }
  }
  return ranges;
}

/** 跟随原生 Text 的裁剪分支区分人工后缀；原文恰好包含相同前缀时也不能猜测。 */
function nativeLineSource(mark: Text, layout: any, line: any, lineIndex: number, cursor: number, displayText: string) {
  const attribute = mark.attribute as any;
  const theme = mark.getGraphicTheme();
  const ellipsis = attribute.ellipsis ?? theme.ellipsis;
  const suffix = typeof ellipsis === 'string' ? ellipsis : ellipsis ? String(theme.ellipsis || '...') : '';
  const wraps = (attribute.whiteSpace ?? theme.whiteSpace) === 'normal' || (attribute.wrap ?? theme.wrap);
  const explicitLines = Array.isArray(attribute.text);
  let start = cursor;
  if (!wraps && explicitLines) {
    start = attribute.text.slice(0, lineIndex).reduce((sum: number, part: string) => sum + part.length + 1, 0);
  } else {
    if (lineIndex > 0 && explicitLines && displayText[start] === '\n') {
      start++;
    }
    const probe = suffix && line.str.endsWith(suffix) ? line.str.slice(0, -suffix.length) : line.str;
    const found = displayText.indexOf(probe, start);
    if (found >= 0) {
      start = found;
    }
  }
  if (!suffix || !line.str.endsWith(suffix)) {
    return { start, text: line.str };
  }
  const boundary = explicitLines ? displayText.indexOf('\n', start) : -1;
  const source = displayText.slice(start, boundary < 0 ? displayText.length : boundary);
  const width = attribute.maxLineWidth;
  const measure = application.graphicUtil.getTextMeasureInstance(mark.textMeasureId || mark.stage?.textMeasureId);
  const options = {
    fontFamily: attribute.fontFamily ?? theme.fontFamily,
    fontSize: attribute.fontSize ?? theme.fontSize,
    fontWeight: attribute.fontWeight ?? theme.fontWeight,
    lineHeight: layout.lineHeight
  };
  let withSuffix = !wraps;
  let forceSuffix = false;
  if (wraps) {
    let limit = Infinity;
    if (attribute.heightLimit > 0) {
      limit = Math.max(Math.floor(attribute.heightLimit / layout.lineHeight), 1);
    }
    if (attribute.lineClamp) {
      limit = Math.min(limit, attribute.lineClamp);
    }
    if (lineIndex === limit - 1) {
      withSuffix = true;
      forceSuffix = boundary >= 0;
    } else if (typeof width === 'number' && Number.isFinite(width)) {
      const clip = measure.clipText(
        source,
        options,
        width,
        attribute.wordBreak !== 'break-all',
        attribute.wordBreak === 'keep-all'
      );
      withSuffix = (source !== '' && clip.str === '') || !!clip.wordBreaked;
    }
  }
  if (withSuffix) {
    const inserted = source.length > 0 && (forceSuffix || measure.measureTextWidth(source, options) > width);
    if (inserted) {
      // 让原生测量确认最终结果，不能把未插入后缀的字面 ... 或自定义后缀误删。
      const clip = measure.clipTextWithSuffix(
        source,
        options,
        width,
        suffix,
        false,
        attribute.suffixPosition,
        forceSuffix
      );
      if (clip.str === line.str) {
        return { start, text: line.str.slice(0, -suffix.length) };
      }
    }
  }
  return { start, text: line.str };
}

/** 原生布局已决定每行文字、裁剪和省略，装饰只为其中真实可见的原文命中建立坐标。 */
function prepare(
  mark: Text,
  state: TextHighlightState,
  highlight: CellTextHighlight | undefined,
  mapping: ReturnType<typeof breakStringWithSourceMap>,
  direction: 'ltr' | 'rtl'
) {
  state.rects = [];
  state.foregroundRects = [];
  state.visibleRanges = [];
  state.ranges = [];
  state.lines = [];
  if (!highlight?.ranges.length) {
    return;
  }
  const layout = mark.multilineLayout;
  if (!layout) {
    return;
  }
  const ranges = mappedRanges(highlight.ranges, mapping.starts, mapping.ends);
  const attribute = mark.attribute as any;
  const style = { ...attribute, _vtableCanvasDirection: direction };
  let cursor = 0;
  layout.lines.forEach((line: any, lineIndex: number) => {
    const source = nativeLineSource(mark, layout, line, lineIndex, cursor, mapping.displayText);
    const visible = source.text;
    const start = source.start;
    const end = start + visible.length;
    const lineRanges: [number, number][] = [];
    for (const [from, to] of ranges) {
      const first = Math.max(start, from);
      const last = Math.min(end, to);
      if (last <= first) {
        continue;
      }
      lineRanges.push([first - start, last - start]);
      state.ranges.push([first, last]);
      state.visibleRanges.push({
        line: lineIndex,
        start: first,
        end: last,
        text: mapping.displayText.slice(first, last)
      });
    }
    cursor = end;
    if (!lineRanges.length) {
      return;
    }
    const x = layout.bbox.xOffset + (line.leftOffset || 0);
    const y = layout.bbox.yOffset + (line.topOffset || 0);
    const height = layout.lineHeight || style.lineHeight || style.fontSize || 16;
    const top = y - line.ascent;
    // 使用完整可见行计算选区，保留 kerning、连写及 mixed RTL/LTR 的视觉位置。
    const selections = selectionRects(line.str, lineRanges, style);
    const rects = selections.flat().map(rect => ({ x: x + rect.left, y: top, width: rect.right - rect.left, height }));
    state.foregroundRects.push(...rects);
    state.rects.push(...rects);
    state.lines.push({ text: line.str, x, y, style });
  });
}

/** 命中文字仍由原生 Text 整行绘制；不创建分段 RichText，也不改变原生基线。 */
export function createHighlightText(cell: Group, table: BaseTableAPI, attribute: any, rawValue: unknown): Text {
  const mark = new Text(attribute);
  if (!table.hasCellTextHighlight) {
    return mark;
  }
  let sourceValue = rawValue;
  let rawText = convertInternal(sourceValue);
  let highlight = table.getCellTextHighlight(cell.col, cell.row, rawText);
  if (!highlight?.ranges.length) {
    return mark;
  }
  let mapping = breakStringWithSourceMap(sourceValue, table);
  const direction = canvasDirection(table);
  let previousLayout: unknown;
  let previousStyle = '';
  const state: TextHighlightState = {
    rawText,
    ranges: [],
    visibleRanges: [],
    rects: [],
    foregroundRects: [],
    lines: [],
    background: highlight.background,
    color: highlight.color
  };
  (mark as any)._vtableTextHighlight = { ...attribute };
  Object.defineProperty(mark, '_vtableTextHighlightState', {
    configurable: true,
    get() {
      const layout = mark.multilineLayout;
      const style = fontOf(mark.attribute);
      if (layout !== previousLayout || style !== previousStyle) {
        previousLayout = layout;
        previousStyle = style;
        prepare(mark, state, highlight, mapping, direction);
      }
      return state;
    }
  });
  (mark as any)._vtableTextHighlightUpdate = (updates: any) => {
    const { _vtableTextHighlightRawText, ...attributes } = updates;
    if (Object.prototype.hasOwnProperty.call(updates, '_vtableTextHighlightRawText')) {
      sourceValue = _vtableTextHighlightRawText;
      rawText = convertInternal(sourceValue);
    }
    mapping = breakStringWithSourceMap(sourceValue, table);
    highlight = table.getCellTextHighlight(cell.col, cell.row, rawText);
    state.rawText = rawText;
    state.background = highlight?.background;
    state.color = highlight?.color;
    (mark as any)._vtableTextHighlight = { ...(mark as any)._vtableTextHighlight, ...attributes };
    if (!table.isCellTextHighlightVisible(cell.col, cell.row)) {
      // 离屏贡献器会跳过匹配，进入视口时必须重新查询并恢复真实装饰。
      (cell as any)._vtableTextHighlightLayoutDirty = true;
    }
    previousLayout = undefined;
    mark.setAttributes(attributes);
  };
  return mark;
}

export function getTextHighlightState(mark: IText): TextHighlightState | undefined {
  return (mark as any)._vtableTextHighlightState;
}

/** 行内图标沿用原生 RichText 的单个文字段；装饰其已有段落，不再拆分文字。 */
export function decorateInlineHighlight(cell: Group, table: BaseTableAPI, mark: RichText, rawValue: unknown) {
  const rawText = convertInternal(rawValue);
  let highlight = table.getCellTextHighlight(cell.col, cell.row, rawText);
  const direction = canvasDirection(table);
  if (!highlight?.ranges.length) {
    return;
  }
  const state: TextHighlightState = {
    rawText,
    ranges: [],
    visibleRanges: [],
    rects: [],
    foregroundRects: [],
    lines: [],
    background: highlight.background,
    color: highlight.color
  };
  const getFrame = mark.getFrameCache.bind(mark);
  let currentFrame: any;
  let preparedFrame: any;
  const records = new Map<any, { ranges: [number, number][]; visible: VisibleRange[]; rects: Rect[] }>();
  const syncState = () => {
    state.ranges = [];
    state.visibleRanges = [];
    state.foregroundRects = [];
    state.rects = [];
    for (const record of records.values()) {
      state.ranges.push(...record.ranges);
      state.visibleRanges.push(...record.visible);
      state.foregroundRects.push(...record.rects);
      state.rects.push(...record.rects);
    }
  };
  const prepareInlineState = (frame: any) => {
    if (preparedFrame === frame) {
      return;
    }
    preparedFrame = frame;
    records.clear();
    // 读取原生 Frame 的最终行位置，Jest 或尚未绘制的调用方也能取得真实装饰元数据。
    const actual = frame.getActualSize();
    const width = frame.isWidthMax ? Math.min(frame.width, actual.width) : frame.width || actual.width || 0;
    const height = Math.min(
      frame.isHeightMax ? Math.min(frame.height, actual.height) : frame.height || actual.height || 0,
      actual.height
    );
    const deltaX =
      frame.globalAlign === 'right' || frame.globalAlign === 'end'
        ? -width
        : frame.globalAlign === 'center'
        ? -width / 2
        : 0;
    let deltaY = frame.globalBaseline === 'middle' ? -height / 2 : frame.globalBaseline === 'bottom' ? -height : 0;
    const frameHeight = frame.singleLine ? (frame.lines[0]?.height || 0) + 1 : frame.height;
    if (frame.verticalDirection === 'middle' && !(frame.actualHeight >= frameHeight && frameHeight !== 0)) {
      deltaY += Math.floor((frameHeight - frame.actualHeight) / 2);
    }
    frame.lines.forEach((line: any) => {
      const bottom = frame.verticalDirection === 'bottom';
      const top = bottom ? frameHeight - line.top - line.height : line.top;
      if (
        frameHeight !== 0 &&
        (top + line.height < frame.top || top + line.height > frame.top + frameHeight || (bottom && top < frame.top))
      ) {
        return;
      }
      line.paragraphs.forEach((paragraph: any, index: number) => {
        if (paragraph.drawBackground) {
          paragraph.drawBackground(
            undefined,
            top + deltaY,
            line.ascent,
            (bottom ? 0 : line.left) + deltaX,
            index === 0,
            line.textAlign,
            line.height
          );
        }
      });
    });
    syncState();
  };
  const patchFrame = () => {
    const frame: any = getFrame();
    if (frame === currentFrame) {
      return frame;
    }
    currentFrame = frame;
    records.clear();
    let cursor = 0;
    frame.lines.forEach((line: any, lineIndex: number) => {
      line.paragraphs.forEach((paragraph: any) => {
        if (typeof paragraph.text !== 'string' || !paragraph.drawBackground) {
          return;
        }
        const sourceStart = rawText.indexOf(paragraph.text, cursor);
        const start = sourceStart < 0 ? cursor : sourceStart;
        cursor = start + paragraph.text.length;
        const originalBackground = paragraph.drawBackground;
        const originalDraw = paragraph.draw;
        paragraph.drawBackground = function (...args: any[]): undefined {
          const previous = this.character.background;
          const businessBox = previous ? originalBackground.apply(this, args) : undefined;
          const context = args[0] as IContext2d | undefined;
          if (context && businessBox) {
            // 原段落背景先照常保留，关键词装饰只覆盖真实命中区域。
            context.save();
            try {
              context.fillStyle = businessBox.fillStyle;
              if (businessBox.globalAlpha !== undefined) {
                context.globalAlpha = businessBox.globalAlpha;
              }
              context.fillRect(
                businessBox.left,
                businessBox.top,
                businessBox.right - businessBox.left,
                businessBox.bottom - businessBox.top
              );
            } finally {
              context.restore();
            }
          }
          this.character.background = highlight?.background;
          let box: any;
          try {
            box = originalBackground.apply(this, args);
          } finally {
            this.character.background = previous;
          }
          const record = { ranges: [] as [number, number][], visible: [] as VisibleRange[], rects: [] as Rect[] };
          records.set(this, record);
          if (!box || !highlight) {
            return undefined;
          }
          let visible = this.text as string;
          if (this.ellipsis === 'replace') {
            const available = this.width - this.ellipsisWidth + this.ellipsisOtherParagraphWidth;
            let low = 0;
            let high = visible.length;
            while (low < high) {
              const middle = Math.ceil((low + high) / 2);
              if (Math.floor(textMeasure.measureTextWidth(visible.slice(0, middle), this.character)) <= available) {
                low = middle;
              } else {
                high = middle - 1;
              }
            }
            visible = visible.slice(0, low);
          }
          const local: [number, number][] = [];
          for (const [from, to] of highlight.ranges) {
            const first = Math.max(start, from);
            const last = Math.min(start + visible.length, to);
            if (last > first) {
              local.push([first - start, last - start]);
              record.ranges.push([first, last]);
              record.visible.push({ line: lineIndex, start: first, end: last, text: rawText.slice(first, last) });
            }
          }
          const rendered =
            visible + (this.ellipsis === 'add' || this.ellipsis === 'replace' ? this.ellipsisStr || '...' : '');
          record.rects = selectionRects(rendered, local, { ...this.character, _vtableCanvasDirection: direction })
            .flat()
            .map(rect => ({
              x: box.left + rect.left + (this.space || 0) / 2,
              y: box.top,
              width: rect.right - rect.left,
              height: box.bottom - box.top
            }));
          if (context && record.rects.length) {
            // 仍在原生背景阶段绘制，先于所有文字和图标；不交回 Line 合并跨过非命中段。
            context.save();
            try {
              context.fillStyle = state.background || '#ffd666';
              if (box.globalAlpha !== undefined) {
                context.globalAlpha = box.globalAlpha;
              }
              fillHighlightRects(context, record.rects);
            } finally {
              context.restore();
            }
          }
          return undefined;
        };
        paragraph.draw = function (context: IContext2d, ...args: any[]) {
          originalDraw.call(this, context, ...args);
          const rects = records.get(this)?.rects;
          if (!state.color || !rects?.length) {
            return;
          }
          // 高效栈只保存矩阵，不能恢复 Canvas clip；这里必须保存完整绘制状态。
          context.save();
          try {
            context.beginPath();
            rects.forEach(rect => context.rect(rect.x, rect.y, rect.width, rect.height));
            context.clip();
            context.fillStyle = state.color;
            originalDraw.call(this, context, ...args);
          } finally {
            context.restore();
          }
        };
      });
    });
    const draw = frame.draw;
    frame.draw = function (...args: any[]) {
      const result = draw.apply(this, args);
      syncState();
      return result;
    };
    return frame;
  };
  mark.getFrameCache = patchFrame;
  (mark as any)._vtableTextHighlight = { ...mark.attribute };
  Object.defineProperty(mark, '_vtableTextHighlightState', {
    configurable: true,
    get() {
      const frame = patchFrame();
      prepareInlineState(frame);
      syncState();
      return state;
    }
  });
  (mark as any)._vtableTextHighlightUpdate = (updates: any) => {
    highlight = table.getCellTextHighlight(cell.col, cell.row, rawText);
    state.background = highlight?.background;
    state.color = highlight?.color;
    preparedFrame = undefined;
    if (!table.isCellTextHighlightVisible(cell.col, cell.row)) {
      (cell as any)._vtableTextHighlightLayoutDirty = true;
    }
    (mark as any)._vtableTextHighlight = { ...(mark as any)._vtableTextHighlight, ...updates };
    const attributes = { ...updates };
    if (attributes.maxLineWidth !== undefined) {
      attributes.width = attributes.maxLineWidth;
      delete attributes.maxLineWidth;
    }
    if (attributes.heightLimit !== undefined) {
      attributes.height = attributes.heightLimit;
      delete attributes.heightLimit;
    }
    mark.setAttributes(attributes);
  };
}

/** 背景和前景均只装饰真正命中的视觉选区，保留间隔文字及其原始背景。 */
export function drawTextHighlight(mark: IText, context: IContext2d, x: number, y: number, foreground: boolean) {
  const state = getTextHighlightState(mark);
  if (!state?.rects.length || (foreground && !state.color)) {
    return;
  }
  context.save();
  try {
    if (!foreground) {
      context.globalAlpha = (mark.attribute.opacity ?? 1) * (mark.attribute.fillOpacity ?? 1);
      context.fillStyle = state.background || '#ffd666';
      fillHighlightRects(context, state.rects, x, y);
    } else {
      context.beginPath();
      state.foregroundRects.forEach(rect => context.rect(x + rect.x, y + rect.y, rect.width, rect.height));
      context.clip();
      for (const line of state.lines) {
        context.setTextStyleWithoutAlignBaseline(mark.attribute);
        context.setCommonStyle(mark, { ...mark.attribute, fill: state.color }, 0, 0);
        context.fillText(line.text, x + line.x, y + line.y);
      }
    }
  } finally {
    context.restore();
  }
}
