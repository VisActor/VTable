import { TABLE_EVENT_TYPE } from '@visactor/vtable';
import type { BaseTableAPI, pluginsDefinition } from '@visactor/vtable';
import type { CellTextHighlight } from '@visactor/vtable/es/ts-types/base-table';

/** 单元格命中区间，使用原始显示文本的 UTF-16 下标 [start, end)。 */
export interface HighlightCellInfo {
  col: number;
  row: number;
  ranges: number[][];
}

export interface SearchHighlightPluginOptions {
  id?: string;
  highlightStyle?: { fill?: string; textColor?: string };
  focusHighlightStyle?: { fill?: string; textColor?: string };
}

type Cell = { col: number; row: number };
type LogicalCellRange = { start: Cell; end: Cell };
const keyOf = ({ col, row }: Cell) => `${col}|${row}`;
const CACHE_LIMIT = 256;

/**
 * 在原生文本排版入口装饰命中片段，不覆盖列配置或业务自定义渲染。
 * 大表使用 setQuery 按绘制需要匹配；外部搜索只需通过 setFocusCell 更新焦点。
 */
export class SearchHighlightPlugin implements pluginsDefinition.IVTablePlugin {
  id = 'search-highlight';
  name = 'Search Highlight';
  runTime: pluginsDefinition.IVTablePlugin['runTime'] = [
    TABLE_EVENT_TYPE.AFTER_SORT,
    TABLE_EVENT_TYPE.UPDATED,
    TABLE_EVENT_TYPE.CHANGE_CELL_VALUE,
    TABLE_EVENT_TYPE.CHANGE_CELL_VALUES,
    TABLE_EVENT_TYPE.ADD_RECORD,
    TABLE_EVENT_TYPE.DELETE_RECORD,
    TABLE_EVENT_TYPE.UPDATE_RECORD,
    TABLE_EVENT_TYPE.CHANGE_HEADER_POSITION,
    TABLE_EVENT_TYPE.TREE_HIERARCHY_STATE_CHANGE
  ];

  private table?: BaseTableAPI;
  private unregister?: () => void;
  private query = '';
  private caseSensitive = false;
  private focus: Cell | null = null;
  private focusRange?: LogicalCellRange;
  private highlights = new Map<string, [number, number][]>();
  private highlightsNeedMapping = false;
  private rangesCache = new Map<string, [number, number][]>();
  private options: SearchHighlightPluginOptions;

  constructor(options: SearchHighlightPluginOptions = {}) {
    this.options = options;
    this.id = options.id ?? this.id;
  }

  init(table: BaseTableAPI): void {
    if (this.table && this.table !== table) {
      throw new Error('同一个搜索高亮插件实例不能同时绑定多个表格');
    }
    this.unregister?.();
    this.table = table;
    // init 发生在表格构造早期，合并布局须等到首次绘制时再解析。
    this.focusRange = undefined;
    this.unregister = undefined;
    this.syncRegistration();
  }

  run(...args: any[]): void {
    const [event, runTime] = args;
    if (
      (runTime === TABLE_EVENT_TYPE.CHANGE_CELL_VALUES || runTime === TABLE_EVENT_TYPE.CHANGE_CELL_VALUE) &&
      this.query
    ) {
      const cells = runTime === TABLE_EVENT_TYPE.CHANGE_CELL_VALUES ? event?.values : [event];
      const editedFocus = cells?.some((cell: Cell) => cell && this.isFocused(cell.col, cell.row));
      if (editedFocus) {
        this.setFocusCell(null);
      }
      this.rangesCache.clear();
      return;
    }
    this.invalidateCoordinates();
  }

  update(): void {
    this.invalidateCoordinates();
  }

  private invalidateCoordinates(): void {
    const previousFocus = this.getFocusRange();
    const hadRanges = this.highlights.size > 0;
    this.focus = null;
    this.focusRange = undefined;
    this.highlights.clear();
    this.highlightsNeedMapping = false;
    this.rangesCache.clear();
    this.syncRegistration();
    if (hadRanges) {
      this.refreshVisibleCells();
    } else if (previousFocus) {
      this.refreshLogicalCells(previousFocus);
      this.table?.scenegraph.updateNextFrame();
    }
  }

  /** 切换关键字只重绘可视内容，不扫描离屏记录，不保存全量命中。 */
  setQuery(keyword: string, options: { caseSensitive?: boolean } = {}): void {
    const caseSensitive = options.caseSensitive ?? false;
    if (this.query === keyword && this.caseSensitive === caseSensitive && !this.highlights.size) {
      return;
    }
    this.query = keyword;
    this.caseSensitive = caseSensitive;
    this.focus = null;
    this.focusRange = undefined;
    this.highlights.clear();
    this.highlightsNeedMapping = false;
    this.rangesCache.clear();
    this.unregister?.();
    this.unregister = undefined;
    this.syncRegistration();
    this.refreshVisibleCells();
  }

  /** 导航仅更新旧、新焦点，成本不随命中结果数量增长。 */
  setFocusCell(cell: Cell | null): void {
    if (cell && (!Number.isInteger(cell.col) || !Number.isInteger(cell.row) || cell.col < 0 || cell.row < 0)) {
      throw new RangeError('焦点单元格坐标必须为非负整数');
    }
    const nextRange = cell ? this.getLogicalRange(cell) : undefined;
    const previousRange = this.getFocusRange();
    if (
      nextRange?.start.col === previousRange?.start.col &&
      nextRange?.start.row === previousRange?.start.row &&
      nextRange?.end.col === previousRange?.end.col &&
      nextRange?.end.row === previousRange?.end.row
    ) {
      return;
    }
    this.focusRange = nextRange;
    this.focus = nextRange ? { ...nextRange.start } : null;
    this.refreshLogicalCells(previousRange, nextRange);
    this.table?.scenegraph.updateNextFrame();
  }

  /** 外部搜索器可以直接提供区间；本方法复制并归一化输入，不保留调用方数组。 */
  setHighlights(cells: HighlightCellInfo[], focusIndex = -1): void {
    this.query = '';
    this.rangesCache.clear();
    this.highlights.clear();
    this.focus = null;
    this.focusRange = undefined;
    cells.forEach((cell, index) => {
      if (!Number.isInteger(cell.col) || !Number.isInteger(cell.row) || cell.col < 0 || cell.row < 0) {
        return;
      }
      const key = keyOf(cell);
      let ranges = this.highlights.get(key);
      if (!ranges) {
        this.highlights.set(key, (ranges = []));
      }
      // 先线性收集有效副本，逻辑坐标确定后再统一排序，避免逐项重排累计范围。
      for (const range of cell.ranges) {
        if (SearchHighlightPlugin.isValidRange(range)) {
          ranges.push([range[0], range[1]]);
        }
      }
      if (index === focusIndex) {
        this.focus = { col: cell.col, row: cell.row };
      }
    });
    this.highlightsNeedMapping = this.highlights.size > 0;
    if (this.table?.internalProps?.layoutMap) {
      this.mapHighlightCoordinates();
    }
    this.unregister?.();
    this.unregister = undefined;
    this.syncRegistration();
    this.refreshVisibleCells();
  }

  clearHighlights(): void {
    this.query = '';
    this.focus = null;
    this.focusRange = undefined;
    this.highlights.clear();
    this.highlightsNeedMapping = false;
    this.rangesCache.clear();
    this.syncRegistration();
    this.refreshVisibleCells();
  }

  private syncRegistration(): void {
    if (!this.query && !this.highlights.size) {
      this.unregister?.();
      this.unregister = undefined;
    } else if (this.table && !this.unregister) {
      this.unregister = this.table.registerCellTextHighlight(
        this.id,
        ({ col, row, text }) => this.getHighlight(col, row, text),
        () => {
          if (this.table?.cellTextHighlightDataReady === false && this.highlights.size > 0) {
            // 构造器的首批数据尚未就绪，预配置坐标须保留到有效布局，而不是当作旧结果清除。
            this.highlightsNeedMapping = true;
            this.focusRange = undefined;
            return;
          }
          this.invalidateCoordinates();
        }
      );
    }
  }

  private getHighlight(col: number, row: number, text: string): CellTextHighlight | undefined {
    if (!this.table || this.table.isHeader(col, row)) {
      return undefined;
    }
    if (this.table.isCellTextHighlightVisible?.(col, row) === false) {
      return undefined;
    }
    let ranges: [number, number][] | undefined;
    if (this.query) {
      ranges = this.rangesCache.get(text);
      if (!ranges) {
        ranges = SearchHighlightPlugin.findIndexes(text, this.query, this.caseSensitive);
        // 长文本不进缓存，避免少量超长字符串占用大量内存。
        if (text.length <= 4096) {
          if (this.rangesCache.size >= CACHE_LIMIT) {
            this.rangesCache.delete(this.rangesCache.keys().next().value);
          }
          this.rangesCache.set(text, ranges);
        }
      }
    } else {
      this.mapHighlightCoordinates();
      ranges = this.highlights.get(keyOf(this.getLogicalRange({ col, row }).start));
    }
    if (!ranges?.length) {
      return undefined;
    }
    const focused = this.isFocused(col, row);
    const style = focused ? this.options.focusHighlightStyle : this.options.highlightStyle;
    return {
      ranges,
      background: style?.fill ?? (focused ? '#ff9a3c' : '#ffd666'),
      color: style?.textColor
    };
  }

  private getLogicalRange(cell: Cell): LogicalCellRange {
    const table = this.table;
    const range =
      table && !table.isReleased && cell.col < table.colCount && cell.row < table.rowCount
        ? table.getCellRange(cell.col, cell.row)
        : undefined;
    return range
      ? { start: { col: range.start.col, row: range.start.row }, end: { col: range.end.col, row: range.end.row } }
      : { start: { ...cell }, end: { ...cell } };
  }

  private getFocusRange(): LogicalCellRange | undefined {
    if (this.focus && !this.focusRange) {
      this.focusRange = this.getLogicalRange(this.focus);
      this.focus = { ...this.focusRange.start };
    }
    return this.focusRange;
  }

  private isFocused(col: number, row: number): boolean {
    const range = this.getFocusRange();
    return !!range && col >= range.start.col && col <= range.end.col && row >= range.start.row && row <= range.end.row;
  }

  private mapHighlightCoordinates(): void {
    if (!this.highlightsNeedMapping || !this.table) {
      return;
    }
    const mapped = new Map<string, [number, number][]>();
    for (const [key, ranges] of this.highlights) {
      const [col, row] = key.split('|').map(Number);
      const anchor = keyOf(this.getLogicalRange({ col, row }).start);
      let existing = mapped.get(anchor);
      if (!existing) {
        mapped.set(anchor, (existing = []));
      }
      for (const range of ranges) {
        existing.push(range);
      }
    }
    // 每个逻辑格只归一化一次，同一巨大合并区域的别名数量不会造成二次方复制和排序。
    for (const [anchor, ranges] of mapped) {
      mapped.set(anchor, SearchHighlightPlugin.normalizeRanges(ranges));
    }
    this.highlights = mapped;
    this.highlightsNeedMapping = false;
    this.getFocusRange();
  }

  private refreshCell(cell: Cell): void {
    const table = this.table;
    if (!table || table.isReleased || cell.col >= table.colCount || cell.row >= table.rowCount) {
      return;
    }
    const group = table.scenegraph.getCell(cell.col, cell.row);
    // 普通焦点的已有离屏缓存也须更新：引擎会保留轻量 Text 并标记待进入视口重绘。
    if (group?.role === 'cell' && group.col === cell.col && group.row === cell.row) {
      table.scenegraph.updateCellContent(cell.col, cell.row);
    }
  }

  private refreshLogicalCells(...ranges: (LogicalCellRange | undefined)[]): void {
    const mergedRanges = ranges.filter(
      (range): range is LogicalCellRange =>
        !!range && (range.start.col !== range.end.col || range.start.row !== range.end.row)
    );
    if (this.unregister && mergedRanges.length) {
      // 仅使现存缓存片段过期；否则离屏旧橙色/新焦点黄色会在滚回后残留。
      this.table?.scenegraph.markCellTextHighlightRangesDirty(mergedRanges);
    }
    const refreshed = new Set<string>();
    const refresh = (cell: Cell) => {
      const key = keyOf(cell);
      if (!refreshed.has(key)) {
        refreshed.add(key);
        this.refreshCell(cell);
      }
    };
    for (const range of ranges) {
      if (!range) {
        continue;
      }
      if (range.start.col === range.end.col && range.start.row === range.end.row) {
        // 普通单元格继续直接刷新旧、新两点，不为导航扫描视口或结果。
        refresh(range.start);
      } else {
        this.forEachVisibleCell(range, refresh);
      }
    }
  }

  private refreshVisibleCells(): void {
    const table = this.table;
    if (!table || table.isReleased || !table.scenegraph) {
      return;
    }
    this.forEachVisibleCell(
      { start: { col: 0, row: 0 }, end: { col: table.colCount - 1, row: table.rowCount - 1 } },
      cell => this.refreshCell(cell)
    );
    table.scenegraph.updateNextFrame();
  }

  private forEachVisibleCell(range: LogicalCellRange, visit: (cell: Cell) => void): void {
    const table = this.table;
    if (!table || table.isReleased || !table.scenegraph) {
      return;
    }
    const rows = table.getBodyVisibleRowRange();
    const cols = table.getBodyVisibleColRange();
    if (!rows || !cols) {
      return;
    }
    const visibleRows = new Set<number>();
    const visibleCols = new Set<number>();
    const addBand = (target: Set<number>, start: number, end: number, min: number, max: number, count: number) => {
      for (let index = Math.max(0, start, min); index <= Math.min(count - 1, end, max); index++) {
        target.add(index);
      }
    };
    // 先与可见区求交，巨大合并范围也不会按其完整行列数量迭代。
    addBand(visibleRows, rows.rowStart, rows.rowEnd, range.start.row, range.end.row, table.rowCount);
    addBand(visibleRows, 0, table.frozenRowCount - 1, range.start.row, range.end.row, table.rowCount);
    addBand(
      visibleRows,
      table.rowCount - table.bottomFrozenRowCount,
      table.rowCount - 1,
      range.start.row,
      range.end.row,
      table.rowCount
    );
    addBand(visibleCols, cols.colStart, cols.colEnd, range.start.col, range.end.col, table.colCount);
    addBand(visibleCols, 0, table.frozenColCount - 1, range.start.col, range.end.col, table.colCount);
    addBand(
      visibleCols,
      table.colCount - table.rightFrozenColCount,
      table.colCount - 1,
      range.start.col,
      range.end.col,
      table.colCount
    );
    visibleRows.forEach(row => visibleCols.forEach(col => visit({ col, row })));
  }

  static normalizeRanges(ranges: number[][]): [number, number][] {
    const sorted = ranges
      .filter(range => SearchHighlightPlugin.isValidRange(range))
      .map(range => [range[0], range[1]] as [number, number])
      .sort((a, b) => a[0] - b[0]);
    const merged: [number, number][] = [];
    sorted.forEach(range => {
      const previous = merged[merged.length - 1];
      if (previous && range[0] < previous[1]) {
        previous[1] = Math.max(previous[1], range[1]);
      } else {
        merged.push(range);
      }
    });
    return merged;
  }

  private static isValidRange(range: number[]): boolean {
    return (
      range?.length === 2 &&
      Number.isInteger(range[0]) &&
      Number.isInteger(range[1]) &&
      range[0] >= 0 &&
      range[1] > range[0]
    );
  }

  static findIndexes(value: unknown, queryStr: string | undefined, caseSensitive = false): [number, number][] {
    if (value == null || !queryStr) {
      return [];
    }
    const text = String(value);
    const result: [number, number][] = [];
    const folded = caseSensitive ? text : text.toLowerCase();
    const query = caseSensitive ? queryStr : queryStr.toLowerCase();
    // 常见文本大小写转换不改变长度，直接复用下标，避免滚动热路径逐字构造映射。
    if (caseSensitive || folded.length === text.length) {
      for (let cursor = 0; cursor <= folded.length - query.length; ) {
        const index = folded.indexOf(query, cursor);
        if (index < 0) {
          break;
        }
        result.push([index, index + query.length]);
        cursor = index + query.length;
      }
      return result;
    }
    // 大小写转换可能改变字符串长度，例如 İ 转为 i + 组合点；建立原串下标映射。
    const starts: number[] = [];
    const ends: number[] = [];
    let offset = 0;
    for (const character of text) {
      const lower = character.toLowerCase();
      for (let index = 0; index < lower.length; index++) {
        starts.push(offset);
        ends.push(offset + character.length);
      }
      offset += character.length;
    }
    for (let cursor = 0; cursor <= folded.length - query.length; ) {
      const index = folded.indexOf(query, cursor);
      if (index < 0) {
        break;
      }
      result.push([starts[index], ends[index + query.length - 1]]);
      cursor = index + query.length;
    }
    return SearchHighlightPlugin.normalizeRanges(result);
  }

  release(): void {
    this.unregister?.();
    this.unregister = undefined;
    this.query = '';
    this.focus = null;
    this.focusRange = undefined;
    this.highlights.clear();
    this.highlightsNeedMapping = false;
    this.rangesCache.clear();
    this.refreshVisibleCells();
    this.table = undefined;
  }
}
