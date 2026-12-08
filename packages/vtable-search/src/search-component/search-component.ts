import type * as VTable from '@visactor/vtable';
import type { ITableAnimationOption } from '@visactor/vtable/src/ts-types';
import type { EasingType } from '@visactor/vtable/src/vrender';
import { isValid } from '@visactor/vutils';
type IVTable = VTable.ListTable | VTable.PivotTable | VTable.PivotChart;

export type QueryResultItem = {
  col?: number;
  row?: number;
  range?: VTable.TYPES.CellRange;
  value?: string;
  indexNumber?: number[];
  /** The table that owns this match. */
  table?: IVTable;
  /** A stable table instance identifier when the table exposes one. */
  tableId?: string;
  /** The owning master body row for a master-detail result. */
  parentRow?: number;
};

export type QueryResult = {
  queryStr: string;
  results: QueryResultItem[];
};

/** 异步搜索返回的数量只代表已保存命中；limited 不是全量总数。 */
export type AsyncSearchResult = QueryResult & {
  index: number;
  status: 'complete' | 'limited' | 'cancelled';
  scannedCells: number;
  totalCells?: number;
};

export type AsyncSearchOptions = {
  /** 按主表验证、按各表本地视图应用列号；子表不存在的列跳过，省略表示所有列。 */
  columns?: number[];
  /** 最多保存的命中单元格数，默认 1000，达到上限即停止扫描。 */
  maxResults?: number;
  /** 单个计算片段的时间预算，默认 8ms。 */
  timeSliceMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: { scannedCells: number; totalCells?: number; matchedCells: number }) => void;
};

export type SearchComponentOption = {
  table: IVTable;
  autoJump?: boolean;
  skipHeader?: boolean;
  /** 使用关键字插件时设为 none，跳过整格样式登记和刷新。 */
  highlightMode?: 'cell' | 'none';
  highlightCellStyle?: Partial<VTable.TYPES.CellStyle>;
  /**
   * @deprecated use focusHighlightCellStyle instead
   */
  focuseHighlightCellStyle?: Partial<VTable.TYPES.CellStyle>;
  focusHighlightCellStyle?: Partial<VTable.TYPES.CellStyle>;
  queryMethod?: (queryStr: string, value: string, option?: { col: number; row: number; table: IVTable }) => boolean;
  /** 限定列时自定义回调应尊重传入字段范围，节点身份仍保持不变。 */
  treeQueryMethod?: (queryStr: string, node: any, fieldsToSearch?: string[], option?: { table: IVTable }) => boolean;
  fieldsToSearch?: string[];
  scrollOption?: ITableAnimationOption;
  /**
   * 当开启时，搜索结果会自动滚动到视口范围内
   * @since 1.22.4
   */
  enableViewportScroll?: boolean;
  callback?: (queryResult: QueryResult, table: IVTable) => void;
};

const HighlightStyleId = '__search_component_highlight';
const FocusHighlightStyleId = '__search_component_focus';
const SearchStyleOverlayId = '__search_component_overlay';
const searchStyleIds = new Set([HighlightStyleId, FocusHighlightStyleId]);
type SearchCellPosition =
  | { col: number; row: number }
  | {
      range: VTable.TYPES.CellRange;
    };

type SearchTableEntry = {
  table: IVTable;
  parentRow?: number;
};

type SearchTableSnapshot = { data: number; view: number; rows: number; cols: number; tree: boolean };

const defaultHighlightCellStyle: Partial<VTable.TYPES.CellStyle> = {
  bgColor: 'rgba(255, 255, 0, 0.2)'
};

const defaultFocusHighlightCellStyle: Partial<VTable.TYPES.CellStyle> = {
  bgColor: 'rgba(255, 155, 0, 0.2)'
};

function defaultQueryMethod(queryStr: string, value: string) {
  return isValid(queryStr) && isValid(value) && value.toString().includes(queryStr);
}
function defaultTreeQueryMethod(queryStr: string, node: any, fieldsToSearch?: string[]) {
  if (!isValid(queryStr)) {
    return false;
  }

  // 如果没有传 fieldsToSearch，则用 node 的全部 key
  const searchFields = Array.isArray(fieldsToSearch) && fieldsToSearch.length > 0 ? fieldsToSearch : Object.keys(node);

  return searchFields.some(field => isValid(node?.[field]) && node[field].toString().includes(queryStr));
}
export class SearchComponent {
  table: IVTable;
  skipHeader: boolean;
  autoJump: boolean;
  highlightCellStyle: Partial<VTable.TYPES.CellStyle>;
  focuseHighlightCellStyle: Partial<VTable.TYPES.CellStyle>;
  focusHighlightCellStyle: Partial<VTable.TYPES.CellStyle>;
  queryMethod: (queryStr: string, value: string, option: { col: number; row: number; table: IVTable }) => boolean;
  treeQueryMethod: (queryStr: string, node: any, fieldsToSearch?: string[], option?: { table: IVTable }) => boolean;
  fieldsToSearch: string[];
  enableViewportScroll?: boolean;
  callback?: (queryResult: QueryResult, table: IVTable) => void;

  queryStr: string;
  queryResult: QueryResultItem[];

  currentIndex: number;
  isTree: boolean;
  treeIndex: number;
  scrollOption: ITableAnimationOption;
  private highlightMode: 'cell' | 'none';
  private searchGeneration = 0;
  private queryStateVersion = 0;
  private styleStateVersion = 0;
  private releaseState: 'active' | 'releasing' | 'released' = 'active';
  private lifecycleListeners: number[] = [];
  private resultDataRevision = 0;
  private resultViewRevision = 0;
  private pendingStyleRefreshes = new Map<string, { table: IVTable; position: SearchCellPosition }>();
  private styleRefreshDepth = 0;
  private flushingStyleRefreshes = false;
  private styleRefreshTimer: ReturnType<typeof setTimeout> | undefined;

  private lastSearchWasAsync = false;
  private resultSnapshots = new Map<IVTable, SearchTableSnapshot>();
  private scannedTreeColumns = new WeakMap<object, number>();

  private resultTableMap = new WeakMap<object, IVTable>();
  private resultTreeMap = new WeakMap<object, boolean>();
  private resultParentRowMap = new WeakMap<object, number>();
  private resultTables = new Set<IVTable>();
  private searchedTables = new Set<IVTable>();
  private tableIdMap = new WeakMap<object, string>();
  private usedTableIds = new Set<string>();
  private searchStylePositions = new WeakMap<object, Map<string, SearchCellPosition>>();
  private nextTableId = 1;

  constructor(option: SearchComponentOption) {
    this.table = option.table;
    this.autoJump = option.autoJump || false;
    this.skipHeader = option.skipHeader || false;
    this.highlightMode = option.highlightMode ?? 'cell';
    this.highlightCellStyle = option.highlightCellStyle || defaultHighlightCellStyle;
    this.focusHighlightCellStyle =
      // 兼容兜底处理，修复拼写错误的问题
      option.focusHighlightCellStyle || option.focuseHighlightCellStyle || defaultFocusHighlightCellStyle;
    this.queryMethod = option.queryMethod || defaultQueryMethod;
    this.treeQueryMethod = option.treeQueryMethod || defaultTreeQueryMethod;
    this.fieldsToSearch = option.fieldsToSearch || [];
    this.isTree = false;
    this.treeIndex = 0;
    this.callback = option.callback;
    this.scrollOption =
      option.scrollOption || ({ duration: 900, easing: 'quartIn' as EasingType } as ITableAnimationOption);
    this.enableViewportScroll = option.enableViewportScroll || false;
    this.queryStr = '';
    this.queryResult = [];
    this.currentIndex = -1;
    this.resultDataRevision = this.table.cellTextHighlightRevision ?? 0;
    this.resultViewRevision = this.table.cellTextHighlightViewRevision ?? 0;
    if (this.highlightMode === 'cell') {
      this.table.registerCustomCellStyle(HighlightStyleId, this.highlightCellStyle as any);
      this.table.registerCustomCellStyle(FocusHighlightStyleId, this.focusHighlightCellStyle as any);
    }
    // 数据或排序变化使旧坐标失效；统一撤回查询和搜索覆盖层，保留业务样式。
    if (typeof this.table.on === 'function') {
      for (const event of ['before_update_option', 'after_sort', 'change_cell_value', 'change_cell_values'] as const) {
        this.lifecycleListeners.push(
          this.table.on(event, () => {
            this.clear();
          })
        );
      }
    }
  }

  private getSearchTableEntries(): SearchTableEntry[] {
    if (!this.isTableAvailable(this.table) || this.isMasterTableReleasing()) {
      return [];
    }
    const entries: SearchTableEntry[] = [{ table: this.table }];
    const seenTables = new Set<IVTable>(entries.map(entry => entry.table));
    const subTableInstances = (this.table as any).internalProps?.subTableInstances;
    if (subTableInstances && typeof subTableInstances.forEach === 'function') {
      subTableInstances.forEach((subTable: IVTable, parentRow: number) => {
        if (subTable && !seenTables.has(subTable) && this.isTableAvailable(subTable)) {
          entries.push({ table: subTable, parentRow });
          seenTables.add(subTable);
        }
      });
    }
    return entries;
  }

  private getSearchTables(): IVTable[] {
    return this.getSearchTableEntries().map(entry => entry.table);
  }

  private isTableAvailable(table: IVTable | undefined): table is IVTable {
    return (
      !!table &&
      !this.table.isReleased &&
      !table.isReleased &&
      !this.isMasterTableReleasing() &&
      !this.isMasterTableReleasing(table) &&
      !!table.scenegraph
    );
  }

  private isMasterTableReleasing(table: IVTable = this.table): boolean {
    const internalProps = (table as any).internalProps;
    if (internalProps?._isReleasing !== true) {
      return false;
    }

    if (table !== this.table) {
      return true;
    }

    const pluginManager = (table as any).pluginManager;
    // 主表移除插件后可能保留释放标记，只在插件仍注册时采用该标记。
    return (
      typeof pluginManager?.getPluginByName === 'function' && !!pluginManager.getPluginByName('Master Detail Plugin')
    );
  }

  private getTableHierarchyType(table: IVTable): string | undefined {
    return (
      (table as any).rowHierarchyType ??
      (table as any).dataSource?.rowHierarchyType ??
      (table as any).options?.rowHierarchyType ??
      (table as any).internalProps?.layoutMap?.rowHierarchyType
    );
  }

  private isMasterDetailTable(table: IVTable = this.table): boolean {
    if ((table as any).options?.masterDetail === true || (table as any).internalProps?.masterDetail === true) {
      return true;
    }
    const pluginManager = (table as any).pluginManager;
    if (pluginManager?.getPluginByName?.('Master Detail Plugin')) {
      return true;
    }
    const subTableInstances = (table as any).internalProps?.subTableInstances;
    if (!subTableInstances || typeof subTableInstances.forEach !== 'function') {
      return false;
    }
    if (typeof subTableInstances.size === 'number' && subTableInstances.size > 0) {
      return true;
    }
    if (
      this.getTableHierarchyType(table) === 'grid' &&
      (typeof (table as any).getSubTableByRowIndex === 'function' ||
        typeof (table as any).getAllSubTableInstances === 'function')
    ) {
      return true;
    }
    return (
      typeof (table as any).getSubTableByRowIndex === 'function' ||
      typeof (table as any).getAllSubTableInstances === 'function'
    );
  }

  private isTreeTable(table: IVTable): boolean {
    // 分组节点由当前视图派生，重新分组会改变路径，必须按可见坐标校验版本。
    if (
      (table as any).internalProps?.groupBy ||
      Array.isArray((table as any).internalProps?.dataConfig?.groupByRules)
    ) {
      return false;
    }
    if (table.isPivotTable?.()) {
      return false;
    }
    if (this.isMasterDetailTable(table)) {
      return false;
    }
    const hierarchyType = this.getTableHierarchyType(table);
    if (hierarchyType) {
      return hierarchyType === 'tree' || hierarchyType === 'grid-tree';
    }
    return !!(table as any).options?.columns?.some((item: any) => item?.tree);
  }

  private getResultTable(resultItem: QueryResultItem): IVTable | undefined {
    const table = resultItem.table ?? this.resultTableMap.get(resultItem as object);
    if (table) {
      return this.isTableAvailable(table) ? table : undefined;
    }
    return this.isTableAvailable(this.table) ? this.table : undefined;
  }

  private getResultParentRow(resultItem: QueryResultItem): number | undefined {
    if (typeof resultItem.parentRow === 'number') {
      return resultItem.parentRow;
    }
    return this.resultParentRowMap.get(resultItem as object);
  }

  private getResultTables(): IVTable[] {
    const activeTables = new Set<IVTable>(this.getSearchTables());
    activeTables.add(this.table);
    const tables = new Set<IVTable>();
    activeTables.forEach(table => {
      if (this.isTableAvailable(table)) {
        tables.add(table);
      }
    });
    this.resultTables.forEach(table => {
      if (this.isTableAvailable(table)) {
        tables.add(table);
      }
    });
    return Array.from(tables);
  }

  private getActiveSearchTableSet(): Set<IVTable> {
    const activeTables = new Set<IVTable>(this.getSearchTables());
    activeTables.add(this.table);
    return activeTables;
  }

  private isResultAvailable(resultItem: QueryResultItem, activeTables?: Set<IVTable>): boolean {
    const table = this.getResultTable(resultItem);
    const tables = activeTables || this.getActiveSearchTableSet();
    return !!table && tables.has(table) && this.isTableAvailable(table);
  }

  private pruneUnavailableResults(direction: -1 | 0 | 1 = 0): void {
    if (!this.queryResult?.length) {
      return;
    }
    const activeTables = this.getActiveSearchTableSet();
    let hasUnavailableTable = false;
    for (const table of this.resultTables) {
      if (!activeTables.has(table) || !this.isTableAvailable(table)) {
        hasUnavailableTable = true;
        break;
      }
    }
    if (!hasUnavailableTable) {
      return;
    }

    const previousIndex = this.currentIndex;
    const currentResult = previousIndex >= 0 ? this.queryResult[previousIndex] : undefined;
    const availableResults: QueryResultItem[] = [];
    let availableBeforeCurrent = 0;
    for (let index = 0; index < this.queryResult.length; index++) {
      const resultItem = this.queryResult[index];
      if (this.isResultAvailable(resultItem, activeTables)) {
        availableResults.push(resultItem);
        if (index < previousIndex) {
          availableBeforeCurrent++;
        }
      }
    }
    if (availableResults.length === this.queryResult.length) {
      return;
    }
    this.queryResult = availableResults;
    if (!this.queryResult.length) {
      this.currentIndex = -1;
    } else if (currentResult) {
      const currentResultIndex = this.queryResult.indexOf(currentResult);
      if (currentResultIndex >= 0) {
        this.currentIndex = currentResultIndex;
      } else if (direction > 0) {
        this.currentIndex = availableBeforeCurrent - 1;
      } else if (direction < 0) {
        this.currentIndex = availableBeforeCurrent;
      } else {
        this.currentIndex = Math.min(availableBeforeCurrent, this.queryResult.length - 1);
      }
    } else if (this.currentIndex >= this.queryResult.length) {
      this.currentIndex = this.queryResult.length - 1;
    }
    this.resultTables = new Set<IVTable>();
    for (const resultItem of this.queryResult) {
      const table = this.getResultTable(resultItem);
      if (table) {
        this.resultTables.add(table);
      }
    }
  }

  private isTreeResult(resultItem: QueryResultItem): boolean {
    return this.resultTreeMap.get(resultItem as object) ?? Array.isArray(resultItem.indexNumber);
  }

  private getTableId(table: IVTable): string {
    const existingId = this.tableIdMap.get(table as object);
    if (existingId) {
      return existingId;
    }
    const explicitId = (table as any).id;
    const baseId = typeof explicitId === 'string' && explicitId ? explicitId : 'search-table';
    let tableId = baseId;
    while (this.usedTableIds.has(tableId)) {
      tableId = `${baseId}-${this.nextTableId++}`;
    }
    this.tableIdMap.set(table as object, tableId);
    this.usedTableIds.add(tableId);
    return tableId;
  }

  private addQueryResult(
    resultItem: QueryResultItem,
    table: IVTable,
    isTree = false,
    parentRow?: number,
    results: QueryResultItem[] = this.queryResult
  ): void {
    resultItem.table = table;
    resultItem.tableId = this.getTableId(table);
    if (typeof parentRow === 'number') {
      resultItem.parentRow = parentRow;
      this.resultParentRowMap.set(resultItem as object, parentRow);
    }
    results.push(resultItem);
    this.resultTableMap.set(resultItem as object, table);
    this.resultTreeMap.set(resultItem as object, isTree);
    if (results === this.queryResult) {
      this.resultTables.add(table);
    }
  }

  private getResultCellPosition(resultItem: QueryResultItem): SearchCellPosition | undefined {
    if (this.isTreeResult(resultItem)) {
      return this.getVisibleTreeCell(resultItem);
    }
    if (resultItem.range) {
      return {
        range: resultItem.range
      };
    }
    if (typeof resultItem.col === 'number' && typeof resultItem.row === 'number') {
      return {
        col: resultItem.col,
        row: resultItem.row
      };
    }
    return undefined;
  }

  private getResultCell(resultItem: QueryResultItem): { col: number; row: number } | undefined {
    const position = this.getResultCellPosition(resultItem);
    if (!position) {
      return undefined;
    }
    return 'range' in position ? position.range.start : position;
  }

  private getCellPositionRange(position: any): VTable.TYPES.CellRange | undefined {
    if (position?.range) {
      return position.range;
    }
    if (typeof position?.col === 'number' && typeof position?.row === 'number') {
      return {
        start: { col: position.col, row: position.row },
        end: { col: position.col, row: position.row }
      };
    }
    return undefined;
  }

  private getCellPositionKey(position: any): string | undefined {
    const range = this.getCellPositionRange(position);
    if (!range) {
      return undefined;
    }
    return `${range.start.col}:${range.start.row}:${range.end.col}:${range.end.row}`;
  }

  private ownsStyleUpdate(table: IVTable, generation: number, dataRevision: number): boolean {
    return (
      this.releaseState !== 'released' &&
      this.isTableAvailable(table) &&
      generation === this.searchGeneration &&
      dataRevision === (table.cellTextHighlightRevision ?? 0)
    );
  }

  private queueStyleRefresh(table: IVTable, position: SearchCellPosition): void {
    const key = this.getCellPositionKey(position);
    if (key) {
      this.pendingStyleRefreshes.set(`${this.getTableId(table)}|${key}`, { table, position });
    }
  }

  private refreshStyledPosition(
    table: IVTable,
    position: SearchCellPosition,
    generation: number,
    dataRevision: number
  ): boolean {
    if (!this.ownsStyleUpdate(table, generation, dataRevision)) {
      this.flushPendingStyleRefreshes();
      return false;
    }
    const range = this.getCellPositionRange(position);
    if (!range) {
      return true;
    }
    const styleVersion = this.styleStateVersion;
    this.styleRefreshDepth++;
    try {
      const plugin = table.customCellStylePlugin as any;
      if (typeof plugin?.refreshCustomCellStyleRange === 'function') {
        plugin.refreshCustomCellStyleRange(position, true);
      } else {
        refresh: for (
          let col = Math.max(0, range.start.col);
          col <= Math.min(table.colCount - 1, range.end.col);
          col++
        ) {
          for (let row = Math.max(0, range.start.row); row <= Math.min(table.rowCount - 1, range.end.row); row++) {
            table.scenegraph.updateCellContent(col, row, true);
            if (!this.ownsStyleUpdate(table, generation, dataRevision)) {
              break refresh;
            }
          }
        }
      }
    } catch (error) {
      if (!table.isReleased) {
        throw error;
      }
    } finally {
      this.styleRefreshDepth--;
    }
    if (this.releaseState === 'released') {
      this.pendingStyleRefreshes.clear();
      return false;
    }
    if (!this.isTableAvailable(table)) {
      this.flushPendingStyleRefreshes();
      return false;
    }
    if (!this.ownsStyleUpdate(table, generation, dataRevision)) {
      if (styleVersion !== this.styleStateVersion || dataRevision !== (table.cellTextHighlightRevision ?? 0)) {
        this.queueStyleRefresh(table, position);
      }
      this.flushPendingStyleRefreshes();
      return false;
    }
    return true;
  }

  private deferStyleRefreshes(): void {
    if (this.releaseState !== 'active' || this.styleRefreshTimer !== undefined) {
      return;
    }
    this.styleRefreshTimer = setTimeout(() => {
      this.styleRefreshTimer = undefined;
      if (this.releaseState === 'active') {
        this.flushPendingStyleRefreshes();
      }
    }, 0);
  }

  private isReleaseComplete(): boolean {
    return this.releaseState === 'released';
  }

  private flushPendingStyleRefreshes(): void {
    if (this.isReleaseComplete()) {
      this.pendingStyleRefreshes.clear();
      return;
    }
    if (this.styleRefreshDepth || this.flushingStyleRefreshes) {
      return;
    }
    this.flushingStyleRefreshes = true;
    const attempts = new Map<string, number>();
    const refreshed = new Set<IVTable>();
    try {
      while (this.pendingStyleRefreshes.size) {
        const [key, item] = this.pendingStyleRefreshes.entries().next().value;
        if (!this.isTableAvailable(item.table)) {
          this.pendingStyleRefreshes.delete(key);
          continue;
        }
        const count = attempts.get(key) ?? 0;
        if (count >= 2) {
          this.deferStyleRefreshes();
          break;
        }
        attempts.set(key, count + 1);
        this.pendingStyleRefreshes.delete(key);
        refreshed.add(item.table);
        this.refreshStyledPosition(
          item.table,
          item.position,
          this.searchGeneration,
          item.table.cellTextHighlightRevision ?? 0
        );
      }
      if (!this.isReleaseComplete()) {
        refreshed.forEach(table => {
          if (this.isTableAvailable(table)) {
            table.scenegraph.updateNextFrame();
          }
        });
      }
    } finally {
      this.flushingStyleRefreshes = false;
    }
  }

  private refreshCellStyle(table: IVTable, position: SearchCellPosition): boolean {
    return this.refreshStyledPosition(table, position, this.searchGeneration, table.cellTextHighlightRevision ?? 0);
  }

  private arrangeSearchCellStyle(table: IVTable, position: SearchCellPosition, customStyleId: string): void {
    this.styleStateVersion++;
    const plugin = (table as any).customCellStylePlugin;
    const positionKey = this.getCellPositionKey(position);
    if (plugin && positionKey && typeof plugin.setCustomCellStyleOverlay === 'function') {
      plugin.setCustomCellStyleOverlay(SearchStyleOverlayId, position, customStyleId);
      let positions = this.searchStylePositions.get(table as object);
      if (!positions) {
        positions = new Map();
        this.searchStylePositions.set(table as object, positions);
      }
      positions.set(positionKey, position);
      return;
    }

    const arrangements = plugin?.customCellStyleArrangement;
    if (plugin && Array.isArray(arrangements) && positionKey) {
      const existing = arrangements.find(
        item => searchStyleIds.has(item?.customStyleId) && this.getCellPositionKey(item.cellPosition) === positionKey
      );
      if (existing && (existing.customStyleId == null || searchStyleIds.has(existing.customStyleId))) {
        existing.customStyleId = customStyleId;
        return;
      }
      if (typeof plugin.addCustomCellStyleArrangement === 'function') {
        plugin.addCustomCellStyleArrangement(position as any, customStyleId);
        return;
      }
      arrangements.push({ cellPosition: position, customStyleId });
      return;
    }
    const arrange = (table as any).arrangeCustomCellStyle;
    if (typeof arrange === 'function') {
      arrange.call(table, position as any, customStyleId as any, true);
    } else if (typeof plugin?.arrangeCustomCellStyle === 'function') {
      plugin.arrangeCustomCellStyle(position as any, customStyleId as any, true);
    }
  }

  private clearSearchCellStyleAtPosition(table: IVTable, position: SearchCellPosition): void {
    const plugin = (table as any).customCellStylePlugin;
    const positionKey = this.getCellPositionKey(position);
    if (plugin && positionKey && typeof plugin.setCustomCellStyleOverlay === 'function') {
      this.styleStateVersion++;
      plugin.setCustomCellStyleOverlay(SearchStyleOverlayId, position, undefined);
      this.searchStylePositions.get(table as object)?.delete(positionKey);
      return;
    }

    const arrangements = plugin?.customCellStyleArrangement;
    if (!Array.isArray(arrangements) || !positionKey) {
      return;
    }
    for (const item of arrangements) {
      if (searchStyleIds.has(item?.customStyleId) && this.getCellPositionKey(item.cellPosition) === positionKey) {
        this.styleStateVersion++;
        item.customStyleId = null;
      }
    }
  }

  private clearSearchCellStyles(table: IVTable): Map<string, SearchCellPosition> {
    const plugin = (table as any).customCellStylePlugin;
    const positionsToRefresh = new Map<string, SearchCellPosition>();
    const overlayPositions = this.searchStylePositions.get(table as object);
    if (plugin && overlayPositions && typeof plugin.clearCustomCellStyleOverlay === 'function') {
      overlayPositions.forEach((position, key) => positionsToRefresh.set(key, position));
      if (overlayPositions.size) {
        this.styleStateVersion++;
      }
      plugin.clearCustomCellStyleOverlay(SearchStyleOverlayId);
      this.searchStylePositions.delete(table as object);
      return positionsToRefresh;
    }

    const arrangements = plugin?.customCellStyleArrangement;
    if (!Array.isArray(arrangements)) {
      return positionsToRefresh;
    }
    const retainedArrangements: any[] = [];
    let hasSearchArrangement = false;
    for (const item of arrangements) {
      if (!searchStyleIds.has(item?.customStyleId)) {
        retainedArrangements.push(item);
        continue;
      }
      hasSearchArrangement = true;
      const position = item.cellPosition as SearchCellPosition;
      const key = this.getCellPositionKey(position);
      if (key) {
        positionsToRefresh.set(key, position);
      }
    }
    if (!hasSearchArrangement) {
      return positionsToRefresh;
    }

    this.styleStateVersion++;
    arrangements.splice(0, arrangements.length, ...retainedArrangements);
    plugin?._rebuildCustomCellStyleArrangementIndex?.call(plugin);
    return positionsToRefresh;
  }

  private setSearchCellStyle(resultItem: QueryResultItem, customStyleId: string | undefined = HighlightStyleId): void {
    const table = this.getResultTable(resultItem);
    if (!this.isTableAvailable(table)) {
      return;
    }
    const position = this.getResultCellPosition(resultItem);
    if (!position) {
      return;
    }
    const plugin = (table as any).customCellStylePlugin;
    if (!plugin) {
      return;
    }
    if (customStyleId) {
      this.arrangeSearchCellStyle(table, position, customStyleId);
    } else {
      this.clearSearchCellStyleAtPosition(table, position);
    }
    if (this.refreshCellStyle(table, position) && this.releaseState === 'active' && this.isTableAvailable(table)) {
      table.scenegraph.updateNextFrame();
    }
  }

  private captureTableSnapshots(entries: SearchTableEntry[]): Map<IVTable, SearchTableSnapshot> {
    return new Map(
      entries.map(({ table }) => [
        table,
        {
          data: table.cellTextHighlightRevision ?? 0,
          view: table.cellTextHighlightViewRevision ?? 0,
          rows: table.rowCount,
          cols: table.colCount,
          tree: this.isTreeTable(table)
        }
      ])
    );
  }

  private tablesUnchanged(snapshots: Map<IVTable, SearchTableSnapshot>): boolean {
    for (const [table, snapshot] of snapshots) {
      if (
        !this.isTableAvailable(table) ||
        (table.cellTextHighlightRevision ?? 0) !== snapshot.data ||
        table.colCount !== snapshot.cols ||
        (!snapshot.tree &&
          ((table.cellTextHighlightViewRevision ?? 0) !== snapshot.view || table.rowCount !== snapshot.rows))
      ) {
        return false;
      }
    }
    return true;
  }

  private publishResults(results: QueryResultItem[], snapshots: Map<IVTable, SearchTableSnapshot>): void {
    this.queryResult = this.sortMasterDetailResultsByVisualOrder(results);
    this.resultTables = new Set(this.queryResult.map(item => item.table ?? this.table));
    this.resultSnapshots = snapshots;
  }

  private searchTable(
    table: IVTable,
    parentRow?: number,
    query = this.queryStr,
    results: QueryResultItem[] = this.queryResult,
    ownsQuery = () => this.releaseState === 'active'
  ): boolean {
    if (this.isTreeTable(table)) {
      return this.searchTreeTable(table, parentRow, query, results, ownsQuery);
    }
    const seenPositions = new Set<string>();
    const rowCount = typeof table.rowCount === 'number' ? table.rowCount : 0;
    const colCount = typeof table.colCount === 'number' ? table.colCount : 0;
    for (let row = 0; row < rowCount; row++) {
      for (let col = 0; col < colCount; col++) {
        if (!ownsQuery()) {
          return false;
        }
        if (this.skipHeader && table.isHeader(col, row)) {
          continue;
        }
        const value = table.getCellValue(col, row);
        if (!ownsQuery()) {
          return false;
        }
        const matched = this.queryMethod(query, value, { col, row, table });
        if (!ownsQuery()) {
          return false;
        }
        if (!matched) {
          continue;
        }
        const mergeCell = table.getCellRange(col, row);
        if (!ownsQuery()) {
          return false;
        }
        const isMerged = mergeCell.start.col !== mergeCell.end.col || mergeCell.start.row !== mergeCell.end.row;
        const position = isMerged ? { range: mergeCell } : { col, row };
        const key = this.getCellPositionKey(position);
        if (key && seenPositions.has(key)) {
          continue;
        }
        if (key) {
          seenPositions.add(key);
        }
        this.addQueryResult(
          isMerged
            ? { col: mergeCell.start.col, row: mergeCell.start.row, range: mergeCell, value }
            : { col, row, value },
          table,
          false,
          parentRow,
          results
        );
      }
    }
    return ownsQuery();
  }

  private getTableRecords(table: IVTable): any[] {
    const records =
      (table as any).records ?? (table as any).dataSource?.records ?? (table as any).internalProps?.records;
    return Array.isArray(records) ? records : [];
  }

  private searchTreeTable(
    table: IVTable,
    parentRow?: number,
    query = this.queryStr,
    results: QueryResultItem[] = this.queryResult,
    ownsQuery = () => this.releaseState === 'active'
  ): boolean {
    const treeCol = this.getTreeCol(table);
    const childrenKey = (table as any).options?.childrenKey || 'children';
    const seen = new Set<string>();
    const add = (path: number[], col: number, value?: unknown) => {
      const key = `${path.join('.')}:${col}`;
      if (seen.has(key)) {
        return;
      }
      const text = isValid(value) ? value?.toString?.() ?? String(value) : undefined;
      if (!ownsQuery()) {
        return;
      }
      seen.add(key);
      this.addQueryResult({ indexNumber: path, col, value: text }, table, true, parentRow, results);
    };
    const walk = (nodes: any[], path: number[]): boolean => {
      for (let index = 0; index < nodes.length; index++) {
        if (!ownsQuery()) {
          return false;
        }
        const node = nodes[index];
        if (!node || typeof node !== 'object') {
          continue;
        }
        const currentPath = [...path, index];
        const fields = this.fieldsToSearch.length ? this.fieldsToSearch : Object.keys(node);
        let hit = false;
        for (const field of fields) {
          const value = node[field];
          if (!ownsQuery()) {
            return false;
          }
          if (!isValid(value)) {
            continue;
          }
          const col = this.getHeaderCellAddressByField(table, field)?.col ?? treeCol;
          const matched = this.queryMethod(query, value, { col, row: 0, table });
          if (!ownsQuery()) {
            return false;
          }
          if (matched) {
            hit = true;
            add(currentPath, col, value);
          }
          if (!ownsQuery()) {
            return false;
          }
        }
        if (!hit) {
          const matched = this.treeQueryMethod(query, node, this.fieldsToSearch, { table });
          if (!ownsQuery()) {
            return false;
          }
          if (matched) {
            add(currentPath, treeCol);
          }
        }
        if (!ownsQuery()) {
          return false;
        }
        const children = node[childrenKey];
        if (!ownsQuery()) {
          return false;
        }
        if (Array.isArray(children) && !walk(children, currentPath)) {
          return false;
        }
      }
      return ownsQuery();
    };
    return walk(this.getTableRecords(table), []);
  }

  private getHeaderOffset(table: IVTable): number {
    const configuredOffset = (table as any).columnHeaderLevelCount;
    if (typeof configuredOffset === 'number' && configuredOffset >= 0) {
      return configuredOffset;
    }
    let offset = 0;
    const rowCount = typeof (table as any).rowCount === 'number' ? (table as any).rowCount : Number.MAX_SAFE_INTEGER;
    while (offset < rowCount && table.isHeader(0, offset)) {
      offset++;
    }
    return offset;
  }

  private getHeaderCellAddressByField(table: IVTable, field: string): { col: number; row: number } | undefined {
    const layoutMap = (table as any).internalProps?.layoutMap;
    const address = layoutMap?.getHeaderCellAddressByField?.(field);
    if (address && typeof address.col === 'number') {
      return address;
    }

    let leafCol = 0;
    let found: { col: number; row: number } | undefined;
    const visitColumns = (columns: any[], depth: number) => {
      columns.forEach(column => {
        if (found) {
          return;
        }
        if (Array.isArray(column?.columns) && column.columns.length > 0) {
          visitColumns(column.columns, depth + 1);
        } else {
          if (column?.field === field) {
            found = { col: leafCol, row: depth };
          }
          leafCol++;
        }
      });
    };
    const columns = (table as any).options?.columns;
    if (Array.isArray(columns)) {
      visitColumns(columns, 0);
    }
    return found;
  }

  private getTreeCol(table: IVTable): number {
    const columns = (table as any)?.options?.columns;
    let treeColumn: any;
    let leafCol = 0;
    let treeLeafCol = 0;
    const visitColumns = (items: any[]) => {
      items.forEach(item => {
        if (Array.isArray(item?.columns) && item.columns.length > 0) {
          visitColumns(item.columns);
        } else {
          if (!treeColumn && item?.tree) {
            treeColumn = item;
            treeLeafCol = leafCol;
          }
          leafCol++;
        }
      });
    };
    if (Array.isArray(columns)) {
      visitColumns(columns);
    }
    const field = treeColumn?.field;
    if (typeof field === 'string' && field) {
      const address = this.getHeaderCellAddressByField(table, field);
      if (address && typeof address.col === 'number') {
        return address.col;
      }
    }
    return treeColumn ? treeLeafCol : 0;
  }

  private getVisibleTreeCell(resultItem: QueryResultItem): { col: number; row: number } | undefined {
    if (!resultItem.indexNumber) {
      return undefined;
    }
    const table = this.getResultTable(resultItem);
    if (!table) {
      return undefined;
    }
    const rawIndex = this.getBodyRowIndexByRecordIndex(resultItem.indexNumber, table);
    if (rawIndex < 0) {
      return undefined;
    }
    return {
      col: typeof resultItem.col === 'number' ? resultItem.col : this.getTreeCol(table),
      row: rawIndex + this.getHeaderOffset(table)
    };
  }

  private clearRenderedCellStyles(table: IVTable, generation: number, revision: number): boolean {
    if (!this.ownsStyleUpdate(table, generation, revision)) {
      return false;
    }
    const positions = this.clearSearchCellStyles(table);
    positions.forEach(position => this.queueStyleRefresh(table, position));
    while (this.pendingStyleRefreshes.size) {
      if (!this.ownsStyleUpdate(table, generation, revision)) {
        this.flushPendingStyleRefreshes();
        return false;
      }
      const [key, item] = this.pendingStyleRefreshes.entries().next().value;
      this.pendingStyleRefreshes.delete(key);
      if (!this.isTableAvailable(item.table)) {
        continue;
      }
      if (
        !this.refreshStyledPosition(item.table, item.position, generation, item.table.cellTextHighlightRevision ?? 0)
      ) {
        return false;
      }
    }
    return this.ownsStyleUpdate(table, generation, revision);
  }

  private sortMasterDetailResultsByVisualOrder(results: QueryResultItem[] = this.queryResult): QueryResultItem[] {
    if (!this.isMasterDetailTable() || results.length < 2) {
      return results;
    }
    const headerOffset = this.getHeaderOffset(this.table);
    const sorted = results
      .map((result, index) => {
        const table = this.getResultTable(result);
        const isMasterResult = table === this.table;
        const cell = isMasterResult ? this.getResultCell(result) : undefined;
        const parentRow = isMasterResult ? (cell?.row ?? headerOffset) - headerOffset : this.getResultParentRow(result);
        return {
          result,
          index,
          parentRow: typeof parentRow === 'number' ? parentRow : Number.MAX_SAFE_INTEGER,
          tableOrder: isMasterResult ? 0 : 1
        };
      })
      .sort((a, b) => a.parentRow - b.parentRow || a.tableOrder - b.tableOrder || a.index - b.index)
      .map(item => item.result);
    if (results === this.queryResult) {
      this.queryResult = sorted;
    }
    return sorted;
  }

  private syncNewSearchTables(): void {
    // 异步查询保持启动时的表集合，不让同步导航退化为无界扫描。
    if (this.lastSearchWasAsync || !this.queryStr || !this.isMasterDetailTable()) {
      return;
    }
    const entries = this.getSearchTableEntries().filter(entry => !this.searchedTables.has(entry.table));
    if (!entries.length) {
      return;
    }
    const generation = this.searchGeneration;
    const snapshots = this.captureTableSnapshots(entries);
    const owns = () =>
      this.releaseState === 'active' &&
      generation === this.searchGeneration &&
      !this.hasStaleResults() &&
      this.tablesUnchanged(snapshots);
    const current = this.currentIndex >= 0 ? this.queryResult[this.currentIndex] : undefined;
    const results = [...this.queryResult];
    for (const entry of entries) {
      if (!this.searchTable(entry.table, entry.parentRow, this.queryStr, results, owns)) {
        return;
      }
    }
    if (!owns()) {
      return;
    }
    // 全批成功后才登记已扫描表，失效的子表仍可由后续导航重新发现。
    entries.forEach(entry => this.searchedTables.add(entry.table));
    for (const [table, snapshot] of snapshots) {
      this.resultSnapshots.set(table, snapshot);
    }
    if (results.length === this.queryResult.length) {
      return;
    }
    this.publishResults(results, this.resultSnapshots);
    this.currentIndex = current ? this.queryResult.indexOf(current) : -1;
    this.updateCellStyle();
    if (!owns()) {
      return;
    }
    this.callback?.({ queryStr: this.queryStr, results: this.queryResult }, this.table);
  }

  search(str: string) {
    if (this.releaseState !== 'active' || this.table.isReleased) {
      return { index: 0, results: [] };
    }
    const generation = this.searchGeneration + 1;
    const entries = this.getSearchTableEntries();
    const snapshots = this.captureTableSnapshots(entries);
    this.clear();
    const owns = () =>
      this.releaseState === 'active' && generation === this.searchGeneration && this.tablesUnchanged(snapshots);
    if (!owns()) {
      return { index: 0, results: [] };
    }
    const stateVersion = this.queryStateVersion;
    const cancelled = (): { index: number; results: QueryResultItem[] } => {
      if (this.releaseState === 'active' && this.queryStateVersion === stateVersion) {
        this.queryStr = '';
        this.queryResult = [];
        this.currentIndex = -1;
        this.updateCellStyle(false);
      }
      return { index: 0, results: [] };
    };
    this.queryStr = str;
    if (!str) {
      return { index: 0, results: this.queryResult };
    }
    this.isTree = this.isTreeTable(this.table);
    this.treeIndex = this.isTree ? this.getTreeCol(this.table) : 0;
    const results: QueryResultItem[] = [];
    for (const entry of entries) {
      this.searchedTables.add(entry.table);
      if (!this.searchTable(entry.table, entry.parentRow, str, results, owns)) {
        return cancelled();
      }
    }
    if (!owns()) {
      return cancelled();
    }
    this.publishResults(results, snapshots);
    if (this.isTree) {
      this.currentIndex = this.queryResult.length && this.isTreeResult(this.queryResult[0]) ? 0 : -1;
      if (this.currentIndex === 0) {
        this.jumpToResult(this.queryResult[0]);
      }
      if (!owns()) {
        return cancelled();
      }
      this.callback?.({ queryStr: str, results: this.queryResult }, this.table);
      if (!owns()) {
        return cancelled();
      }
      this.updateCellStyle();
    } else {
      this.updateCellStyle();
      if (!owns()) {
        return cancelled();
      }
      this.callback?.({ queryStr: str, results: this.queryResult }, this.table);
    }
    if (!owns()) {
      return cancelled();
    }
    if (this.autoJump && (!this.isTree || this.currentIndex === -1) && this.queryResult.length) {
      const result = this.next();
      return owns() ? result : cancelled();
    }
    return { index: this.currentIndex >= 0 ? this.currentIndex : 0, results: this.queryResult };
  }

  /** 取消计算代次；旧任务恢复时不能提交或覆盖新查询。 */
  cancelSearch(): void {
    this.searchGeneration++;
  }

  release(): void {
    if (this.releaseState !== 'active') {
      return;
    }
    // 先关闭查询入口，清理样式触发的业务重入不能复活控制器。
    this.releaseState = 'releasing';
    this.callback = undefined;
    try {
      this.clear();
    } finally {
      this.releaseState = 'released';
      if (this.styleRefreshTimer !== undefined) {
        clearTimeout(this.styleRefreshTimer);
        this.styleRefreshTimer = undefined;
      }
      this.pendingStyleRefreshes.clear();
      this.lifecycleListeners.forEach(id => this.table.off(id));
      this.lifecycleListeners = [];
    }
  }

  private yieldToMain(): Promise<void> {
    if (typeof MessageChannel === 'undefined') {
      return new Promise(resolve => setTimeout(resolve, 0));
    }
    // 连续嵌套 setTimeout 会被浏览器钳制到至少 4ms；消息任务避免累计空等。
    return new Promise(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }

  /**
   * 分片搜索启动时已存在的主表和子表，结果数上限及时间片由所有表共享。
   * 新展开的子表需重新搜索；同步 next/prev 不会补做无界扫描。
   */
  async searchAsync(str: string, options: AsyncSearchOptions = {}): Promise<AsyncSearchResult> {
    if (this.releaseState !== 'active' || this.table.isReleased) {
      return { queryStr: str, results: [], index: -1, status: 'cancelled', scannedCells: 0 };
    }
    const maxResults = options.maxResults ?? 1000;
    const timeSliceMs = options.timeSliceMs ?? 8;
    if (!Number.isSafeInteger(maxResults) || maxResults < 1) {
      throw new RangeError('maxResults 必须是正安全整数');
    }
    if (!Number.isFinite(timeSliceMs) || timeSliceMs <= 0 || timeSliceMs > 50) {
      throw new RangeError('timeSliceMs 必须在 0 到 50ms 之间');
    }
    const columns = options.columns === undefined ? undefined : [...new Set(options.columns)];
    if (columns?.some(col => !Number.isInteger(col) || col < 0 || col >= this.table.colCount)) {
      throw new RangeError('搜索列号超出当前表格范围');
    }
    const generation = this.searchGeneration + 1;
    const entries = this.getSearchTableEntries();
    const snapshots = this.captureTableSnapshots(entries);
    const plans = entries.map(entry => ({
      ...entry,
      snapshot: snapshots.get(entry.table)!,
      columns: columns?.filter(col => col < entry.table.colCount)
    }));
    this.clear();
    const stateVersion = this.queryStateVersion;
    let results: QueryResultItem[] = [];
    const seen = new Set<string>();
    const totalCells = plans.some(plan => plan.snapshot.tree)
      ? undefined
      : plans.reduce((total, plan) => total + plan.snapshot.rows * (plan.columns?.length ?? plan.snapshot.cols), 0);
    let scannedCells = 0;
    let visitedCandidates = 0;
    const cancelled = () =>
      this.releaseState !== 'active' ||
      generation !== this.searchGeneration ||
      options.signal?.aborted ||
      !this.tablesUnchanged(snapshots) ||
      !snapshotTablesPresent();
    const snapshotTablesPresent = () => {
      if (plans.length < 2) {
        return true;
      }
      const active = this.getActiveSearchTableSet();
      return plans.every(plan => active.has(plan.table));
    };
    const snapshot = (status: AsyncSearchResult['status']): AsyncSearchResult => ({
      queryStr: str,
      results,
      index: results.length ? 0 : -1,
      status,
      scannedCells,
      totalCells
    });
    const finishCancelled = () => {
      if (this.queryStateVersion === stateVersion && this.releaseState === 'active') {
        this.queryStr = '';
        this.queryResult = [];
        this.currentIndex = -1;
        this.resultDataRevision = this.table.cellTextHighlightRevision ?? 0;
        this.resultViewRevision = this.table.cellTextHighlightViewRevision ?? 0;
        this.updateCellStyle(false);
      }
      return snapshot('cancelled');
    };
    if (generation !== this.searchGeneration) {
      return snapshot('cancelled');
    }
    this.lastSearchWasAsync = true;
    if (!str || columns?.length === 0) {
      return snapshot('complete');
    }
    if (cancelled()) {
      return snapshot('cancelled');
    }
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (cancelled()) {
      return snapshot('cancelled');
    }
    let sliceStart = Date.now();
    let status: AsyncSearchResult['status'] = 'complete';
    scan: for (let tableIndex = 0; tableIndex < plans.length; tableIndex++) {
      const plan = plans[tableIndex];
      const { table, parentRow } = plan;
      const isTree = plan.snapshot.tree;
      const ownsCurrent = () =>
        this.releaseState === 'active' &&
        generation === this.searchGeneration &&
        !table.isReleased &&
        (table.cellTextHighlightRevision ?? 0) === plan.snapshot.data;
      const candidates = isTree ? this.asyncTreeCandidates(plan.columns, table) : undefined;
      const columnCount = plan.columns?.length ?? plan.snapshot.cols;
      let flatRow = 0;
      let flatColumn = 0;
      let lastMatchedNode: string | undefined;
      while (true) {
        if ((visitedCandidates & 127) === 0 && cancelled()) {
          return snapshot('cancelled');
        }
        let col: number;
        let row: number;
        let value: unknown;
        let indexNumber: number[] | undefined;
        let node: any;
        let fields: string[] | undefined;
        let skip = false;
        if (candidates) {
          const next = candidates.next();
          if (next.done) {
            break;
          }
          ({ col, row, value, indexNumber, node, fields, skip = false } = next.value);
        } else {
          if (flatRow >= plan.snapshot.rows || !columnCount) {
            break;
          }
          col = plan.columns?.[flatColumn] ?? flatColumn;
          row = flatRow;
          value = table.getCellValue(col, row);
          if (++flatColumn >= columnCount) {
            flatColumn = 0;
            flatRow++;
          }
        }
        if (!ownsCurrent()) {
          return snapshot('cancelled');
        }
        visitedCandidates++;
        if (!skip) {
          scannedCells++;
          const nodeKey = indexNumber?.join('.');
          const matched = node
            ? lastMatchedNode !== nodeKey &&
              (fields === undefined || fields.length > 0 || this.treeQueryMethod !== defaultTreeQueryMethod) &&
              this.treeQueryMethod(str, node, fields ?? this.fieldsToSearch, { table })
            : (!this.skipHeader || isTree || !table.isHeader(col, row)) &&
              this.queryMethod(str, value as string, { col, row, table });
          if (!ownsCurrent()) {
            return snapshot('cancelled');
          }
          if (matched) {
            const range = isTree ? undefined : table.getCellRange(col, row);
            if (!ownsCurrent()) {
              return snapshot('cancelled');
            }
            const resultCol = range?.start.col ?? col;
            const resultRow = range?.start.row ?? row;
            const merged = range && (range.start.col !== range.end.col || range.start.row !== range.end.row);
            const key = `${this.getTableId(table)}|${
              indexNumber ? indexNumber.join('.') + ':' + col : resultCol + ':' + resultRow
            }`;
            if (!seen.has(key)) {
              if (isTree) {
                lastMatchedNode = nodeKey;
              }
              seen.add(key);
              this.addQueryResult(
                {
                  col: resultCol,
                  ...(isTree ? { indexNumber } : { row: resultRow, ...(merged ? { range } : {}) }),
                  ...(value == null ? {} : { value: String(value) })
                },
                table,
                isTree,
                parentRow,
                results
              );
              if (results.length >= maxResults) {
                status =
                  !isTree && flatRow >= plan.snapshot.rows && tableIndex === plans.length - 1 ? 'complete' : 'limited';
                break scan;
              }
            }
          }
        }
        if (Date.now() - sliceStart >= timeSliceMs) {
          options.onProgress?.({ scannedCells, totalCells, matchedCells: results.length });
          await this.yieldToMain();
          if (cancelled()) {
            return snapshot('cancelled');
          }
          sliceStart = Date.now();
        }
      }
    }
    if (cancelled()) {
      return snapshot('cancelled');
    }
    this.queryStr = str;
    this.isTree = this.isTreeTable(this.table);
    this.treeIndex = this.isTree ? this.scannedTreeColumns.get(this.table) ?? this.getTreeCol(this.table) : 0;
    this.publishResults(results, snapshots);
    results = this.queryResult;
    entries.forEach(entry => this.searchedTables.add(entry.table));
    this.currentIndex = -1;
    this.updateCellStyle();
    if (cancelled()) {
      return finishCancelled();
    }
    if (results.length && this.autoJump) {
      this.next();
      if (cancelled()) {
        return finishCancelled();
      }
    }
    this.callback?.({ queryStr: str, results }, this.table);
    if (cancelled()) {
      return finishCancelled();
    }
    options.onProgress?.({ scannedCells, totalCells, matchedCells: results.length });
    if (cancelled()) {
      return finishCancelled();
    }
    return { ...snapshot(status), index: this.currentIndex >= 0 ? this.currentIndex : results.length ? 0 : -1 };
  }

  private *asyncTreeCandidates(
    columns: number[] | undefined,
    table: IVTable = this.table
  ): Generator<{
    col: number;
    row: number;
    value?: unknown;
    indexNumber?: number[];
    node?: any;
    fields?: string[];
    skip?: boolean;
  }> {
    const columnSet = columns && new Set(columns);
    const layoutMap = (table as any).internalProps?.layoutMap;
    const headers: any[] | undefined = layoutMap?.headerObjects;
    const headerIds: any[][] | undefined = layoutMap?._headerCellIds;
    const fieldColumns = new Map<string, number | undefined>();
    const selectedFields =
      columnSet && Array.isArray(headers) && Array.isArray(headerIds) ? ([] as string[]) : undefined;
    const preparation = { col: 0, row: 0, skip: true };
    if (Array.isArray(headers) && Array.isArray(headerIds)) {
      const firstHeaderIds = new Map<string, unknown>();
      const firstColumnsById = new Map<unknown, number>();
      for (const header of headers) {
        // 与 getHeaderCellAddressByField 一致：重复字段只采用首个表头对象，即使它没有可见地址。
        if (typeof header?.field === 'string' && !firstHeaderIds.has(header.field)) {
          firstHeaderIds.set(header.field, header.id);
        }
        yield preparation;
      }
      for (let row = 0; row < headerIds.length; row++) {
        const ids = headerIds[row];
        for (let col = 0; col < ids.length; col++) {
          if (!firstColumnsById.has(ids[col])) {
            firstColumnsById.set(
              ids[col],
              layoutMap.transpose ? row : col + (layoutMap.leftRowSeriesNumberColumnCount ?? 0)
            );
          }
          // 映射准备自身也参与分片，不能在第一个数据候选之前形成整块同步预处理。
          yield preparation;
        }
      }
      for (const [field, id] of firstHeaderIds) {
        const col = firstColumnsById.get(id);
        fieldColumns.set(field, col);
        if (col !== undefined && columnSet?.has(col)) {
          selectedFields?.push(field);
        }
        yield preparation;
      }
    }
    const resolveColumn = (field: string) => {
      if (!fieldColumns.has(field) && !(Array.isArray(headers) && Array.isArray(headerIds))) {
        const col = this.getHeaderCellAddressByField(table, field)?.col;
        // 未映射的业务元数据不进入缓存，空间只随实际表头字段增长。
        if (col !== undefined) {
          fieldColumns.set(field, col);
        }
        return col;
      }
      return fieldColumns.get(field);
    };
    let treeCol = 0;
    let leafCol = 0;
    const columnStack = [{ columns: (table.options.columns ?? []) as any[], index: 0 }];
    while (columnStack.length) {
      const frame = columnStack[columnStack.length - 1];
      if (frame.index >= frame.columns.length) {
        columnStack.pop();
        continue;
      }
      const column = frame.columns[frame.index++];
      if (Array.isArray(column?.columns) && column.columns.length) {
        columnStack.push({ columns: column.columns, index: 0 });
      } else {
        if (column?.tree) {
          treeCol = typeof column.field === 'string' ? resolveColumn(column.field) ?? leafCol : leafCol;
          break;
        }
        leafCol++;
      }
      yield preparation;
    }
    this.scannedTreeColumns.set(table, treeCol);
    const childrenKey = (table as any).options?.childrenKey || 'children';
    const stack = [{ nodes: this.getTableRecords(table), index: 0, path: [] as number[] }];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      if (frame.index >= frame.nodes.length) {
        stack.pop();
        continue;
      }
      const index = frame.index++;
      const node = frame.nodes[index];
      if (!node || typeof node !== 'object') {
        yield preparation;
        continue;
      }
      const indexNumber = [...frame.path, index];
      const fields = this.fieldsToSearch.length
        ? this.fieldsToSearch
        : selectedFields && selectedFields.length <= 1
        ? // 零/单字段范围不存在顺序歧义，直接读取选定字段，不枚举宽节点的其余属性。
          selectedFields.filter(field => Object.prototype.propertyIsEnumerable.call(node, field))
        : Object.keys(node);
      let yielded = false;
      const scopedFields: string[] = [];
      for (const field of fields) {
        const col = resolveColumn(field);
        if (
          (this.fieldsToSearch.length || field !== childrenKey) &&
          col !== undefined &&
          (!columnSet || columnSet.has(col))
        ) {
          yielded = true;
          scopedFields.push(field);
          yield { col, row: 0, value: node[field], indexNumber };
        } else {
          // 限定范围之外的字段也逐步返回控制权，避免大节点字段枚举躲过时间预算。
          yield preparation;
        }
      }
      // 自定义节点匹配保留树列回退，坐标去重由调用方统一处理。
      if (!columnSet || columnSet.has(treeCol)) {
        yielded = true;
        yield { col: treeCol, row: 0, indexNumber, node, fields: columnSet ? scopedFields : undefined };
      }
      if (!yielded) {
        yield { col: treeCol, row: 0, skip: true };
      }
      if (Array.isArray(node[childrenKey]) && node[childrenKey].length) {
        stack.push({ nodes: node[childrenKey], index: 0, path: indexNumber });
      }
    }
  }

  arrangeCustomCellStyle(resultItem: QueryResultItem, highlight = true, customStyleId = HighlightStyleId) {
    if (this.releaseState !== 'active' || this.highlightMode === 'none') {
      return;
    }
    this.setSearchCellStyle(resultItem, highlight ? customStyleId : undefined);
  }

  updateCellStyle(highlight = true, targetTables?: IVTable[]) {
    if (
      this.releaseState === 'released' ||
      (highlight && this.releaseState !== 'active') ||
      this.highlightMode === 'none'
    ) {
      return;
    }
    this.pruneUnavailableResults();
    const generation = this.searchGeneration;
    const tables = targetTables ?? this.getResultTables();
    for (const table of tables) {
      const revision = table.cellTextHighlightRevision ?? 0;
      if (!this.ownsStyleUpdate(table, generation, revision)) {
        continue;
      }
      if (highlight) {
        if (!table.hasCustomCellStyle(HighlightStyleId)) {
          table.registerCustomCellStyle(HighlightStyleId, this.highlightCellStyle as any);
        }
        if (!this.ownsStyleUpdate(table, generation, revision)) {
          return;
        }
        if (!table.hasCustomCellStyle(FocusHighlightStyleId)) {
          table.registerCustomCellStyle(FocusHighlightStyleId, this.focusHighlightCellStyle as any);
        }
      }
      if (!this.clearRenderedCellStyles(table, generation, revision)) {
        return;
      }
    }
    if (highlight) {
      for (const item of this.queryResult) {
        const table = this.getResultTable(item);
        const position = this.getResultCellPosition(item);
        if (!table || !position || !table.customCellStylePlugin) {
          continue;
        }
        const revision = table.cellTextHighlightRevision ?? 0;
        if (!this.ownsStyleUpdate(table, generation, revision)) {
          return;
        }
        this.arrangeSearchCellStyle(table, position, HighlightStyleId);
        if (!this.refreshStyledPosition(table, position, generation, revision)) {
          return;
        }
      }
      const item = this.queryResult[this.currentIndex];
      if (item) {
        const table = this.getResultTable(item);
        const position = this.getResultCellPosition(item);
        if (table && position && table.customCellStylePlugin) {
          const revision = table.cellTextHighlightRevision ?? 0;
          if (!this.ownsStyleUpdate(table, generation, revision)) {
            return;
          }
          this.arrangeSearchCellStyle(table, position, FocusHighlightStyleId);
          if (!this.refreshStyledPosition(table, position, generation, revision)) {
            return;
          }
        }
      }
    }
    tables.forEach(table => {
      if (this.isTableAvailable(table)) {
        table.scenegraph.updateNextFrame();
      }
    });
  }

  private jumpToResult(resultItem: QueryResultItem): void {
    const table = this.getResultTable(resultItem);
    if (!table) {
      return;
    }
    if (this.isTreeResult(resultItem)) {
      this.jumpToCell(
        { IndexNumber: resultItem.indexNumber, col: resultItem.col },
        table,
        this.getResultParentRow(resultItem)
      );
    } else {
      this.jumpToCell({ col: resultItem.col, row: resultItem.row }, table, this.getResultParentRow(resultItem));
    }
  }

  next() {
    if (this.releaseState !== 'active') {
      return { index: 0, results: [] };
    }
    if (this.hasStaleResults()) {
      this.clear();
    }
    const generation = this.searchGeneration;
    this.syncNewSearchTables();
    if (this.releaseState !== 'active' || generation !== this.searchGeneration) {
      return { index: this.currentIndex, results: this.queryResult };
    }
    if (this.hasStaleResults()) {
      this.clear();
      return { index: 0, results: this.queryResult };
    }
    this.pruneUnavailableResults(1);
    if (!this.queryResult.length) {
      return {
        index: 0,
        results: this.queryResult
      };
    }
    const previousIndex = this.currentIndex;
    this.currentIndex++;
    if (this.currentIndex >= this.queryResult.length) {
      this.currentIndex = 0;
    }
    const previousResult = previousIndex >= 0 ? this.queryResult[previousIndex] : undefined;
    const currentResult = this.queryResult[this.currentIndex];

    this.jumpToResult(currentResult);
    if (this.releaseState !== 'active' || generation !== this.searchGeneration) {
      return { index: this.currentIndex, results: this.queryResult };
    }
    if (previousResult) {
      this.arrangeCustomCellStyle(previousResult, true, HighlightStyleId);
    }
    if (this.releaseState === 'active' && generation === this.searchGeneration) {
      this.arrangeCustomCellStyle(currentResult, true, FocusHighlightStyleId);
    }

    return {
      index: this.currentIndex,
      results: this.queryResult
    };
  }

  prev() {
    if (this.releaseState !== 'active') {
      return { index: 0, results: [] };
    }
    if (this.hasStaleResults()) {
      this.clear();
    }
    const generation = this.searchGeneration;
    this.syncNewSearchTables();
    if (this.releaseState !== 'active' || generation !== this.searchGeneration) {
      return { index: this.currentIndex, results: this.queryResult };
    }
    if (this.hasStaleResults()) {
      this.clear();
      return { index: 0, results: this.queryResult };
    }
    this.pruneUnavailableResults(-1);
    if (!this.queryResult.length) {
      return {
        index: 0,
        results: this.queryResult
      };
    }

    const previousIndex = this.currentIndex;
    this.currentIndex--;
    if (this.currentIndex < 0) {
      this.currentIndex = this.queryResult.length - 1;
    }
    const previousResult = previousIndex >= 0 ? this.queryResult[previousIndex] : undefined;
    const currentResult = this.queryResult[this.currentIndex];

    this.jumpToResult(currentResult);
    if (this.releaseState !== 'active' || generation !== this.searchGeneration) {
      return { index: this.currentIndex, results: this.queryResult };
    }
    if (previousResult) {
      this.arrangeCustomCellStyle(previousResult, true, HighlightStyleId);
    }
    if (this.releaseState === 'active' && generation === this.searchGeneration) {
      this.arrangeCustomCellStyle(currentResult, true, FocusHighlightStyleId);
    }

    return {
      index: this.currentIndex,
      results: this.queryResult
    };
  }

  private getSubTableBodyRowIndex(targetTable: IVTable): number | undefined {
    const subTableInstances = (this.table as any).internalProps?.subTableInstances;
    if (!subTableInstances || typeof subTableInstances.forEach !== 'function') {
      return undefined;
    }
    let bodyRowIndex: number | undefined;
    subTableInstances.forEach((subTable: IVTable, rowIndex: number) => {
      if (subTable === targetTable) {
        bodyRowIndex = rowIndex;
      }
    });
    return bodyRowIndex;
  }

  private getMasterViewport(
    targetTable?: IVTable,
    subTableBodyRowIndex?: number
  ): { top: number; bottom: number } | undefined {
    const masterTable = this.table as any;
    const tableY = typeof masterTable.tableY === 'number' ? masterTable.tableY : 0;
    const viewBoxY = typeof masterTable.options?.viewBox?.y1 === 'number' ? masterTable.options.viewBox.y1 : 0;
    let top = tableY + viewBoxY;
    const height =
      typeof masterTable.tableNoFrameHeight === 'number'
        ? masterTable.tableNoFrameHeight
        : typeof masterTable.getVisibleRect === 'function'
        ? masterTable.getVisibleRect()?.height
        : undefined;
    if (typeof height !== 'number') {
      return undefined;
    }

    let bottom = top + height;
    if (targetTable && targetTable !== this.table) {
      const bodyRowIndex = subTableBodyRowIndex ?? this.getSubTableBodyRowIndex(targetTable);
      if (bodyRowIndex !== undefined) {
        const headerOffset = this.getHeaderOffset(this.table);
        const rowIndex = bodyRowIndex + headerOffset;
        const frozenRowCount =
          typeof masterTable.frozenRowCount === 'number' ? masterTable.frozenRowCount : headerOffset;
        const bottomFrozenRowCount =
          typeof masterTable.bottomFrozenRowCount === 'number' ? masterTable.bottomFrozenRowCount : 0;
        const rowCount = typeof masterTable.rowCount === 'number' ? masterTable.rowCount : 0;
        const frozenRowsHeight =
          typeof masterTable.getFrozenRowsHeight === 'function' ? masterTable.getFrozenRowsHeight() : 0;
        const bottomFrozenRowsHeight =
          typeof masterTable.getBottomFrozenRowsHeight === 'function' ? masterTable.getBottomFrozenRowsHeight() : 0;
        const isFrozenDataRow = rowIndex >= headerOffset && rowIndex < frozenRowCount;
        const isBottomFrozenDataRow = bottomFrozenRowCount > 0 && rowIndex >= rowCount - bottomFrozenRowCount;

        if (isFrozenDataRow) {
          bottom -= bottomFrozenRowsHeight;
        } else if (!isBottomFrozenDataRow) {
          top += frozenRowsHeight;
          bottom -= bottomFrozenRowsHeight;
        }
      }
    }
    return { top, bottom };
  }

  private getSubTableTargetRect(
    targetTable: IVTable,
    position?: SearchCellPosition
  ): { top: number; bottom: number } | undefined {
    if (position && typeof (targetTable as any).getCellRangeRelativeRect === 'function') {
      const range = this.getCellPositionRange(position);
      if (range) {
        const rect = (targetTable as any).getCellRangeRelativeRect(range);
        if (rect && typeof rect.top === 'number') {
          const bottom =
            typeof rect.bottom === 'number'
              ? rect.bottom
              : typeof rect.height === 'number'
              ? rect.top + rect.height
              : undefined;
          if (typeof bottom === 'number') {
            return { top: rect.top, bottom };
          }
        }
      }
    }
    const viewBox = (targetTable as any).options?.viewBox;
    if (viewBox && typeof viewBox.y1 === 'number' && typeof viewBox.y2 === 'number') {
      return { top: viewBox.y1, bottom: viewBox.y2 };
    }
    return undefined;
  }

  private isSubTableTargetVisible(
    targetTable: IVTable,
    position?: SearchCellPosition,
    parentBodyRowIndex?: number
  ): boolean {
    const viewport = this.getMasterViewport(targetTable, parentBodyRowIndex);
    const targetRect = this.getSubTableTargetRect(targetTable, position);
    if (!viewport || !targetRect) {
      return true;
    }
    const targetHeight = targetRect.bottom - targetRect.top;
    if (targetHeight >= viewport.bottom - viewport.top) {
      return targetRect.bottom > viewport.top && targetRect.top < viewport.bottom;
    }
    return targetRect.top >= viewport.top && targetRect.bottom <= viewport.bottom;
  }

  private ensureSubTableParentVisible(
    targetTable: IVTable,
    position?: SearchCellPosition,
    parentBodyRowIndex?: number
  ): void {
    if (targetTable === this.table) {
      return;
    }
    const bodyRowIndex = parentBodyRowIndex ?? this.getSubTableBodyRowIndex(targetTable);
    if (bodyRowIndex === undefined) {
      return;
    }
    const parentRow = bodyRowIndex + this.getHeaderOffset(this.table);
    const { rowStart, rowEnd } = this.table.getBodyVisibleRowRange();
    const isParentRowVisible = parentRow >= rowStart && parentRow <= rowEnd;
    if (!isParentRowVisible || !this.isSubTableTargetVisible(targetTable, position, bodyRowIndex)) {
      this.table.scrollToCell({ row: parentRow });
      this.scrollSubTableTargetIntoMasterViewport(targetTable, position, bodyRowIndex);
    }
  }

  private scrollSubTableTargetIntoMasterViewport(
    targetTable: IVTable,
    position?: SearchCellPosition,
    parentBodyRowIndex?: number
  ): void {
    const viewport = this.getMasterViewport(targetTable, parentBodyRowIndex);
    const targetRect = this.getSubTableTargetRect(targetTable, position);
    const masterTable = this.table as any;
    if (!viewport || !targetRect || typeof masterTable.scrollTop !== 'number') {
      return;
    }

    let scrollOffset = 0;
    if (targetRect.top < viewport.top) {
      scrollOffset = targetRect.top - viewport.top;
    } else if (targetRect.bottom > viewport.bottom) {
      scrollOffset = targetRect.bottom - viewport.bottom;
    }
    if (scrollOffset === 0) {
      return;
    }

    masterTable.scrollTop = Math.max(0, masterTable.scrollTop + scrollOffset);
    masterTable.render?.();
  }

  private findVisibleTreeBodyIndex(table: IVTable, targetPath: number[]): number {
    const records = this.getTableRecords(table);
    const treeCol = this.getTreeCol(table);
    const headerOffset = this.getHeaderOffset(table);
    let bodyIndex = 0;
    let foundIndex = -1;
    const walk = (nodes: any[], parentPath: number[]) => {
      nodes.forEach((node: any, index: number) => {
        if (foundIndex !== -1) {
          return;
        }
        const path = [...parentPath, index];
        if (path.length === targetPath.length && path.every((value, pathIndex) => value === targetPath[pathIndex])) {
          foundIndex = bodyIndex;
          return;
        }
        const row = bodyIndex + headerOffset;
        bodyIndex++;
        const children = node?.[(table as any).options?.childrenKey || 'children'];
        const hierarchyState = table.getHierarchyState?.(treeCol, row);
        if (Array.isArray(children) && (hierarchyState === 'expand' || hierarchyState === undefined)) {
          walk(children, path);
        }
      });
    };
    walk(records, []);
    return foundIndex;
  }

  private getTreeBodyIndex(table: IVTable, indexNumbers: number[]): { bodyIndex: number; hierarchyChanged: boolean } {
    let bodyIndex = this.getBodyRowIndexByRecordIndex(indexNumbers, table);
    const headerOffset = this.getHeaderOffset(table);
    const treeCol = this.getTreeCol(table);
    let hierarchyChanged = false;

    for (let depth = 1; depth < indexNumbers.length; depth++) {
      const parentPath = indexNumbers.slice(0, depth);
      bodyIndex = this.getBodyRowIndexByRecordIndex(parentPath, table);
      if (bodyIndex < 0) {
        bodyIndex = this.findVisibleTreeBodyIndex(table, parentPath);
      }
      if (bodyIndex < 0) {
        continue;
      }
      const row = bodyIndex + headerOffset;
      const hierarchyState = table.getHierarchyState?.(treeCol, row);
      if (hierarchyState !== 'expand' && typeof table.toggleHierarchyState === 'function') {
        table.toggleHierarchyState(treeCol, row);
        hierarchyChanged = true;
      }
    }

    bodyIndex = this.getBodyRowIndexByRecordIndex(indexNumbers, table);
    if (bodyIndex < 0) {
      bodyIndex = this.findVisibleTreeBodyIndex(table, indexNumbers);
    }
    return { bodyIndex, hierarchyChanged };
  }

  jumpToCell(
    params: { col?: number; row?: number; IndexNumber?: number[] },
    targetTable: IVTable = this.table,
    parentBodyRowIndex?: number
  ) {
    if (this.releaseState !== 'active' || !this.isTableAvailable(targetTable)) {
      return;
    }
    if (Array.isArray(params.IndexNumber)) {
      const indexNumbers = [...params.IndexNumber];
      const { bodyIndex: finalBodyIndex, hierarchyChanged } = this.getTreeBodyIndex(targetTable, indexNumbers);
      if (finalBodyIndex < 0) {
        return;
      }
      if (hierarchyChanged) {
        this.updateCellStyle();
      }
      const finalRow = finalBodyIndex + this.getHeaderOffset(targetTable);

      // 根据配置决定是否滚动表格
      const targetCol = typeof params.col === 'number' ? params.col : this.getTreeCol(targetTable);
      const isDetailTable = targetTable !== this.table;
      if (isDetailTable) {
        this.ensureSubTableParentVisible(targetTable, undefined, parentBodyRowIndex);
      }
      const scrollOption = isDetailTable ? false : this.scrollOption;
      targetTable.scrollToCell({ row: finalRow, col: targetCol }, scrollOption);
      this.ensureSubTableParentVisible(targetTable, { col: targetCol, row: finalRow }, parentBodyRowIndex);

      // 根据配置决定是否滚动页面
      if (this.enableViewportScroll) {
        scrollVTableCellIntoView(targetTable, { row: finalRow, col: targetCol });
      }
    } else {
      const { col, row } = params;
      if (typeof col !== 'number' || typeof row !== 'number') {
        return;
      }
      const { rowStart, rowEnd } = targetTable.getBodyVisibleRowRange();
      const { colStart, colEnd } = targetTable.getBodyVisibleColRange();
      const isDetailTable = targetTable !== this.table;
      if (isDetailTable) {
        this.ensureSubTableParentVisible(targetTable, undefined, parentBodyRowIndex);
      }

      // 检查单元格是否在表格可视范围内
      const isInTableView = row >= rowStart && row <= rowEnd && col >= colStart && col <= colEnd;

      // 根据配置决定是否滚动表格
      if (!isInTableView) {
        targetTable.scrollToCell({ col, row });
      }
      this.ensureSubTableParentVisible(targetTable, { col, row }, parentBodyRowIndex);

      // 根据配置决定是否滚动页面
      if (this.enableViewportScroll) {
        scrollVTableCellIntoView(targetTable, { row, col });
      }
    }
  }

  getBodyRowIndexByRecordIndex(index: number | number[], targetTable: IVTable = this.table): number {
    if (Array.isArray(index) && index.length === 1) {
      index = index[0];
    }
    const dataSource = (targetTable as any).dataSource;
    if (typeof dataSource?.getTableIndex === 'function') {
      const tableIndex = dataSource.getTableIndex(index);
      return typeof tableIndex === 'number' ? tableIndex : -1;
    }
    const tableIndex = (targetTable as any).getTableIndexByRecordIndex?.(index as number);
    if (typeof tableIndex === 'number') {
      return tableIndex - this.getHeaderOffset(targetTable);
    }
    return -1;
  }
  private hasStaleResults(): boolean {
    if (
      this.resultDataRevision !== (this.table.cellTextHighlightRevision ?? 0) ||
      (!this.isTree && this.resultViewRevision !== (this.table.cellTextHighlightViewRevision ?? 0))
    ) {
      return true;
    }
    for (const [table, snapshot] of this.resultSnapshots) {
      // 已关闭/释放的子表由上游按结果身份裁剪，不清掉其余表中的有效命中。
      if (
        this.isTableAvailable(table) &&
        ((table.cellTextHighlightRevision ?? 0) !== snapshot.data ||
          (!snapshot.tree && (table.cellTextHighlightViewRevision ?? 0) !== snapshot.view))
      ) {
        return true;
      }
    }
    return false;
  }

  clear() {
    if (this.releaseState === 'released') {
      return;
    }
    const tables = this.getResultTables();
    this.cancelSearch();
    this.queryStateVersion++;
    this.queryStr = '';
    this.queryResult = [];
    this.currentIndex = -1;
    this.resultTableMap = new WeakMap<object, IVTable>();
    this.resultTreeMap = new WeakMap<object, boolean>();
    this.resultParentRowMap = new WeakMap<object, number>();
    this.resultTables.clear();
    this.searchedTables.clear();
    this.resultSnapshots.clear();
    this.lastSearchWasAsync = false;
    this.resultDataRevision = this.table.cellTextHighlightRevision ?? 0;
    this.resultViewRevision = this.table.cellTextHighlightViewRevision ?? 0;
    if (this.highlightMode === 'none') {
      return;
    }
    // 先撤回全部旧表的搜索样式，再绘制；重入查询后已脱离集合的子表也不会遗漏。
    for (const table of tables) {
      if (this.isTableAvailable(table)) {
        this.clearSearchCellStyles(table).forEach(position => this.queueStyleRefresh(table, position));
      }
    }
    this.updateCellStyle(false, tables);
  }
}

function scrollVTableCellIntoView(table: IVTable, cellInfo: { row: number; col: number }): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return;
  }

  const tableEl = table.getElement?.() || table.container;
  if (!tableEl) {
    return;
  }

  // 获取单元格相对于表格可视区域的位置信息。该 API 同时包含 viewBox 偏移。
  const cellRange = table.getCellRange?.(cellInfo.col, cellInfo.row) || {
    start: cellInfo,
    end: cellInfo
  };
  const cellRect =
    typeof table.getCellRangeRelativeRect === 'function'
      ? table.getCellRangeRelativeRect(cellRange)
      : table.getCellRect(cellInfo.col, cellInfo.row);
  if (!cellRect) {
    return;
  }

  // 查找最近的可滚动父容器
  let scrollContainer: Element | null = tableEl.parentElement;
  while (scrollContainer) {
    const computedStyle = typeof getComputedStyle === 'function' ? getComputedStyle(scrollContainer) : undefined;
    const hasScroll = !!computedStyle && /(auto|scroll|overlay)/.test(computedStyle.overflowY);
    const canScroll = scrollContainer.scrollHeight > scrollContainer.clientHeight;

    if (hasScroll && canScroll) {
      break;
    }

    // 向上查找父元素，包括 Shadow DOM 情况
    scrollContainer = scrollContainer.parentElement || (scrollContainer.getRootNode?.() as ShadowRoot)?.host || null;
  }

  // 如果没找到可滚动容器，使用 document
  if (!scrollContainer) {
    scrollContainer = document.scrollingElement || document.documentElement;
  }

  const scrollContainerEl = scrollContainer as HTMLElement;

  // 计算单元格在滚动容器中的绝对位置
  const tableRect = tableEl.getBoundingClientRect();
  const containerRect = scrollContainerEl.getBoundingClientRect();

  // 表格相对于滚动容器的位置
  const tableOffsetTop = tableRect.top - containerRect.top + scrollContainerEl.scrollTop;

  // 单元格在滚动容器中的绝对位置
  const cellTop = tableOffsetTop + cellRect.top;
  const cellBottom = cellTop + cellRect.height;
  const containerHeight = scrollContainerEl.clientHeight;
  const scrollTop = scrollContainerEl.scrollTop;

  // 检查单元格是否完全可见
  const isFullyVisible = cellTop >= scrollTop && cellBottom <= scrollTop + containerHeight;

  if (!isFullyVisible) {
    // 计算新的滚动位置
    let newScrollTop: number;

    if (cellTop < scrollTop) {
      // 单元格在上方，滚动到单元格顶部
      newScrollTop = cellTop;
    } else {
      // 单元格在下方，滚动到单元格底部对齐容器底部
      newScrollTop = cellBottom - containerHeight;
    }

    // 确保滚动位置不小于 0
    scrollContainerEl.scrollTop = Math.max(0, newScrollTop);
  }
}
