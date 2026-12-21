import {
  createRect,
  type CheckBox,
  type FederatedPointerEvent,
  type IContainPointMode,
  type INode,
  type IRect,
  type IRectGraphicAttribute,
  type IStage,
  type ITextCache,
  type RichText,
  type Stage,
  type Text,
  setPoptipTheme,
  vglobal,
  registerForVrender
} from '@src/vrender';
import { createStageFromVRenderApp } from '../vrender-app';
import type { CellRange, CellSubLocation, PivotChartConstructorOptions } from '../ts-types';
import {
  type CellAddress,
  type CellLocation,
  type ColumnIconOption,
  type SortOrder,
  IconFuncTypeEnum,
  InternalIconName
} from '../ts-types';
import { isArray, isString, isValid } from '@visactor/vutils';
import type { Group } from './graphic/group';
import type { Icon } from './graphic/icon';
import { getCellMergeInfo } from './utils/get-cell-merge';
import { updateColWidth } from './layout/update-width';
import { TableComponent } from './component/table-component';
import { updateRowHeight } from './layout/update-height';
import { updateImageCellContentWhileResize } from './group-creater/cell-type/image-cell';
import { getQuadProps } from './utils/padding';
import { createFrameBorder, updateCornerRadius, updateFrameBorder, updateFrameBorderSize } from './style/frame-border';
import { getFunctionalProp, getProp } from './utils/get-prop';
import { dealWithIcon } from './utils/text-icon-layout';
import { SceneProxy } from './group-creater/progress/proxy';
import type { TooltipOptions } from '../ts-types/tooltip';
import { computeColWidth, computeColsWidth, getAdaptiveWidth } from './layout/compute-col-width';
import { moveHeaderPosition } from './layout/move-cell';
import { updateCell } from './group-creater/cell-helper';
import type { BaseTableAPI, HeaderData } from '../ts-types/base-table';
import { updateAllSelectComponent, updateCellSelectBorder } from './select/update-select-border';
import { createCellSelectBorder } from './select/create-select-border';
import { moveSelectingRangeComponentsToSelectedRangeComponents } from './select/move-select-border';
import {
  deleteAllSelectBorder,
  deleteAllSelectingBorder,
  deleteLastSelectedRangeComponents,
  deleteSelectedBodyRangeComponent,
  removeFillHandleFromSelectComponents
} from './select/delete-select-border';
import { updateRow } from './layout/update-row';
import { handleTextStick } from './stick-text';
import { computeRowHeight, computeRowsHeight } from './layout/compute-row-height';
import { emptyGroup } from './utils/empty-group';
import { dealBottomFrozen, dealFrozen, dealRightFrozen, resetFrozen, resetRowFrozen } from './layout/frozen';
import {
  clearCellChartCacheImage,
  updateChartSizeForResizeColWidth,
  updateChartSizeForResizeRowHeight,
  updateChartState
} from './refresh-node/update-chart';
import { initSceneGraph } from './group-creater/init-scenegraph';
import { updateContainerChildrenX, updateContainerChildrenY } from './utils/update-container';
import { installVTableRuntimeContributions } from './runtime-contributions';
import {
  getIconByXY,
  hideClickIcon,
  hideHoverIcon,
  resetResidentHoverIcon,
  residentHoverIcon,
  setIconHoverStyle,
  setIconNormalStyle,
  showClickIcon,
  showHoverIcon,
  updateFrozenIcon,
  updateHierarchyIcon,
  updateSortIcon
} from './icon/icon-update';
import { Env } from '../tools/env';
import { createCornerCell } from './style/corner-cell';
import { updateCol } from './layout/update-col';
import { deduplication } from '../tools/util';
import { getDefaultHeight, getDefaultWidth } from './group-creater/progress/default-width-height';
import { dealWithAnimationAppear } from './animation/appear';
import { updateReactContainer } from './layout/frozen-react';

import * as registerIcons from '../icons';
import { temporarilyUpdateSelectRectStyle } from './select/update-select-style';
import type { CheckboxContent } from './component/checkbox-content';
// import { contextModule } from './context/module';

import { TABLE_EVENT_TYPE } from '../core/TABLE_EVENT_TYPE';
import { getCellEventArgsSet } from '../event/util';
import type { SceneEvent } from '../event/util';
import type { Chart } from './graphic/chart';
import {
  clearAndReleaseBrushingChartInstance,
  getBrushingChartInstance,
  getBrushingChartInstanceCellPos
} from './graphic/active-cell-chart-list';

registerForVrender();
installVTableRuntimeContributions();

export type MergeMap = Map<
  string,
  {
    cellWidth: number;
    cellHeight: number;
  }
>;

/**
 * @description: 表格场景树，存储和管理表格全部的场景图元
 * @return {*}
 */
export class Scenegraph {
  proxy: SceneProxy;
  tableGroup: Group; // 表格全局Group
  colHeaderGroup: Group; // 列表头Group
  cornerHeaderGroup: Group; // 列表头冻结列Group
  rowHeaderGroup: Group; // 行表头Group
  bodyGroup: Group; // 内容Group
  rightFrozenGroup: Group; // 右侧冻结列Group
  bottomFrozenGroup: Group; // 下侧冻结行Group
  rightTopCornerGroup: Group; // 右上角占位单元格Group，只在有右侧冻结列时使用
  leftBottomCornerGroup: Group; // 左下角占位单元格Group,只在有下侧冻结行时使用
  rightBottomCornerGroup: Group; // 右下角占位单元格Group,只在有右侧下侧都有冻结行时使用
  componentGroup: Group; // 表格外组件Group
  bodySelectGroup: Group;
  rowHeaderSelectGroup: Group;
  bottomFrozenSelectGroup: Group;
  colHeaderSelectGroup: Group;
  rightFrozenSelectGroup: Group;
  rightTopCornerSelectGroup: Group;
  leftBottomCornerSelectGroup: Group;
  rightBottomCornerSelectGroup: Group;
  cornerHeaderSelectGroup: Group;
  /** 所有选中区域对应的选框组件 */
  selectedRangeComponents: Map<string, { rect: IRect; fillhandle?: IRect; role: CellSubLocation }>;
  /** 当前正在选择区域对应的选框组件 为什么是map 以为可能一个选中区域会被拆分为多个rect组件 三块表头和body都分别对应不同组件*/
  selectingRangeComponents: Map<string, { rect: IRect; fillhandle?: IRect; role: CellSubLocation }>;
  customSelectedRangeComponents: Map<string, { rect: IRect; role: CellSubLocation }>;
  lastSelectId: string;
  component: TableComponent;
  stage: IStage;
  stageOwned: boolean = true;
  private textHighlightEverUsed = false;
  private textHighlightViewKey = '';
  private textHighlightRenderHook?: { stage: IStage; callback: () => void };
  releaseVRenderAppRef?: () => void;
  table: BaseTableAPI;
  isPivot: boolean;
  // transpose: boolean;
  hasFrozen: boolean; // 是否已经处理冻结列，用在getCell判断是否从cornerHeaderGroup获取cellGroup
  frozenColCount: number; // 冻结列数
  frozenRowCount: number; // 冻结行数
  clear: boolean;

  mergeMap: MergeMap;
  _dealAutoFillHeightOriginRowsHeight: number; // hack 缓存一个值 用于处理autoFillHeight的逻辑判断 在某些情况下是需要更新此值的 如增删数据 但目前没有做这个

  _needUpdateContainer: boolean = false;

  // 图表实例管理相关属性（从全局变量迁移过来）
  /** 存储当前被执行brush框选操作的图表实例。目的是希望在鼠标离开框选的单元格 不希望chart实例马上释放掉。 实例需要保留住，这样brush框才会不消失 */
  brushingChartInstance: any;
  /** brush操作对应的单元格位置 */
  brushingChartInstanceCellPos: { col: number; row: number };
  /** 存储可视区域内鼠标hover到的该列的图表实例，key为列号做个缓存 */
  chartInstanceListColumnByColumnDirection: Record<number, Record<number, any>>;
  /** 存储可视区域内鼠标hover到的该行的图表实例，key为行号做个缓存 */
  chartInstanceListRowByRowDirection: Record<number, Record<number, any>>;
  /** 列方向延迟执行的定时器数组 */
  delayRunDimensionHoverTimerForColumnDirection: any[];
  /** 行方向延迟执行的定时器数组 */
  delayRunDimensionHoverTimerForRowDirection: any[];
  /** 视图范围延迟执行的定时器数组 */
  delayRunDimensionHoverTimerForViewRange: any[];
  /** 是否禁用所有图表实例的tooltip */
  disabledTooltipToAllChartInstances: boolean;
  constructor(table: BaseTableAPI) {
    this.table = table;
    this.hasFrozen = false;
    this.clear = true;
    this.mergeMap = new Map();

    // 初始化图表实例管理相关属性
    this.brushingChartInstance = undefined;
    this.brushingChartInstanceCellPos = { col: -1, row: -1 };
    this.chartInstanceListColumnByColumnDirection = {};
    this.chartInstanceListRowByRowDirection = {};
    this.delayRunDimensionHoverTimerForColumnDirection = [];
    this.delayRunDimensionHoverTimerForRowDirection = [];
    this.delayRunDimensionHoverTimerForViewRange = [];
    this.disabledTooltipToAllChartInstances = false;

    setPoptipTheme(this.table.theme.textPopTipStyle);
    let width;
    let height;
    const mode = table.options.mode ?? (Env.mode === 'node' ? 'node' : 'browser');

    if (mode === 'node') {
      width = table.canvasWidth;
      height = table.canvasHeight;
    } else if (table.options.canvas && table.options.viewBox) {
      width = table.options.viewBox.x2 - table.options.viewBox.x1;
      height = table.options.viewBox.y2 - table.options.viewBox.y1;
    } else {
      width = table.canvas.width;
      height = table.canvas.height;
    }
    const { stage, releaseAppRef, stageOwned } = createStageFromVRenderApp(
      {
        canvas: table.canvas,
        width,
        height,
        disableDirtyBounds: false,
        background: table.theme.underlayBackgroundColor,
        dpr: table.internalProps.pixelRatio,
        enableLayout: true,
        // enableHtmlAttribute: true,
        // pluginList: table.isPivotChart() ? ['poptipForText'] : undefined,
        beforeRender: (stage: Stage) => {
          this.table.options.beforeRender && this.table.options.beforeRender(stage);
          this.table.animationManager.ticker.start();
        },
        afterRender: (stage: Stage) => {
          this.table.options.afterRender && this.table.options.afterRender(stage);
          this.table.fireListeners('after_render', null);
          // console.trace('after_render');
        },
        // event: { clickInterval: 400 }
        // autoRender: true

        canvasControled: !table.options.canvas,
        viewBox: table.options.viewBox,
        context: { appName: 'vtable' },
        ...table.options.renderOption
      },
      {
        mode,
        scope: table.options.vRenderAppScope ?? 'vtable',
        app: table.options.vRenderApp,
        stage: table.options.stage,
        envParams: table.options.modeParams
      }
    );
    this.stage = stage;
    this.stageOwned = stageOwned;
    this.releaseVRenderAppRef = releaseAppRef;
    this.attachTextHighlightRenderHook();

    this.stage.defaultLayer.setTheme({
      group: {
        boundsPadding: 0,
        strokeBoundsBuffer: 0,
        lineJoin: 'round'
      },
      text: {
        ignoreBuf: true
      }
    });
    this.initSceneGraph();
    this.stage.defaultLayer.add(this.tableGroup);

    (this.stage as any).table = this.table;

    this.createComponent();
  }

  get width(): number {
    return this.tableGroup.attribute?.width ?? 0;
  }

  get height(): number {
    return this.tableGroup.attribute?.height ?? 0;
  }

  get x(): number {
    return this.tableGroup.attribute?.x ?? 0;
  }

  get y(): number {
    return this.tableGroup.attribute?.y ?? 0;
  }

  get bodyRowStart(): number {
    return this.proxy.rowStart ?? 0;
  }

  get bodyRowEnd(): number {
    return this.proxy.rowEnd ?? this.table.rowCount - 1;
  }

  get bodyColStart(): number {
    return this.proxy.colStart ?? 0;
  }

  get bodyColEnd(): number {
    return this.proxy.colEnd ?? this.table.colCount - 1;
  }

  /**
   * @description: 初始化场景树结构
   * @return {*}
   */
  initSceneGraph() {
    this.isPivot = this.table.isPivotTable();
    // (this.table as any).transpose = (this.table.options as any).transpose; // 初始化时this.table.transpose还未赋值
    initSceneGraph(this);
  }

  /**
   * @description: 表格空数据或者少数据，在画布右键显示menu。col/row = -1 表示没有选中表格中的单元格
   * @return {*}
   */
  canvasShowMenu() {
    this.stage.addEventListener('rightdown', (e: FederatedPointerEvent) => {
      const eventArgsSet: SceneEvent = getCellEventArgsSet(e);
      if (!eventArgsSet.eventArgs) {
        this.table.stateManager.triggerContextMenu(-1, -1, eventArgsSet.abstractPos.x, eventArgsSet.abstractPos.y);
        this.table.fireListeners(TABLE_EVENT_TYPE.CONTEXTMENU_CANVAS, {
          event: e,
          x: eventArgsSet.abstractPos.x,
          y: eventArgsSet.abstractPos.y,
          col: -1,
          row: -1,
          target: undefined
        });
      }
    });
  }

  /**
   * @description: 清空全部单元格内容，用于setRecord
   * @return {*}
   */
  clearCells() {
    this.table.animationManager.clear();
    // unbind AutoPoptip
    if (this.table.isPivotChart() || this.table._hasCustomRenderOrLayout()) {
      // bind for axis label in pivotChart
      this.stage.pluginService.findPluginsByName('poptipForText').forEach(plugin => {
        plugin.deactivate(this.stage.pluginService);
      });
    }

    this.clear = true;
    this.hasFrozen = false;
    this.mergeMap.clear();

    this.colHeaderGroup.clear();
    delete this.colHeaderGroup.border;
    this.rowHeaderGroup.clear();
    delete this.rowHeaderGroup.border;
    this.cornerHeaderGroup.clear();
    delete this.cornerHeaderGroup.border;
    this.bodyGroup.clear();
    delete this.bodyGroup.border;

    this.bottomFrozenGroup.clear();
    delete this.bottomFrozenGroup.border;
    this.rightFrozenGroup.clear();
    delete this.rightFrozenGroup.border;
    this.rightTopCornerGroup.clear();
    delete this.rightTopCornerGroup.border;
    this.rightBottomCornerGroup.clear();
    delete this.rightBottomCornerGroup.border;
    this.leftBottomCornerGroup.clear();
    delete this.leftBottomCornerGroup.border;
    this.bodySelectGroup?.clear();
    this.rowHeaderSelectGroup?.clear();
    this.bottomFrozenSelectGroup?.clear();
    this.colHeaderSelectGroup?.clear();
    this.rightFrozenSelectGroup?.clear();
    this.rightTopCornerSelectGroup?.clear();
    this.leftBottomCornerSelectGroup?.clear();
    this.rightBottomCornerSelectGroup?.clear();
    this.cornerHeaderSelectGroup?.clear();

    this.colHeaderGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.rowHeaderGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.cornerHeaderGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.bodyGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.rightFrozenGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.bottomFrozenGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.rightTopCornerGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.leftBottomCornerGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.rightBottomCornerGroup.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.bodySelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.rowHeaderSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.bottomFrozenSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.colHeaderSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });
    this.rightFrozenSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.rightTopCornerSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.leftBottomCornerSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.rightBottomCornerSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      visible: false
    });
    this.cornerHeaderSelectGroup?.setAttributes({
      x: 0,
      y: 0,
      width: 0,
      height: 0
    });

    this.tableGroup.setAttributes({
      x: this.table.tableX,
      y: this.table.tableY,
      width: 0,
      height: 0
    } as any);

    if ((this.tableGroup as any).border) {
      (this.tableGroup.parent as Group).removeChild((this.tableGroup as any).border);
      delete (this.tableGroup as any).border;
    }
    this.proxy?.release();

    this.table.reactCustomLayout?.clearCache();
  }

  releaseStage() {
    this.clear = true;
    this._needUpdateContainer = false;
    this.detachTextHighlightRenderHook();
    const releaseAppRef = this.releaseVRenderAppRef;
    this.releaseVRenderAppRef = undefined;
    const service = this.stage?.pluginService as any;
    // 自动贡献器的缓存可长于 stage 生命周期，仅清理仍属于本 stage 的插件。
    const ownedPlugins: any[] =
      this.stageOwned && service
        ? [
            ...new Set([
              ...(service.autoEnablePlugins?.getContributions() ?? []),
              ...(service.onRegisterPlugin ?? []),
              ...(service.onStartupFinishedPlugin ?? [])
            ])
          ].filter((plugin: any) => plugin.pluginService === service)
        : [];

    try {
      if (this.stageOwned) {
        this.stage?.release();
      } else {
        const tableGroup = this.tableGroup;
        const tableGroupParent = tableGroup?.parent as Group | undefined;

        tableGroupParent?.removeChild?.(tableGroup);
        tableGroup?.release?.(true);
      }
    } finally {
      ownedPlugins.forEach(plugin => {
        if (plugin.name === 'RichTextEditPlugin') {
          // 当前依赖的 deactivate 错把移除写成再次添加，补齐键盘与编辑模块释放。
          plugin.editModule?.release?.();
          if (plugin.handleKeyDown) {
            vglobal.removeEventListener('keydown', plugin.handleKeyDown);
          }
          if (plugin.editModule?.handleKeyDown) {
            vglobal.removeEventListener('keydown', plugin.editModule.handleKeyDown);
          }
        }
        if (plugin.pluginService === service) {
          plugin.pluginService = undefined;
        }
      });
      releaseAppRef?.();
    }
  }

  updateStageBackground() {
    this.stage.background = this.table.theme.underlayBackgroundColor;
    this.stage.renderNextFrame();
  }

  /**
   * @description: 初始化表格外组件
   * @return {*}
   */
  createComponent() {
    this.component = new TableComponent(this.table);
    this.component.addToGroup(this.componentGroup);
    this.selectedRangeComponents = new Map();
    this.selectingRangeComponents = new Map();
    this.customSelectedRangeComponents = new Map();
  }

  updateComponent() {
    this.component.updateStyle();
  }

  /**
   * @description: 依据数据创建表格场景树
   * @return {*}
   */
  createSceneGraph(skipRowHeightClear = false) {
    if (!skipRowHeightClear) {
      this.table.rowHeightsMap.clear();
      this.table.internalProps.layoutMap.clearCellRangeMap();
    }

    // bind AutoPoptip
    if (this.table.isPivotChart() || this.table._hasCustomRenderOrLayout()) {
      // bind for axis label in pivotChart
      (this.stage.pluginService as any).autoEnablePlugins.getContributions().forEach((p: any) => {
        if (p.name === 'poptipForText') {
          this.stage.pluginService.register(p);
        }
      });
    }

    this.clear = false;
    // this.frozenColCount = this.table.rowHeaderLevelCount;
    this.frozenColCount = this.table.frozenColCount;
    this.frozenRowCount = this.table.frozenRowCount;

    this.proxy = new SceneProxy(this.table);

    // update table group position for cell group global position, not create border yet.
    createFrameBorder(this.tableGroup, this.table.theme.frameStyle, this.tableGroup.role, undefined, true);

    if (this.table.isPivotChart()) {
      createCornerCell(
        this.rightTopCornerGroup,
        this.table.theme.cornerRightTopCellStyle || this.table.theme.cornerHeaderStyle || {}
      );
      createCornerCell(
        this.leftBottomCornerGroup,
        this.table.theme.cornerLeftBottomCellStyle || this.table.theme.cornerHeaderStyle || {}
      );
      createCornerCell(
        this.rightBottomCornerGroup,
        this.table.theme.cornerRightBottomCellStyle || this.table.theme.cornerHeaderStyle || {}
      );
    }

    this.proxy.createGroupForFirstScreen(
      this.cornerHeaderGroup,
      this.colHeaderGroup,
      this.rowHeaderGroup,
      this.rightFrozenGroup,
      this.bottomFrozenGroup,
      this.bodyGroup,
      0,
      0
    );
    this.afterScenegraphCreated();
  }

  /**
   * @description: 绘制场景树
   * @param {any} element
   * @param {CellRange} visibleCoord
   * @return {*}
   */
  renderSceneGraph() {
    this.stage.render();
  }

  /**
   * @description: 获取指定行列位置的cell group
   * @param {number} col
   * @param {number} row
   * @return {Group}
   */
  getCell(col: number, row: number, getShadow?: boolean): Group {
    // hasFrozen处理前，列表头的冻结部分在colHeaderGroup中
    // hasFrozen处理后，列表头的冻结部分在cornerHeaderGroup中
    // 因此在获取cell时需要区别hasFrozen时机
    // const colGroup = row < this.frozenRowCount ? this.colHeaderGroup : this.cornerHeaderGroup;
    let cell;
    if (
      this.table.rightFrozenColCount > 0 &&
      col >= this.table.colCount - this.table.rightFrozenColCount &&
      row < this.table.frozenRowCount
    ) {
      cell = this.rightTopCornerGroup.getColGroup(col)?.getRowGroup(row);
    } else if (
      this.table.bottomFrozenRowCount > 0 &&
      row >= this.table.rowCount - this.table.bottomFrozenRowCount &&
      col < this.table.frozenColCount
    ) {
      cell = this.leftBottomCornerGroup.getColGroup(col)?.getRowGroup(row);
    } else if (
      this.table.rightFrozenColCount > 0 &&
      this.table.bottomFrozenRowCount > 0 &&
      col >= this.table.colCount - this.table.rightFrozenColCount &&
      row >= this.table.rowCount - this.table.bottomFrozenRowCount
    ) {
      cell = this.rightBottomCornerGroup.getColGroup(col)?.getRowGroup(row);
    } else if (this.table.rightFrozenColCount > 0 && col > this.table.colCount - 1 - this.table.rightFrozenColCount) {
      cell = this.rightFrozenGroup.getColGroup(col)?.getRowGroup(row);
    } else if (this.table.bottomFrozenRowCount > 0 && row > this.table.rowCount - 1 - this.table.bottomFrozenRowCount) {
      cell = this.bottomFrozenGroup.getColGroup(col)?.getRowGroup(row);
    } else {
      cell = this.getColGroup(col, row < this.frozenRowCount)?.getRowGroup(row);
    }

    if (cell && cell.role === 'shadow-cell' && !getShadow) {
      const range = this.table.getCellRange(col, row);
      if (range.start.col === col && range.start.row === row) {
        // 理论上不会出现这种情况，但是在PivotChart会偶先，这里处理避免进入死循环
        // do nothing
      } else {
        cell = this.getCell(range.start.col, range.start.row);
      }
    }

    return cell || emptyGroup;
  }

  highPerformanceGetCell(col: number, row: number, getShadow?: boolean): Group {
    // if (!this.table.isHeader(col, row)) {
    return this.proxy.highPerformanceGetCell(col, row, getShadow);
    // }
    // return this.getCell(col, row, getShadow);
  }

  getColGroup(col: number, isCornerOrColHeader = false): Group {
    let element: Group;
    if (col < this.frozenColCount && isCornerOrColHeader) {
      element = this.cornerHeaderGroup.getColGroup(col) as Group;
    } else if (col < this.frozenColCount) {
      element = this.rowHeaderGroup.getColGroup(col) as Group;
    } else if (
      isCornerOrColHeader &&
      this.table.rightFrozenColCount > 0 &&
      col > this.table.colCount - 1 - this.table.rightFrozenColCount
    ) {
      element = this.rightTopCornerGroup.getColGroup(col) as Group;
    } else if (
      !isCornerOrColHeader &&
      this.table.rightFrozenColCount > 0 &&
      col > this.table.colCount - 1 - this.table.rightFrozenColCount
    ) {
      element = this.rightFrozenGroup.getColGroup(col) as Group;
    } else if (isCornerOrColHeader) {
      element = this.colHeaderGroup.getColGroup(col) as Group;
    } else {
      element = this.bodyGroup.getColGroup(col) as Group;
    }
    return element || undefined;
  }

  getColGroupInBottom(col: number, isCornerOrColHeader = false): Group | undefined {
    if (isCornerOrColHeader) {
      const element = this.getColGroupInLeftBottomCorner(col) ?? this.getColGroupInRightBottomCorner(col);
      if (element) {
        return element;
      }
    }
    if (this.table.bottomFrozenRowCount > 0) {
      return this.bottomFrozenGroup.getColGroup(col) as Group;
    }
    return undefined;
  }

  getColGroupInLeftBottomCorner(col: number): Group | undefined {
    if (this.table.bottomFrozenRowCount > 0) {
      return this.leftBottomCornerGroup.getColGroup(col) as Group;
    }
    return undefined;
  }

  getColGroupInRightTopCorner(col: number): Group | undefined {
    if (this.table.rightFrozenColCount > 0) {
      return this.rightTopCornerGroup.getColGroup(col) as Group;
    }
    return undefined;
  }

  getColGroupInRightBottomCorner(col: number): Group | undefined {
    if (this.table.rightFrozenColCount > 0 && this.table.bottomFrozenRowCount > 0) {
      return this.rightBottomCornerGroup.getColGroup(col) as Group;
    }
    return undefined;
  }

  /**
   * @description: 获取指定行列位置的cell的宽高，主要处理merge情况
   * @param {number} col
   * @param {number} row
   * @return {Group}
   */
  getCellSize(col: number, row: number): { width: number; height: number } {
    const cell = this.getCell(col, row);
    const mergeInfo = getCellMergeInfo(this.table, col, row);
    let width = cell.attribute.width;
    let height = cell.attribute.height;
    if (mergeInfo) {
      width = width / (mergeInfo.end.col - mergeInfo.start.col + 1);
      height = height / (mergeInfo.end.row - mergeInfo.start.row + 1);
    }
    return { width, height };
  }

  /**
   * @description: 触发下一帧渲染
   * @return {*}
   */
  updateNextFrame() {
    this.updateContainerSync();
    this.resetAllSelectComponent();

    this.stage.renderNextFrame();
  }

  /** 与 stage 参数回调分开注册，借用 stage 或自定义 renderOption 时也不能丢失补刷。 */
  private attachTextHighlightRenderHook() {
    if (this.textHighlightRenderHook?.stage === this.stage) {
      return;
    }
    this.detachTextHighlightRenderHook();
    const callback = () => this.updateVisibleTextHighlights();
    this.stage.hooks.beforeRender.tap('vtable-text-highlight', callback);
    this.textHighlightRenderHook = { stage: this.stage, callback };
  }

  private detachTextHighlightRenderHook() {
    const hook = this.textHighlightRenderHook;
    if (hook) {
      // 同一 stage 可供多个表格使用，只移除本实例注册的函数。
      hook.stage.hooks.beforeRender.unTap('vtable-text-highlight', hook.callback);
      this.textHighlightRenderHook = undefined;
    }
  }

  /** 焦点变化只标记现有缓存片段，合并范围再大也不枚举其全部逻辑坐标。 */
  markCellTextHighlightRangesDirty(ranges: CellRange[]): void {
    if (!ranges.length || !this.tableGroup) {
      return;
    }
    const visit = (node: Group) => {
      if (node.role === 'cell') {
        if (
          ranges.some(
            range =>
              node.col >= range.start.col &&
              node.col <= range.end.col &&
              node.row >= range.start.row &&
              node.row <= range.end.row
          )
        ) {
          (node as any)._vtableTextHighlightRevision = -1;
        }
        // 单元格内部可能有业务自定义图元，不能把它们当作缓存片段遍历。
        return;
      }
      node.forEachChildren?.((child: Group) => visit(child));
    };
    visit(this.tableGroup);
    this.textHighlightViewKey = '';
  }

  /** 滚动位置提交后、真正绘制前，只补齐进入视口的过期文本节点。 */
  private updateVisibleTextHighlights() {
    const table = this.table;
    if (table.hasCellTextHighlight) {
      this.textHighlightEverUsed = true;
    }
    if (!this.textHighlightEverUsed || !this.proxy || this.clear || table.isReleased) {
      return;
    }
    const rows = table.getBodyVisibleRowRange();
    const cols = table.getBodyVisibleColRange();
    if (!rows || !cols) {
      return;
    }
    const revision = table.cellTextHighlightRenderRevision;
    const key =
      `${rows.rowStart}|${rows.rowEnd}|${cols.colStart}|${cols.colEnd}|${revision}|` +
      `${table.cellTextHighlightGeometryRevision}|${table.frozenRowCount}|${table.frozenColCount}|` +
      `${table.bottomFrozenRowCount}|${table.rightFrozenColCount}`;
    if (key === this.textHighlightViewKey) {
      return;
    }
    this.textHighlightViewKey = key;
    const visibleRows = new Set<number>();
    const visibleCols = new Set<number>();
    for (let row = rows.rowStart; row <= rows.rowEnd; row++) {
      visibleRows.add(row);
    }
    for (let row = 0; row < table.frozenRowCount; row++) {
      visibleRows.add(row);
    }
    for (let row = table.rowCount - table.bottomFrozenRowCount; row < table.rowCount; row++) {
      visibleRows.add(row);
    }
    for (let col = cols.colStart; col <= cols.colEnd; col++) {
      visibleCols.add(col);
    }
    for (let col = 0; col < table.frozenColCount; col++) {
      visibleCols.add(col);
    }
    for (let col = table.colCount - table.rightFrozenColCount; col < table.colCount; col++) {
      visibleCols.add(col);
    }
    visibleCols.forEach(col =>
      visibleRows.forEach(row => {
        const cell = this.getCell(col, row);
        if (
          cell.role === 'cell' &&
          (((cell as any)._vtableTextHighlightRevision ?? 0) !== revision ||
            (cell as any)._vtableTextHighlightLayoutDirty)
        ) {
          this.updateCellContent(col, row);
        }
      })
    );
  }
  resetAllSelectComponent() {
    if (
      this.table.stateManager.select?.ranges?.length > 0 ||
      this.table.stateManager.select?.customSelectRanges?.length > 0
    ) {
      updateAllSelectComponent(this);
    }
  }

  hideHoverIcon(col: number, row: number) {
    hideHoverIcon(col, row, this);
  }

  showHoverIcon(col: number, row: number) {
    showHoverIcon(col, row, this);
  }

  hideClickIcon(col: number, row: number) {
    hideClickIcon(col, row, this);
  }

  showClickIcon(col: number, row: number) {
    showClickIcon(col, row, this);
  }

  /**
   * @description: 获取指定单元格指定位置的icon mark
   * @param {number} col
   * @param {number} row
   * @param {number} x
   * @param {number} y
   * @return {*}
   */
  getIcon(col: number, row: number, x: number, y: number): Icon | undefined {
    return getIconByXY(col, row, x, y, this);
  }

  /**
   * @description: 将指定icon mark设置为Hover样式
   * @param {Icon} icon
   * @param {number} col
   * @param {number} row
   * @return {*}
   */
  setIconHoverStyle(icon: Icon, col: number, row: number, cellGroup: Group) {
    setIconHoverStyle(icon, col, row, cellGroup, this);
  }

  updateSortIcon(options: {
    col: number;
    row: number;
    iconMark: Icon;
    order: SortOrder;
    oldSortCol: number;
    oldSortRow: number;
    oldIconMark: Icon | undefined;
  }) {
    const { col, row, iconMark, order, oldSortCol, oldSortRow, oldIconMark } = options;
    updateSortIcon({ col, row, iconMark, order, oldSortCol, oldSortRow, oldIconMark, scene: this });
  }

  updateFrozenIcon(col: number, oldFrozenCol: number) {
    updateFrozenIcon(this);
  }
  updateHierarchyIcon(col: number, row: number) {
    updateHierarchyIcon(col, row, this);
  }

  /**
   * @description: 将指定icon mark设置为Normal样式
   * @param {Icon} icon
   * @param {number} col
   * @param {number} row
   * @return {*}
   */
  setIconNormalStyle(icon: Icon, col: number, row: number) {
    setIconNormalStyle(icon, col, row, this);
  }

  residentHoverIcon(col: number, row: number) {
    residentHoverIcon(col, row, this);
  }
  resetResidentHoverIcon(col: number, row: number) {
    resetResidentHoverIcon(col, row, this);
  }

  /**
   * 单元格失焦 失效该单元格对应的图表实例
   * @param col
   * @param row
   * @returns
   */
  deactivateChart(col: number, row: number, forceRelease: boolean = false) {
    if (forceRelease) {
      // 处理场景：brush操作后，鼠标直接移动到空白区域进行滚动，希望释放掉brush操作的图表实例
      const brushingChartInstanceCellPos = getBrushingChartInstanceCellPos(this);
      const brushingChartInstance = getBrushingChartInstance(this);
      if (brushingChartInstanceCellPos && brushingChartInstance) {
        clearAndReleaseBrushingChartInstance(this);
        //单独清理brush操作的单元格的chart缓存图片  因为updateChartState逻辑走到的clearChartCacheImage方法清理时排除了brushing cell的chart缓存图片(有绘制图片的那个共享图表实例覆盖到activechart实例上问题)
        clearCellChartCacheImage(brushingChartInstanceCellPos.col, brushingChartInstanceCellPos.row, this);
      }
    }
    if (col === -1 || row === -1) {
      return;
    }
    const cellGroup = this.getCell(col, row);
    if ((cellGroup?.firstChild as any)?.deactivate) {
      if (forceRelease) {
        (cellGroup?.firstChild as any)?.deactivate?.(this.table, {
          forceRelease: true,
          releaseChartInstance: true,
          releaseColumnChartInstance: true,
          releaseRowChartInstance: true,
          releaseAllChartInstance: true
        });
        return;
      }
      const chartNode = cellGroup?.firstChild as Chart;
      const chartType = chartNode.attribute.spec.type;

      (cellGroup?.firstChild as any)?.deactivate?.(
        this.table,
        (this.table.options as PivotChartConstructorOptions).chartDimensionLinkage?.showTooltip
          ? {
              releaseChartInstance:
                chartType === 'pie'
                  ? false
                  : chartType === 'scatter' // 散点图一般是横纵crosshair 所以需要判断是否是hover的单元格 是否是超出图表显示区域到了边界表头或者轴单元格
                  ? (col !== this.table.stateManager.hover.cellPos.col &&
                      row !== this.table.stateManager.hover.cellPos.row) ||
                    this.table.stateManager.hover.cellPos.row < this.table.frozenRowCount ||
                    this.table.stateManager.hover.cellPos.row >
                      this.table.rowCount - 1 - this.table.bottomFrozenRowCount ||
                    this.table.stateManager.hover.cellPos.col < this.table.frozenColCount ||
                    this.table.stateManager.hover.cellPos.col > this.table.colCount - 1 - this.table.rightFrozenColCount
                  : (this.table.options as PivotChartConstructorOptions).indicatorsAsCol //非散点图的话判断是显示横向crosshair还是纵向crosshair
                  ? row !== this.table.stateManager.hover.cellPos.row ||
                    this.table.stateManager.hover.cellPos.col < this.table.frozenColCount ||
                    this.table.stateManager.hover.cellPos.col > this.table.colCount - 1 - this.table.rightFrozenColCount
                  : col !== this.table.stateManager.hover.cellPos.col ||
                    this.table.stateManager.hover.cellPos.row < this.table.frozenRowCount ||
                    this.table.stateManager.hover.cellPos.row >
                      this.table.rowCount - 1 - this.table.bottomFrozenRowCount,
              releaseColumnChartInstance:
                chartType === 'pie'
                  ? false
                  : col !== this.table.stateManager.hover.cellPos.col ||
                    this.table.stateManager.hover.cellPos.row < this.table.frozenRowCount ||
                    this.table.stateManager.hover.cellPos.row >
                      this.table.rowCount - 1 - this.table.bottomFrozenRowCount,
              releaseRowChartInstance:
                chartType === 'pie'
                  ? false
                  : row !== this.table.stateManager.hover.cellPos.row ||
                    this.table.stateManager.hover.cellPos.col < this.table.frozenColCount ||
                    this.table.stateManager.hover.cellPos.col > this.table.colCount - 1 - this.table.rightFrozenColCount
            }
          : undefined
      );
    }
  }
  /**
   * hover 到单元格上 激活该单元格对应的图表实例
   * @param col
   * @param row
   * @returns
   */
  activateChart(col: number, row: number) {
    if (col === -1 || row === -1) {
      return;
    }
    const cellGroup = this.getCell(col, row);
    (cellGroup?.firstChild as any)?.activate?.(this.table);
    return (cellGroup?.firstChild as any)?.activeChartInstance;
  }

  removeInteractionBorder(col: number, row: number) {
    const cellGroup = this.getCell(col, row);
    cellGroup.setAttribute('highlightStroke', undefined);
    cellGroup.setAttribute('highlightStrokeArrayWidth', undefined);
    cellGroup.setAttribute('highlightStrokeArrayColor', undefined);
  }

  createCellSelectBorder(
    start_Col: number,
    start_Row: number,
    end_Col: number,
    end_Row: number,
    selectRangeType: CellSubLocation,
    selectId: string, //整体区域${endRow}-${startCol}${startRow}${endCol}${endRow}作为其编号
    strokes?: boolean[]
  ) {
    createCellSelectBorder(this, start_Col, start_Row, end_Col, end_Row, selectRangeType, selectId, strokes);
  }
  moveSelectingRangeComponentsToSelectedRangeComponents() {
    moveSelectingRangeComponentsToSelectedRangeComponents(this);
  }
  /** 按住shift 则继续上次选中范围 需要将现有的删除掉 */
  deleteLastSelectedRangeComponents() {
    deleteLastSelectedRangeComponents(this);
  }
  deleteAllSelectBorder() {
    deleteAllSelectBorder(this);
    deleteAllSelectingBorder(this);
  }

  updateCellSelectBorder(selectRange: CellRange & { skipBodyMerge?: boolean }, extendSelectRange: boolean = true) {
    updateCellSelectBorder(this, selectRange, extendSelectRange);
  }

  removeFillHandleFromSelectComponents() {
    removeFillHandleFromSelectComponents(this);
  }
  /** 根据select状态重新创建选中range节点 */
  recreateAllSelectRangeComponents() {
    deleteAllSelectBorder(this);
    this.table.stateManager.select.ranges.forEach((cellRange: CellRange) => {
      updateCellSelectBorder(this, cellRange);
      moveSelectingRangeComponentsToSelectedRangeComponents(this);
    });
  }

  /** 普通 body 选区归并只替换参与归并的图元，保留其他选框及最后选择标识。 */
  updateMergedBodySelectRangeComponents(previousRanges: CellRange[]) {
    const ranges = this.table.stateManager.select.ranges;
    const current = new Set(ranges);
    const previous = new Set(previousRanges);
    const lastSelectId = this.lastSelectId;
    const lastUnchanged = ranges[ranges.length - 1] === previousRanges[previousRanges.length - 1];
    for (const range of previousRanges) {
      if (!current.has(range)) {
        deleteSelectedBodyRangeComponent(this, range);
      }
    }
    for (const range of ranges) {
      if (!previous.has(range)) {
        this.updateCellSelectBorder(range);
        this.moveSelectingRangeComponentsToSelectedRangeComponents();
      }
    }
    if (lastUnchanged) {
      this.lastSelectId = lastSelectId;
    }
  }
  /**
   * @description: 列宽调整结果更新列宽
   * @param {number} col
   * @param {number} detaX 改变的宽度值
   * @return {*}
   */
  updateColWidth(
    col: number,
    detaX: number,
    skipUpdateContainer?: boolean,
    skipTableWidthMap?: boolean,
    pendingCornerCustomMergeRanges?: Map<string, CellRange>
  ) {
    updateColWidth(this, col, Math.round(detaX), skipTableWidthMap, pendingCornerCustomMergeRanges);
    // this.updateContainerWidth(col, detaX);
    if (!skipUpdateContainer) {
      // this.updateContainerAttrWidthAndX();
      this.updateContainer({ async: true });
    }
  }

  /**
   * @description: 列宽调整需要修改Chart的尺寸
   * @param {number} col
   * @return {*}
   */
  updateChartSizeForResizeColWidth(col: number) {
    updateChartSizeForResizeColWidth(this, col);
  }

  /**
   * @description: 行高调整需要修改Chart的尺寸
   * @param {number} col
   * @return {*}
   */
  updateChartSizeForResizeRowHeight(row: number) {
    updateChartSizeForResizeRowHeight(this, row);
  }
  /** 更新图表的高亮状态 点击图元或者框选brush选中图元 一般有高亮状态*/
  updateChartState(datum: any, selectedDataMode: 'click' | 'brush' | 'multiple-select') {
    if (this.table.isPivotChart()) {
      if (datum === null || datum === undefined || datum?.length === 0 || Object.keys(datum).length === 0) {
        const brushingChartInstance = getBrushingChartInstance(this);
        if (brushingChartInstance) {
          brushingChartInstance.getChart()?.getComponentsByKey('brush')[0].clearBrushStateAndMask();
        }
        (this.table.options as PivotChartConstructorOptions).chartDimensionLinkage?.clearChartState?.();
      }
      updateChartState(this, datum, selectedDataMode);
    }
  }

  updateCheckboxCellState(col: number, row: number, checked: boolean | 'indeterminate') {
    if ((this.table as any).transpose) {
      this.bodyGroup.children?.forEach((columnGroup: INode) => {
        columnGroup
          .getChildAt(row)
          ?.getChildren()
          .forEach((node: INode) => {
            if (node.name === 'checkbox') {
              if (checked === 'indeterminate') {
                (node as CheckBox).setAttribute('indeterminate', true);
                (node as CheckBox).setAttribute('checked', undefined);
              } else {
                (node as CheckBox).setAttribute('indeterminate', undefined);
                (node as CheckBox).setAttribute('checked', checked);
              }
            }
            // 适配cellType: 'checkbox'与tree: true，并且开启enableTreeCheckbox: true的情况
            if (node.name === 'checkbox-content') {
              if (checked === 'indeterminate') {
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'indeterminate',
                  true
                );
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'checked',
                  undefined
                );
              } else {
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'indeterminate',
                  undefined
                );
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'checked',
                  checked
                );
              }
            }
          });
      });
    } else {
      const columnGroup = this.getColGroup(col);
      columnGroup?.children?.forEach((cellNode: INode) => {
        cellNode.getChildren().find(node => {
          if (node.name === 'checkbox') {
            if (checked === 'indeterminate') {
              (node as CheckBox).setAttribute('indeterminate', true);
              (node as CheckBox).setAttribute('checked', undefined);
            } else {
              (node as CheckBox).setAttribute('indeterminate', undefined);
              (node as CheckBox).setAttribute('checked', checked);
            }
          }
          // 适配cellType: 'checkbox'与tree: true，并且开启enableTreeCheckbox: true的情况
          if (node.name === 'checkbox-content') {
            if (checked === 'indeterminate') {
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'indeterminate',
                true
              );
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'checked',
                undefined
              );
            } else {
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'indeterminate',
                undefined
              );
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'checked',
                checked
              );
            }
          }
        });
      });
    }
  }
  updateHeaderCheckboxCellState(col: number, row: number, checked: boolean | 'indeterminate') {
    if ((this.table as any).transpose) {
      this.rowHeaderGroup.children?.forEach((columnGroup: INode) => {
        columnGroup
          .getChildAt(row)
          .getChildren()
          .forEach((node: INode) => {
            if (node.name === 'checkbox') {
              if (checked === 'indeterminate') {
                (node as CheckBox).setAttribute('indeterminate', true);
                (node as CheckBox).setAttribute('checked', undefined);
              } else {
                (node as CheckBox).setAttribute('indeterminate', undefined);
                (node as CheckBox).setAttribute('checked', checked);
              }
            }
            // 适配cellType: 'checkbox'与tree: true，并且开启enableTreeCheckbox: true的情况
            if (node.name === 'checkbox-content') {
              if (checked === 'indeterminate') {
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'indeterminate',
                  true
                );
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'checked',
                  undefined
                );
              } else {
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'indeterminate',
                  undefined
                );
                ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                  'checked',
                  checked
                );
              }
            }
          });
      });
    } else {
      const columnGroup = this.getColGroup(col, true);
      columnGroup.children?.forEach((cellNode: INode) => {
        cellNode.getChildren().find(node => {
          if (node.name === 'checkbox') {
            if (checked === 'indeterminate') {
              (node as CheckBox).setAttribute('indeterminate', true);
              (node as CheckBox).setAttribute('checked', undefined);
            } else {
              (node as CheckBox).setAttribute('indeterminate', undefined);
              (node as CheckBox).setAttribute('checked', checked);
            }
          }
          // 适配cellType: 'checkbox'与tree: true，并且开启enableTreeCheckbox: true的情况
          if (node.name === 'checkbox-content') {
            if (checked === 'indeterminate') {
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'indeterminate',
                true
              );
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'checked',
                undefined
              );
            } else {
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'indeterminate',
                undefined
              );
              ((node as CheckboxContent)._checkboxGroup.getChildByName('checkbox') as CheckBox).setAttribute(
                'checked',
                checked
              );
            }
          }
        });
      });
    }
  }
  updateAutoColWidth(col: number) {
    this.table.internalProps._widthResizedColMap.delete(col);
    const oldWidth = this.table.getColWidth(col);
    const newWidth = computeColWidth(col, 0, this.table.rowCount - 1, this.table, true);
    if (newWidth !== oldWidth) {
      this.updateColWidth(col, newWidth - oldWidth);
    }
  }

  /*
   * recalculates column width in all autowidth columns
   */
  recalculateColWidths() {
    const table = this.table;

    if (table.widthMode === 'adaptive' || table.autoFillWidth || table.internalProps.transpose) {
      computeColsWidth(this.table, 0, this.table.colCount - 1, true);
    } else {
      table._clearColRangeWidthsMap();
      // left frozen
      if (table.frozenColCount > 0) {
        computeColsWidth(this.table, 0, table.frozenColCount - 1, true);
      }
      // right frozen
      if (table.rightFrozenColCount > 0) {
        computeColsWidth(this.table, table.rightFrozenColCount, table.colCount - 1, true);
      }
      // body
      computeColsWidth(table, this.proxy.colStart, this.proxy.colEnd, true);
    }
  }

  recalculateRowHeights() {
    const table = this.table;
    table.internalProps.useOneRowHeightFillAll = false;
    if (table.heightMode === 'adaptive' || table.autoFillHeight) {
      computeRowsHeight(this.table, 0, this.table.rowCount - 1, true, true);
    } else {
      // top frozen
      if (table.frozenRowCount > 0) {
        computeRowsHeight(this.table, 0, table.frozenRowCount - 1, true, true);
      }
      // bottom frozen
      if (table.bottomFrozenRowCount > 0) {
        computeRowsHeight(this.table, table.bottomFrozenRowCount, table.rowCount - 1, true, true);
      }
      computeRowsHeight(table, this.proxy.rowStart, this.proxy.rowEnd, true, true);
    }
  }

  resize() {
    // reset proxy config
    this.proxy.resize();

    if (this.table.widthMode === 'adaptive' || this.table.autoFillWidth) {
      if (this.table.internalProps._widthResizedColMap.size === 0) {
        //如果没有手动调整过行高列宽 则重新计算一遍并重新分配
        this.recalculateColWidths();
      } else {
        this.dealWidthMode();
      }
    }

    if (this.table.heightMode === 'adaptive') {
      // perf to be optimized:
      // reason to use recalculateRowHeights();
      // 1. error amplification（误差放大） in dealHeightMode when multiple resize
      // 2. width update caused height update dose not have enlarge/reduce number,
      // will cause scale error in dealHeightMode()
      if (this.table.internalProps._heightResizedRowMap.size === 0) {
        this.recalculateRowHeights();
      } else {
        this.dealHeightMode();
      }
      // this.dealHeightMode();
    } else if (this.table.autoFillHeight) {
      this.dealHeightMode();
    }

    // this.dealWidthMode();
    // this.dealHeightMode();
    this.resetFrozen();
    // this.dealFrozen();
    this.updateTableSize();
    this.updateBorderSizeAndPosition();
    this.component.updateScrollBar();
    if (
      this.table.widthMode === 'adaptive' ||
      this.table.heightMode === 'adaptive' ||
      this.table.autoFillWidth ||
      this.table.autoFillHeight ||
      this.table.containerFit?.width ||
      this.table.containerFit?.height
    ) {
      this.updateChartSizeForResizeColWidth(-1);
    }

    this.proxy.progress();
    // this.stage.window.resize(width, height);
    this.updateNextFrame();
  }

  updateTableSize() {
    // 计算内容的实际尺寸
    const contentWidth =
      Math.max(
        this.colHeaderGroup.attribute.width,
        this.bodyGroup.attribute.width,
        this.bottomFrozenGroup.attribute.width,
        0
      ) +
      Math.max(
        this.cornerHeaderGroup.attribute.width,
        this.rowHeaderGroup.attribute.width,
        this.leftBottomCornerGroup.attribute.width,
        0
      ) +
      Math.max(
        this.rightTopCornerGroup.attribute.width,
        this.rightFrozenGroup.attribute.width,
        this.rightBottomCornerGroup.attribute.width,
        0
      );

    const contentHeight =
      Math.max(
        this.colHeaderGroup.attribute.height,
        this.cornerHeaderGroup.attribute.height,
        this.rightTopCornerGroup.attribute.height,
        0
      ) +
      Math.max(
        this.rowHeaderGroup.attribute.height,
        this.bodyGroup.attribute.height,
        this.rightFrozenGroup.attribute.height,
        0
      ) +
      Math.max(
        this.leftBottomCornerGroup.attribute.height,
        this.bottomFrozenGroup.attribute.height,
        this.rightBottomCornerGroup.attribute.height,
        0
      );

    // 处理containerFit模式
    let tableWidth = contentWidth;
    let tableHeight = contentHeight;

    if (this.table.containerFit?.width) {
      // containerFit.width: 表格宽度等于容器宽度
      tableWidth = this.table.tableNoFrameWidth;
    } else {
      // 普通模式：表格宽度不超过容器宽度
      tableWidth = Math.min(this.table.tableNoFrameWidth, contentWidth);
    }

    if (this.table.containerFit?.height) {
      // containerFit.height: 表格高度等于容器高度
      tableHeight = this.table.tableNoFrameHeight;
    } else {
      // 普通模式：表格高度不超过容器高度
      tableHeight = Math.min(this.table.tableNoFrameHeight, contentHeight);
    }

    this.tableGroup.setAttributes({
      x: this.table.tableX,
      y: this.table.tableY,
      width: tableWidth,
      height: tableHeight
    } as any);

    const hasFrozenCols = this.table.frozenColCount > 0;
    const hasRightFrozenCols = this.table.rightFrozenColCount > 0;
    const hasFrozenRows = this.table.frozenRowCount > 0;
    const hasBottomFrozenRows = this.table.bottomFrozenRowCount > 0;

    if (hasBottomFrozenRows) {
      const bottomFrozenRowsHeight = this.table.getBottomFrozenRowsHeight();
      const topFrozenBottom = Math.max(
        this.colHeaderGroup.attribute.y + this.colHeaderGroup.attribute.height,
        this.cornerHeaderGroup.attribute.y + this.cornerHeaderGroup.attribute.height,
        this.rightTopCornerGroup.attribute.y + this.rightTopCornerGroup.attribute.height
      );
      const middleContentBottom = Math.max(
        this.rowHeaderGroup.attribute.y + this.rowHeaderGroup.attribute.height,
        this.bodyGroup.attribute.y + this.bodyGroup.attribute.height,
        this.rightFrozenGroup.attribute.y + this.rightFrozenGroup.attribute.height,
        topFrozenBottom
      );
      const bottomFrozenY = Math.min(this.tableGroup.attribute.height - bottomFrozenRowsHeight, middleContentBottom);
      this.bottomFrozenGroup.setAttribute('y', bottomFrozenY);
      this.leftBottomCornerGroup.setAttributes({
        visible: hasFrozenCols,
        y: bottomFrozenY,
        height: bottomFrozenRowsHeight,
        width: hasFrozenCols ? this.table.getFrozenColsWidth() : 0
      });
      this.rightBottomCornerGroup.setAttributes({
        visible: hasRightFrozenCols,
        x: 0,
        y: bottomFrozenY,
        width: 0,
        height: bottomFrozenRowsHeight
      });
    } else {
      this.leftBottomCornerGroup.setAttributes({
        visible: false,
        width: 0,
        height: 0
      });
      this.rightBottomCornerGroup.setAttributes({
        visible: false,
        width: 0,
        height: 0
      });
    }

    if (hasRightFrozenCols) {
      const rightFrozenColsWidth = this.table.getRightFrozenColsWidth();
      const middleContentRight = Math.max(
        this.colHeaderGroup.attribute.x + this.colHeaderGroup.attribute.width,
        this.bodyGroup.attribute.x + this.bodyGroup.attribute.width,
        this.bottomFrozenGroup.attribute.x + this.bottomFrozenGroup.attribute.width
      );
      const rightFrozenX = Math.min(this.tableGroup.attribute.width - rightFrozenColsWidth, middleContentRight);
      this.rightFrozenGroup.setAttribute('x', rightFrozenX);
      this.rightTopCornerGroup.setAttributes({
        visible: hasFrozenRows,
        x: rightFrozenX,
        width: hasFrozenRows ? rightFrozenColsWidth : 0,
        height: hasFrozenRows ? this.table.getFrozenRowsHeight() : 0
      });
      this.rightBottomCornerGroup.setAttributes({
        visible: hasBottomFrozenRows,
        x: rightFrozenX,
        width: hasBottomFrozenRows ? rightFrozenColsWidth : 0,
        height: hasBottomFrozenRows ? this.table.getBottomFrozenRowsHeight() : 0
      });
    } else {
      this.rightTopCornerGroup.setAttributes({
        visible: false,
        width: 0,
        height: 0
      });
    }

    if (hasBottomFrozenRows && !this.table.containerFit?.height) {
      const actualContentBottom = Math.max(
        this.colHeaderGroup.attribute.y + this.colHeaderGroup.attribute.height,
        this.cornerHeaderGroup.attribute.y + this.cornerHeaderGroup.attribute.height,
        this.rightTopCornerGroup.attribute.y + this.rightTopCornerGroup.attribute.height,
        this.rowHeaderGroup.attribute.y + this.rowHeaderGroup.attribute.height,
        this.bodyGroup.attribute.y + this.bodyGroup.attribute.height,
        this.rightFrozenGroup.attribute.y + this.rightFrozenGroup.attribute.height,
        this.leftBottomCornerGroup.attribute.y + this.leftBottomCornerGroup.attribute.height,
        this.bottomFrozenGroup.attribute.y + this.bottomFrozenGroup.attribute.height,
        this.rightBottomCornerGroup.attribute.y + this.rightBottomCornerGroup.attribute.height
      );

      if (actualContentBottom > 0 && actualContentBottom < this.tableGroup.attribute.height) {
        this.tableGroup.setAttribute('height', actualContentBottom);
      }
    }

    this.updateTableGroupBorder();

    // update dom container size
    this.updateDomContainer();
  }

  updateTableGroupBorder() {
    if (!this.tableGroup.border) {
      return;
    }

    const rectAttributes = this.tableGroup.border?.attribute;
    let borderTop;
    let borderRight;
    let borderBottom;
    let borderLeft;
    if ((rectAttributes as any)?.strokeArrayWidth) {
      borderTop = (rectAttributes as any).strokeArrayWidth
        ? (rectAttributes as any).strokeArrayWidth[0]
        : (rectAttributes.lineWidth as number) ?? 0;
      borderRight = (rectAttributes as any).strokeArrayWidth
        ? (rectAttributes as any).strokeArrayWidth[1]
        : (rectAttributes.lineWidth as number) ?? 0;
      borderBottom = (rectAttributes as any).strokeArrayWidth
        ? (rectAttributes as any).strokeArrayWidth[2]
        : (rectAttributes.lineWidth as number) ?? 0;
      borderLeft = (rectAttributes as any).strokeArrayWidth
        ? (rectAttributes as any).strokeArrayWidth[3]
        : (rectAttributes.lineWidth as number) ?? 0;
    } else {
      borderTop = (rectAttributes?.lineWidth as number) ?? 0;
      borderRight = (rectAttributes?.lineWidth as number) ?? 0;
      borderBottom = (rectAttributes?.lineWidth as number) ?? 0;
      borderLeft = (rectAttributes?.lineWidth as number) ?? 0;
    }
    if (this.tableGroup.border.type === 'rect') {
      if (this.table.theme.frameStyle?.innerBorder) {
        this.tableGroup.border.setAttributes({
          x: this.table.tableX + borderLeft / 2,
          y: this.table.tableY + borderTop / 2,
          width: this.tableGroup.attribute.width - borderLeft / 2 - borderRight / 2,
          height: this.tableGroup.attribute.height - borderTop / 2 - borderBottom / 2
        });
      } else {
        this.tableGroup.border.setAttributes({
          x: this.table.tableX - borderLeft / 2,
          y: this.table.tableY - borderTop / 2,
          width: this.tableGroup.attribute.width + borderLeft / 2 + borderRight / 2,
          height: this.tableGroup.attribute.height + borderTop / 2 + borderBottom / 2
        });
      }
    } else if (this.tableGroup.border.type === 'group') {
      if (this.table.theme.frameStyle?.innerBorder) {
        this.tableGroup.border.setAttributes({
          x: this.table.tableX + borderLeft / 2,
          y: this.table.tableY + borderTop / 2,
          width: this.tableGroup.attribute.width - borderLeft / 2 - borderRight / 2,
          height: this.tableGroup.attribute.height - borderTop / 2 - borderBottom / 2
        });
        (this.tableGroup.border.firstChild as IRect)?.setAttributes({
          x: 0,
          y: 0,
          width: this.tableGroup.attribute.width - borderLeft / 2 - borderRight / 2,
          height: this.tableGroup.attribute.height - borderTop / 2 - borderBottom / 2
        });
      } else {
        this.tableGroup.border.setAttributes({
          x: this.table.tableX - borderLeft / 2,
          y: this.table.tableY - borderTop / 2,
          width: this.tableGroup.attribute.width + borderLeft / 2 + borderRight / 2,
          height: this.tableGroup.attribute.height + borderTop / 2 + borderBottom / 2
        });
        (this.tableGroup.border.firstChild as IRect)?.setAttributes({
          x: borderLeft / 2,
          y: borderTop / 2,
          width: this.tableGroup.attribute.width,
          height: this.tableGroup.attribute.height
        });
      }
    }
  }

  updateRowHeight(
    row: number,
    detaY: number,
    skipTableHeightMap?: boolean,
    pendingCornerCustomMergeRanges?: Map<string, CellRange>
  ) {
    detaY = Math.round(detaY);
    updateRowHeight(this, row, detaY, skipTableHeightMap, pendingCornerCustomMergeRanges);
    this.updateContainerHeight(row, detaY);
  }
  updateRowsHeight(rows: number[], detaYs: number[], skipTableHeightMap?: boolean) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row >= this.proxy.rowStart && row <= this.proxy.rowEnd) {
        const detaY = detaYs[i];
        updateRowHeight(this, row, Math.round(detaY), skipTableHeightMap);
        this._updateContainerHeight(row, detaY);
      }
    }
    // 更新table/header/border高度
    this.updateTableSize();
    this.component.updateScrollBar();

    this.updateNextFrame();
  }
  /**
   * @description: 更新table&header&body高度
   * @return {*}
   */
  updateContainerWidth(col: number, detaX: number) {
    // 更新table/header/border宽度
    if (col < this.frozenColCount) {
      this.rowHeaderGroup.setDeltaWidth(detaX);
      this.cornerHeaderGroup.setDeltaWidth(detaX);
      this.colHeaderGroup.setDeltaX(detaX);
      this.bodyGroup.setDeltaX(detaX);
    } else {
      this.colHeaderGroup.setDeltaWidth(detaX);
      this.bodyGroup.setDeltaWidth(detaX);
    }

    this.updateTableSize();
    this.component.updateScrollBar();

    this.updateNextFrame();
  }
  _updateContainerHeight(row: number, detaY: number) {
    if (row < this.table.frozenRowCount) {
      this.colHeaderGroup.setDeltaHeight(detaY);
      this.cornerHeaderGroup.setDeltaHeight(detaY);
      this.rowHeaderGroup.setDeltaY(detaY);
      this.bodyGroup.setDeltaY(detaY);
      this.table.rightFrozenColCount && this.rightFrozenGroup.setDeltaY(detaY);
    } else if (row >= this.table.rowCount - this.table.bottomFrozenRowCount) {
      this.leftBottomCornerGroup.setDeltaHeight(detaY);
      this.bottomFrozenGroup.setDeltaHeight(detaY);
      this.table.rightFrozenColCount && this.rightBottomCornerGroup.setDeltaHeight(detaY);
    } else {
      this.rowHeaderGroup.setDeltaHeight(detaY);
      this.bodyGroup.setDeltaHeight(detaY);
      this.table.rightFrozenColCount && this.rightFrozenGroup.setDeltaHeight(detaY);
    }
  }
  /**
   * @description: 更新table&header&body高度
   * @return {*}
   */
  updateContainerHeight(row: number, detaY: number) {
    this._updateContainerHeight(row, detaY);
    // 更新table/header/border高度
    this.updateTableSize();
    this.component.updateScrollBar();

    this.updateNextFrame();
  }
  setColWidth(col: number, width: number) {
    const oldWidth = this.table.getColWidth(col);
    if (oldWidth === width) {
      return;
    }
    this.updateColWidth(col, width - oldWidth);
    this.table._clearColRangeWidthsMap(col);
  }

  setRowHeight(row: number, height: number) {
    const oldHeight = this.table.getRowHeight(row);
    if (oldHeight === height) {
      return;
    }
    if (
      (row >= this.proxy.rowStart && row <= this.proxy.rowEnd) || // body
      (row >= this.table.rowCount - this.table.bottomFrozenRowCount && row <= this.table.rowCount - 1) || // bottom
      row < this.table.frozenRowCount
    ) {
      this.updateRowHeight(row, height - oldHeight);
    }
    this.table._clearRowRangeHeightsMap(row);
  }

  /**
   * @description: 设置表格的x位置，滚动中使用
   * @param {number} x
   * @return {*}
   */
  setX(x: number, isEnd = false) {
    this.table.scenegraph.proxy.setX(-x, isEnd);
  }

  /**
   * @description: 更新表格的y位置，滚动中使用
   * @param {number} y
   * @return {*}
   */
  setY(y: number, isEnd = false) {
    this.table.scenegraph.proxy.setY(-y, isEnd);
  }

  /**
   * @description: 更新表格的y位置，滚动中使用
   * @param {number} y
   * @return {*}
   */
  setBodyAndRowHeaderY(y: number) {
    // correct y, avoid scroll out of range
    // border 始终作为最后一个子元素（addChild/appendChild），firstChild 无需过滤
    const firstBodyColGroup = this.bodyGroup.firstChild as Group;
    const firstRowHeaderColGroup = this.rowHeaderGroup.firstChild as Group;
    const firstBodyCell = (firstBodyColGroup?.firstChild as Group) ?? (firstRowHeaderColGroup?.firstChild as Group);
    let lastBodyCell = (firstBodyColGroup?.lastChild ?? firstRowHeaderColGroup?.lastChild) as Group;
    if (lastBodyCell && lastBodyCell.type !== 'group') {
      lastBodyCell = lastBodyCell._prev as Group;
    }
    if (
      y === 0 &&
      firstBodyCell &&
      firstBodyCell.row === this.table.frozenRowCount &&
      firstBodyCell.attribute.y + y < 0
    ) {
      y = -firstBodyCell.attribute.y;
    } else if (
      lastBodyCell &&
      this.table.tableNoFrameHeight < this.table.getAllRowsHeight() &&
      lastBodyCell.row === this.table.rowCount - this.table.bottomFrozenRowCount - 1 &&
      lastBodyCell.attribute.y + this.table.getRowHeight(lastBodyCell.row) + y <
        this.table.tableNoFrameHeight - this.table.getFrozenRowsHeight() - this.table.getBottomFrozenRowsHeight()
    ) {
      y =
        this.table.tableNoFrameHeight -
        this.table.getFrozenRowsHeight() -
        this.table.getBottomFrozenRowsHeight() -
        lastBodyCell.attribute.y -
        this.table.getRowHeight(lastBodyCell.row);
    }
    if (this.colHeaderGroup.attribute.height + y === this.bodyGroup.attribute.y) {
      return;
    }
    this.bodyGroup.setAttribute('y', this.colHeaderGroup.attribute.height + y);
    this.rowHeaderGroup.setAttribute('y', this.cornerHeaderGroup.attribute.height + y);
    this.bodySelectGroup.setAttribute('y', this.bodyGroup.attribute.y);
    this.rowHeaderSelectGroup.setAttribute('y', this.rowHeaderGroup.attribute.y);
    this.colHeaderSelectGroup.setAttribute('y', this.colHeaderGroup.attribute.y);
    this.cornerHeaderSelectGroup.setAttribute('y', this.cornerHeaderGroup.attribute.y);
    if (this.table.rightFrozenColCount > 0) {
      this.rightFrozenGroup.setAttribute('y', this.rightTopCornerGroup.attribute.height + y);
      this.rightFrozenSelectGroup.setAttribute('y', this.rightFrozenGroup.attribute.y);
      this.rightTopCornerSelectGroup.setAttribute('y', this.rightTopCornerGroup.attribute.y);
    }
    if (this.table.bottomFrozenRowCount > 0) {
      this.bottomFrozenSelectGroup.setAttribute('y', this.bottomFrozenGroup.attribute.y);
      this.leftBottomCornerSelectGroup.setAttribute('y', this.leftBottomCornerGroup.attribute.y);
    }
    if (this.table.rightFrozenColCount > 0 && this.table.bottomFrozenRowCount > 0) {
      this.rightBottomCornerSelectGroup.setAttribute('y', this.rightBottomCornerGroup.attribute.y);
    }
    // this.tableGroup.setAttribute('height', this.table.tableNoFrameHeight - y);
    // (this.tableGroup.lastChild as any).setAttribute('width', this.table.tableNoFrameWidth - x);
    this.updateNextFrame();
  }

  /**
   * @description: 更新表格的x位置，滚动中使用
   * @param {number} x
   * @return {*}
   */
  setBodyAndColHeaderX(x: number) {
    // correct x, avoid scroll out of range
    // border 始终作为最后一个子元素（addChild/appendChild），firstChild 无需过滤
    const firstBodyCol = this.bodyGroup.firstChild as Group;
    let lastBodyCol = this.bodyGroup.lastChild as Group;
    if (lastBodyCol && lastBodyCol.type !== 'group') {
      lastBodyCol = lastBodyCol._prev as Group;
    }
    if (x === 0 && firstBodyCol && firstBodyCol.col === this.table.frozenColCount && firstBodyCol.attribute.x + x < 0) {
      x = -firstBodyCol.attribute.x;
    } else if (
      lastBodyCol &&
      this.table.tableNoFrameWidth < this.table.getAllColsWidth() &&
      lastBodyCol.col === this.table.colCount - this.table.rightFrozenColCount - 1 &&
      lastBodyCol.attribute.x + lastBodyCol.attribute.width + x <
        this.table.tableNoFrameWidth - this.table.getFrozenColsWidth() - this.table.getRightFrozenColsWidth()
    ) {
      x =
        this.table.tableNoFrameWidth -
        this.table.getFrozenColsWidth() -
        this.table.getRightFrozenColsWidth() -
        lastBodyCol.attribute.x -
        lastBodyCol.attribute.width;
    }
    if (this.table.options.scrollFrozenCols && x > 0) {
      x = 0;
    }
    if (this.table.getFrozenColsWidth() + x === this.bodyGroup.attribute.x) {
      return;
    }
    this.bodyGroup.setAttribute('x', this.table.getFrozenColsWidth() + x);
    this.colHeaderGroup.setAttribute('x', this.table.getFrozenColsWidth() + x);
    this.bodySelectGroup.setAttribute('x', this.bodyGroup.attribute.x);
    this.colHeaderSelectGroup.setAttribute('x', this.colHeaderGroup.attribute.x);
    this.rowHeaderSelectGroup.setAttribute('x', this.rowHeaderGroup.attribute.x);
    this.cornerHeaderSelectGroup.setAttribute('x', this.cornerHeaderGroup.attribute.x);
    if (this.table.bottomFrozenRowCount > 0) {
      this.bottomFrozenGroup.setAttribute('x', this.table.getFrozenColsWidth() + x);
      this.bottomFrozenSelectGroup.setAttribute('x', this.bottomFrozenGroup.attribute.x);
      this.leftBottomCornerSelectGroup.setAttribute('x', this.leftBottomCornerGroup.attribute.x);
    }
    if (this.table.rightFrozenColCount > 0) {
      this.rightFrozenSelectGroup.setAttribute('x', this.rightFrozenGroup.attribute.x);
      this.rightTopCornerSelectGroup.setAttribute('x', this.rightTopCornerGroup.attribute.x);
    }
    if (this.table.rightFrozenColCount > 0 && this.table.bottomFrozenRowCount > 0) {
      this.rightBottomCornerSelectGroup.setAttribute('x', this.rightBottomCornerGroup.attribute.x);
    }
    this.updateNextFrame();
  }

  /**
   * @description: 完成创建场景树节点后，处理自动行高列宽
   * @return {*}
   */
  afterScenegraphCreated() {
    // this.dealWidthMode();
    // this.dealHeightMode();
    // 处理冻结
    // this.resetFrozen();
    // this.dealFrozen();

    if (!this.isPivot && !(this.table as any).transpose) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    } else if (this.table.options.frozenColCount) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
    } else if (this.table.options.rightFrozenColCount) {
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    } else {
      this.component.setFrozenColumnShadow(-1);
    }
    this.table.stateManager.checkFrozen();
    // this.updateContainerAttrWidthAndX();
    this.updateContainer();

    // 处理frame border
    this.createFrameBorder();
    this.updateBorderSizeAndPosition();

    // 更新滚动条状态
    this.component.updateScrollBar();

    // 处理单元格内容需要textStick的情况  入股这里不处理 只依赖异步proxy progress中处理 会有闪烁问题

    handleTextStick(this.table);

    // // temp add rect
    // const rect = createRect({
    //   x: 200,
    //   y: 200,
    //   width: 100,
    //   height: 100,
    //   fill: 'red',
    //   stroke: 'blue',
    //   lineWidth: 1
    // });
    // this.tableGroup.addChild(rect);
    // deal with animation

    if (this.table.options.animationAppear) {
      dealWithAnimationAppear(this.table);
    }
    if (this.table.options.menu?.contextMenuWorkOnlyCell === false) {
      this.canvasShowMenu();
    }
    // addRecords / setRecords 等数据变更路径可能会 clearCells + recreate scenegraph，
    // 选区组件挂在 overlay 下会被清空，因此需要在场景树重建完成后按 state 重新创建选区图元。
    if (this.table.stateManager.select.ranges?.length) {
      this.recreateAllSelectRangeComponents();
    }
    this.updateNextFrame();
  }

  /**
   * @description: 处理宽度模式
   * @return {*}
   */
  dealWidthMode() {
    const table = this.table;
    if (table.widthMode === 'adaptive') {
      table._clearColRangeWidthsMap();
      const canvasWidth = table.tableNoFrameWidth;
      let actualHeaderWidth = 0;
      let startCol = 0;
      let endCol = table.colCount;
      if (table.widthAdaptiveMode === 'only-body') {
        for (let col = 0; col < table.colCount; col++) {
          if (
            col < table.rowHeaderLevelCount ||
            (table.isPivotChart() && col >= table.colCount - table.rightFrozenColCount)
          ) {
            const colWidth = table.getColWidth(col);
            actualHeaderWidth += colWidth;
          }
        }
        startCol = table.rowHeaderLevelCount;
        endCol = table.isPivotChart() ? table.colCount - table.rightFrozenColCount : table.colCount;
      }

      getAdaptiveWidth(canvasWidth - actualHeaderWidth, startCol, endCol, false, [], table, true);
    } else if (table.autoFillWidth) {
      table._clearColRangeWidthsMap();
      const canvasWidth = table.tableNoFrameWidth;
      let actualHeaderWidth = 0;
      let actualWidth = 0;
      for (let col = 0; col < table.colCount; col++) {
        const colWidth = table.getColWidth(col);
        if (
          table.widthAdaptiveMode === 'only-body' &&
          (col < table.rowHeaderLevelCount ||
            (table.isPivotChart() && col >= table.colCount - table.rightFrozenColCount))
        ) {
          actualHeaderWidth += colWidth;
        }
        actualWidth += colWidth;
      }
      // 如果内容宽度小于canvas宽度，执行adaptive放大
      if (actualWidth < canvasWidth && actualWidth > actualHeaderWidth) {
        let startCol = 0;
        let endCol = table.colCount;
        if (table.widthAdaptiveMode === 'only-body') {
          startCol = table.rowHeaderLevelCount;
          endCol = table.isPivotChart() ? table.colCount - table.rightFrozenColCount : table.colCount;
        }
        getAdaptiveWidth(canvasWidth - actualHeaderWidth, startCol, endCol, false, [], table, true);
      }
    }

    // 更新容器宽度
    let bodyWidth = 0;
    this.bodyGroup.forEachChildrenSkipChild((column: Group) => {
      bodyWidth += column.attribute.width;
    });
    this.bodyGroup.setAttribute('width', bodyWidth);
    let colHeaderWidth = 0;
    this.colHeaderGroup.forEachChildrenSkipChild((column: Group) => {
      colHeaderWidth += column.attribute.width;
    });
    this.colHeaderGroup.setAttribute('width', colHeaderWidth);
    let rowHeaderWidth = 0;
    this.rowHeaderGroup.forEachChildrenSkipChild((column: Group) => {
      rowHeaderWidth += column.attribute.width;
    });
    if (table.options.scrollFrozenCols) {
      rowHeaderWidth = table.getFrozenColsWidth();
    }
    this.rowHeaderGroup.setAttribute('width', rowHeaderWidth);
    let cornerHeaderWidth = 0;
    this.cornerHeaderGroup.forEachChildrenSkipChild((column: Group) => {
      cornerHeaderWidth += column.attribute.width;
    });
    if (table.options.scrollFrozenCols) {
      cornerHeaderWidth = table.getFrozenColsWidth();
    }
    this.cornerHeaderGroup.setAttribute('width', cornerHeaderWidth);
    this.colHeaderGroup.setAttribute('x', this.cornerHeaderGroup.attribute.width);
    this.rowHeaderGroup.setAttribute('y', this.cornerHeaderGroup.attribute.height);
    this.bodyGroup.setAttributes({
      x: this.rowHeaderGroup.attribute.width,
      y: this.colHeaderGroup.attribute.height
    });
  }

  /**
   * @description: 处理高度模式
   * @return {*}
   */
  dealHeightMode() {
    const table = this.table;
    // 处理adaptive高度
    if (table.heightMode === 'adaptive') {
      table._clearRowRangeHeightsMap();
      // const canvasWidth = table.internalProps.canvas.width;
      const columnHeaderHeight = table.getRowsHeight(0, table.columnHeaderLevelCount - 1);
      const bottomHeaderHeight = table.isPivotChart() ? table.getBottomFrozenRowsHeight() : 0;
      const totalDrawHeight = table.tableNoFrameHeight - columnHeaderHeight - bottomHeaderHeight;
      const startRow = table.columnHeaderLevelCount;
      const endRow = table.isPivotChart() ? table.rowCount - table.bottomFrozenRowCount : table.rowCount;
      let actualHeight = 0;
      for (let row = startRow; row < endRow; row++) {
        actualHeight += table.getRowHeight(row);
      }
      const factor = totalDrawHeight / actualHeight;
      for (let row = startRow; row < endRow; row++) {
        let rowHeight;
        if (row === endRow - 1) {
          rowHeight = totalDrawHeight - table.getRowsHeight(startRow, endRow - 2);
        } else {
          rowHeight = Math.round(table.getRowHeight(row) * factor);
        }

        this.setRowHeight(row, rowHeight);
      }
    } else if (table.autoFillHeight) {
      table._clearRowRangeHeightsMap();
      const canvasHeight = table.tableNoFrameHeight;
      let actualHeight = 0;
      let actualHeaderHeight = 0;
      for (let row = 0; row < table.rowCount; row++) {
        const rowHeight = table.getRowHeight(row);
        if (
          row < table.columnHeaderLevelCount ||
          (table.isPivotChart() && row >= table.rowCount - table.bottomFrozenRowCount)
        ) {
          actualHeaderHeight += rowHeight;
        }

        actualHeight += rowHeight;
      }
      // table.scenegraph._dealAutoFillHeightOriginRowsHeight = actualHeight;
      // 如果内容高度小于canvas高度，执行adaptive放大
      if (
        (this._dealAutoFillHeightOriginRowsHeight ?? actualHeight) < canvasHeight &&
        actualHeight - actualHeaderHeight > 0
      ) {
        const startRow = table.columnHeaderLevelCount;
        const endRow = table.isPivotChart() ? table.rowCount - table.bottomFrozenRowCount : table.rowCount;
        const factor = (canvasHeight - actualHeaderHeight) / (actualHeight - actualHeaderHeight);
        for (let row = startRow; row < endRow; row++) {
          let rowHeight;
          if (row === endRow - 1) {
            rowHeight = canvasHeight - actualHeaderHeight - table.getRowsHeight(startRow, endRow - 2);
          } else {
            rowHeight = Math.round(table.getRowHeight(row) * factor);
          }
          this.setRowHeight(row, rowHeight);
        }
      }
    }
  }

  /**
   * @description: 处理冻结
   * @return {*}
   */
  dealFrozen() {
    dealFrozen(this);
  }

  /**
   * @description: 还原冻结
   * @return {*}
   */
  resetFrozen() {
    resetFrozen(this);
  }

  resetRowFrozen() {
    resetRowFrozen(this);
  }

  /**
   * @description: 判断指定列更新宽度时，其中单元格是否会更新宽度；如果更新宽度，返回true
   * @param {Group} columnGroup
   * @param {number} detaRow columnGroup内的index与row的差值，列表头为0；行表头和内容为table.frozenRowCount
   * @param {number} col
   * @return {*}
   */
  updateCellLayoutWidthCertainWidth(columnGroup: Group, detaRow: number, col: number) {
    const width = columnGroup.attribute.width;
    let isUpdate = false;
    columnGroup.forEachChildren((cellGroup: Group, row: number) => {
      row += detaRow;
      const mergeInfo = getCellMergeInfo(this.table, col, row);
      if (mergeInfo) {
        cellGroup = this.getCell(mergeInfo.start.col, mergeInfo.start.row);
        // cellGroup.setAttribute('width', width);
      } else {
        cellGroup.setAttribute('width', width);
      }
      const headerStyle = this.table._getCellStyle(col, row);
      const padding = getQuadProps(getProp('padding', headerStyle, col, row, this.table));

      // const text = cellGroup.getChildAt(1) as Text;
      const text = cellGroup.getChildByName('text') as Text;
      let oldCellHeight = 0;
      let newCellHeight = 0;
      if (text) {
        oldCellHeight = text.AABBBounds.height() + (padding[0] + padding[2]);
        text.setAttribute('maxLineWidth', width - (padding[1] + padding[3]));
        newCellHeight = text.AABBBounds.height() + (padding[0] + padding[2]);
      } else {
        const group = cellGroup.getChildAt(1) as any;
        oldCellHeight = group.AABBBounds.height() + (padding[0] + padding[2]);
        group._cellWidth = width - (padding[1] + padding[3]);
        group.layout();
        newCellHeight = group.AABBBounds.height() + (padding[0] + padding[2]);
      }
      const rowHeight = this.table.getRowHeight(row);

      if (cellGroup.attribute.height !== newCellHeight) {
        cellGroup.setAttribute('height', newCellHeight);
        if (rowHeight === oldCellHeight) {
          // 当前行由本单元格高度撑起，更新本行行高
          isUpdate = true;
        } else if (newCellHeight > rowHeight) {
          // 当前行不由本单元格高度撑起，只在本单元格高度高于当前行高度时更新本行行高
          isUpdate = true;
        }
      }
    });
    return isUpdate;
  }

  /**
   * @description: 更新某列到其他列位置
   * @param {number} colSource 原始列col
   * @param {number} colTarget 目标列col
   * @return {*}
   */
  updateHeaderPosition(
    updateColStart: number,
    updateColEnd: number,
    updateRowStart: number,
    updateRowEnd: number,
    moveType: 'column' | 'row'
    // sourceMergeInfo: false | CellRange,
    // targetMergeInfo: false | CellRange
  ) {
    moveHeaderPosition(updateColStart, updateColEnd, updateRowStart, updateRowEnd, moveType, this.table);
  }

  updateContainerAttrWidthAndX() {
    const frozenStartX = -(this.table.getFrozenColsScrollLeft?.() ?? 0);
    const frozenViewportWidth = this.table.getFrozenColsWidth();
    const rightFrozenStartX =
      -this.table.getRightFrozenColsOffset() + (this.table.getRightFrozenColsScrollLeft?.() ?? 0);
    const rightFrozenContentWidth = this.table.getRightFrozenColsContentWidth();
    // rightFrozenStartX 需要同时考虑“右冻结内容溢出量”与“右冻结滚动位置”：
    // - 右冻结内容默认是贴在最右侧的，因此需要先整体向左偏移 offset（使右侧内容尾部对齐视口）
    // - 再加上 scrollLeft（在视口内左右移动查看隐藏的列）
    // 更新各列x&col
    updateContainerChildrenX(this.cornerHeaderGroup, frozenStartX);
    updateContainerChildrenX(this.rowHeaderGroup, frozenStartX);
    const colHeaderX =
      this.colHeaderGroup.hasChildNodes() && this.colHeaderGroup.firstChild
        ? updateContainerChildrenX(
            this.colHeaderGroup,
            (this.colHeaderGroup.firstChild as any).col > 0
              ? this.table.getColsWidth(this.table.frozenColCount ?? 0, (this.colHeaderGroup.firstChild as any).col - 1)
              : 0
          )
        : 0;
    const bodyX =
      this.bodyGroup.hasChildNodes() && this.bodyGroup.firstChild
        ? updateContainerChildrenX(
            this.bodyGroup,
            (this.bodyGroup.firstChild as any).col > 0
              ? this.table.getColsWidth(this.table.frozenColCount ?? 0, (this.bodyGroup.firstChild as any).col - 1)
              : 0
          )
        : 0;
    if (this.rightFrozenGroup.childrenCount > 0) {
      updateContainerChildrenX(this.rightFrozenGroup, rightFrozenStartX);
    }

    this.bottomFrozenGroup.hasChildNodes() &&
      this.bottomFrozenGroup.firstChild &&
      updateContainerChildrenX(
        this.bottomFrozenGroup,
        (this.bottomFrozenGroup.firstChild as any).col > 0
          ? this.table.getColsWidth(this.table.frozenColCount ?? 0, (this.bottomFrozenGroup.firstChild as any).col - 1)
          : 0
      );
    updateContainerChildrenX(this.leftBottomCornerGroup, frozenStartX);
    updateContainerChildrenX(this.rightTopCornerGroup, rightFrozenStartX);
    updateContainerChildrenX(this.rightBottomCornerGroup, rightFrozenStartX);

    // 更新容器
    this.cornerHeaderGroup.setDeltaWidth(frozenViewportWidth - this.cornerHeaderGroup.attribute.width);
    this.leftBottomCornerGroup.setDeltaWidth(frozenViewportWidth - this.leftBottomCornerGroup.attribute.width);
    //TODO 可能有影响
    this.colHeaderGroup.setDeltaWidth(colHeaderX - this.colHeaderGroup.attribute.width);
    // this.rightFrozenGroup.setDeltaWidth(colHeaderX - this.table.getRightFrozenColsWidth());
    this.rowHeaderGroup.setDeltaWidth(frozenViewportWidth - this.rowHeaderGroup.attribute.width);
    this.bottomFrozenGroup.setDeltaWidth(colHeaderX - this.bottomFrozenGroup.attribute.width);
    this.rightFrozenGroup.setDeltaWidth(rightFrozenContentWidth - this.rightFrozenGroup.attribute.width);
    this.rightTopCornerGroup.setDeltaWidth(rightFrozenContentWidth - this.rightTopCornerGroup.attribute.width);
    this.rightBottomCornerGroup.setDeltaWidth(rightFrozenContentWidth - this.rightBottomCornerGroup.attribute.width);
    this.bodyGroup.setDeltaWidth(bodyX - this.bodyGroup.attribute.width);
    this.colHeaderGroup.setAttribute('x', this.cornerHeaderGroup.attribute.width);
    this.bottomFrozenGroup.setAttribute('x', this.table.getFrozenColsWidth());
    this.bodyGroup.setAttribute('x', this.rowHeaderGroup.attribute.width);
  }

  setFrozenColsScrollLeft(left: number) {
    const frozenStartX = -left;
    updateContainerChildrenX(this.cornerHeaderGroup, frozenStartX);
    updateContainerChildrenX(this.rowHeaderGroup, frozenStartX);
    updateContainerChildrenX(this.leftBottomCornerGroup, frozenStartX);
    this.updateNextFrame();
  }

  setRightFrozenColsScrollLeft(left: number) {
    // rightStartX 以“右冻结内容右对齐”为基准，再叠加 scrollLeft 在视口内平移
    const rightStartX = -this.table.getRightFrozenColsOffset() + left;
    updateContainerChildrenX(this.rightFrozenGroup, rightStartX);
    updateContainerChildrenX(this.rightTopCornerGroup, rightStartX);
    updateContainerChildrenX(this.rightBottomCornerGroup, rightStartX);
    this.updateNextFrame();
  }

  updateContainerAttrHeightAndY() {
    for (let i = 0; i < this.cornerHeaderGroup.children.length; i++) {
      updateContainerChildrenY(this.cornerHeaderGroup.children[i] as Group, 0);
    }
    for (let i = 0; i < this.colHeaderGroup.children.length; i++) {
      updateContainerChildrenY(this.colHeaderGroup.children[i] as Group, 0);
    }
    for (let i = 0; i < this.rightTopCornerGroup.children.length; i++) {
      updateContainerChildrenY(this.rightTopCornerGroup.children[i] as Group, 0);
    }
    for (let i = 0; i < this.rowHeaderGroup.children.length; i++) {
      this.rowHeaderGroup.children[i].firstChild &&
        updateContainerChildrenY(
          this.rowHeaderGroup.children[i] as Group,
          (this.rowHeaderGroup.children[i].firstChild as Group).row > 0
            ? this.table.getRowsHeight(
                this.table.frozenRowCount ?? 0,
                (this.rowHeaderGroup.children[i].firstChild as Group).row - 1
              )
            : 0
        );
    }
    for (let i = 0; i < this.bodyGroup.children.length; i++) {
      this.bodyGroup.children[i].firstChild &&
        updateContainerChildrenY(
          this.bodyGroup.children[i] as Group,
          (this.bodyGroup.children[i].firstChild as Group).row > 0
            ? this.table.getRowsHeight(
                this.table.frozenRowCount ?? 0,
                (this.bodyGroup.children[i].firstChild as Group).row - 1
              )
            : 0
        );
    }
    for (let i = 0; i < this.rightFrozenGroup.children.length; i++) {
      this.rightFrozenGroup.children[i].firstChild &&
        updateContainerChildrenY(
          this.rightFrozenGroup.children[i] as Group,
          (this.rightFrozenGroup.children[i].firstChild as Group).row > 0
            ? this.table.getRowsHeight(
                this.table.frozenRowCount ?? 0,
                (this.rightFrozenGroup.children[i].firstChild as Group).row - 1
              )
            : 0
        );
    }
    for (let i = 0; i < this.leftBottomCornerGroup.children.length; i++) {
      updateContainerChildrenY(this.leftBottomCornerGroup.children[i] as Group, 0);
    }
    for (let i = 0; i < this.bottomFrozenGroup.children.length; i++) {
      updateContainerChildrenY(this.bottomFrozenGroup.children[i] as Group, 0);
    }
    for (let i = 0; i < this.rightBottomCornerGroup.children.length; i++) {
      updateContainerChildrenY(this.rightBottomCornerGroup.children[i] as Group, 0);
    }
  }
  updateContainer(
    updateConfig: { async?: boolean; needUpdateCellY?: boolean } = { async: false, needUpdateCellY: false }
  ) {
    if (updateConfig.async) {
      if (!this._needUpdateContainer) {
        this._needUpdateContainer = true;
        setTimeout(() => {
          if (!this._needUpdateContainer || this.clear) {
            this._needUpdateContainer = false;
            return;
          }
          this.updateContainerSync(updateConfig.needUpdateCellY ?? false);
        }, 0);
      }
    } else {
      this._needUpdateContainer = true;
      this.updateContainerSync(updateConfig.needUpdateCellY ?? false);
    }
  }

  updateContainerSync(needUpdateCellY: boolean = false) {
    if (!this._needUpdateContainer) {
      return;
    }
    this._needUpdateContainer = false;
    this.updateContainerAttrWidthAndX();
    if (needUpdateCellY) {
      this.updateContainerAttrHeightAndY();
    }
    this.updateTableSize();
    this.syncSelectOverlayGroups();
    this.component.updateScrollBar();

    // this.updateDomContainer();

    this.updateNextFrame();
  }

  syncSelectOverlayGroups() {
    this.bodySelectGroup.setAttributes({
      x: this.bodyGroup.attribute.x,
      y: this.bodyGroup.attribute.y,
      width: this.bodyGroup.attribute.width,
      height: this.bodyGroup.attribute.height
    });
    this.rowHeaderSelectGroup.setAttributes({
      x: this.rowHeaderGroup.attribute.x,
      y: this.rowHeaderGroup.attribute.y,
      width: this.rowHeaderGroup.attribute.width,
      height: this.rowHeaderGroup.attribute.height
    });
    this.colHeaderSelectGroup.setAttributes({
      x: this.colHeaderGroup.attribute.x,
      y: this.colHeaderGroup.attribute.y,
      width: this.colHeaderGroup.attribute.width,
      height: this.colHeaderGroup.attribute.height
    });
    this.cornerHeaderSelectGroup.setAttributes({
      x: this.cornerHeaderGroup.attribute.x,
      y: this.cornerHeaderGroup.attribute.y,
      width: this.cornerHeaderGroup.attribute.width,
      height: this.cornerHeaderGroup.attribute.height
    });

    this.rightFrozenSelectGroup.setAttributes({
      x: this.rightFrozenGroup.attribute.x,
      y: this.rightFrozenGroup.attribute.y,
      width: this.rightFrozenGroup.attribute.width,
      height: this.rightFrozenGroup.attribute.height,
      visible: this.rightFrozenGroup.attribute.visible
    });
    this.bottomFrozenSelectGroup.setAttributes({
      x: this.bottomFrozenGroup.attribute.x,
      y: this.bottomFrozenGroup.attribute.y,
      width: this.bottomFrozenGroup.attribute.width,
      height: this.bottomFrozenGroup.attribute.height,
      visible: this.bottomFrozenGroup.attribute.visible
    });
    this.rightTopCornerSelectGroup.setAttributes({
      x: this.rightTopCornerGroup.attribute.x,
      y: this.rightTopCornerGroup.attribute.y,
      width: this.rightTopCornerGroup.attribute.width,
      height: this.rightTopCornerGroup.attribute.height,
      visible: this.rightTopCornerGroup.attribute.visible
    });
    this.leftBottomCornerSelectGroup.setAttributes({
      x: this.leftBottomCornerGroup.attribute.x,
      y: this.leftBottomCornerGroup.attribute.y,
      width: this.leftBottomCornerGroup.attribute.width,
      height: this.leftBottomCornerGroup.attribute.height,
      visible: this.leftBottomCornerGroup.attribute.visible
    });
    this.rightBottomCornerSelectGroup.setAttributes({
      x: this.rightBottomCornerGroup.attribute.x,
      y: this.rightBottomCornerGroup.attribute.y,
      width: this.rightBottomCornerGroup.attribute.width,
      height: this.rightBottomCornerGroup.attribute.height,
      visible: this.rightBottomCornerGroup.attribute.visible
    });
  }

  getSelectOverlayGroup(selectRangeType: CellSubLocation): Group {
    switch (selectRangeType) {
      case 'body':
        return this.bodySelectGroup;
      case 'rowHeader':
        return this.rowHeaderSelectGroup;
      case 'bottomFrozen':
        return this.bottomFrozenSelectGroup;
      case 'columnHeader':
        return this.colHeaderSelectGroup;
      case 'rightFrozen':
        return this.rightFrozenSelectGroup;
      case 'rightTopCorner':
        return this.rightTopCornerSelectGroup;
      case 'leftBottomCorner':
        return this.leftBottomCornerSelectGroup;
      case 'rightBottomCorner':
        return this.rightBottomCornerSelectGroup;
      case 'cornerHeader':
      default:
        return this.cornerHeaderSelectGroup;
    }
  }

  updateCellContentWhileResize(col: number, row: number) {
    const isVtableMerge = this.table.getCellRawRecord(col, row)?.vtableMerge;

    const type = isVtableMerge ? 'text' : this.table.getCellType(col, row);
    const cellGroup = this.getCell(col, row);
    if (type === 'image' || type === 'video' || type === 'audio') {
      updateImageCellContentWhileResize(cellGroup, col, row, 0, 0, this.table);
    }
  }

  /**
   * @description: 创建table&header&body的border
   * @return {*}
   */
  createFrameBorder() {
    // 更新宽高
    this.updateTableSize();
    // this.tableGroup.setAttributes({
    //   width: Math.min(
    //     this.table.tableNoFrameWidth,
    //     (this.colHeaderGroup.attribute.width ?? 0) + (this.cornerHeaderGroup.attribute.width ?? 0)
    //   ),
    //   height: Math.min(
    //     this.table.tableNoFrameHeight,
    //     (this.colHeaderGroup.attribute.height ?? 0) + (this.bodyGroup.attribute.height ?? 0)
    //   ),
    // } as any);

    const isListTableWithFrozen = !this.isPivot && !this.table.internalProps.transpose;

    // 设置border
    createFrameBorder(
      this.bodyGroup,
      this.table.theme.bodyStyle.frameStyle,
      this.bodyGroup.role,
      isListTableWithFrozen ? [true, true, true, false] : undefined
    );
    createFrameBorder(
      this.rowHeaderGroup,
      this.isPivot
        ? this.table.theme.rowHeaderStyle.frameStyle
        : this.table.internalProps.transpose
        ? this.table.theme.rowHeaderStyle.frameStyle
        : this.table.theme.bodyStyle.frameStyle,
      this.rowHeaderGroup.role,
      isListTableWithFrozen ? [true, false, true, true] : undefined
    );
    createFrameBorder(
      this.colHeaderGroup,
      this.table.theme.headerStyle.frameStyle, // 透视表的主题中没有colHeaderStyle，直接使用headerStyle
      this.colHeaderGroup.role,
      isListTableWithFrozen ? [true, true, true, false] : undefined
    );
    createFrameBorder(
      this.cornerHeaderGroup,
      this.isPivot ? this.table.theme.cornerHeaderStyle.frameStyle : this.table.theme.headerStyle.frameStyle,
      this.cornerHeaderGroup.role,
      isListTableWithFrozen ? [true, false, true, true] : undefined
    );
    this.table.theme.cornerLeftBottomCellStyle?.frameStyle &&
      createFrameBorder(
        this.leftBottomCornerGroup,
        this.table.theme.cornerLeftBottomCellStyle.frameStyle,
        this.leftBottomCornerGroup.role,
        isListTableWithFrozen ? [true, false, true, true] : undefined
      );
    this.table.theme.bottomFrozenStyle?.frameStyle &&
      createFrameBorder(
        this.bottomFrozenGroup,
        this.table.theme.bottomFrozenStyle.frameStyle,
        this.bottomFrozenGroup.role,
        isListTableWithFrozen ? [true, true, true, false] : undefined
      );
    this.table.theme.rightFrozenStyle?.frameStyle &&
      createFrameBorder(
        this.rightFrozenGroup,
        this.table.theme.rightFrozenStyle.frameStyle,
        this.rightFrozenGroup.role,
        undefined
      );
    this.table.theme.cornerRightTopCellStyle?.frameStyle &&
      createFrameBorder(
        this.rightTopCornerGroup,
        this.table.theme.cornerRightTopCellStyle.frameStyle,
        this.rightTopCornerGroup.role,
        undefined
      );
    this.table.theme.cornerRightBottomCellStyle?.frameStyle &&
      createFrameBorder(
        this.rightBottomCornerGroup,
        this.table.theme.cornerRightBottomCellStyle.frameStyle,
        this.rightBottomCornerGroup.role,
        undefined
      );

    createFrameBorder(this.tableGroup, this.table.theme.frameStyle, this.tableGroup.role, undefined);
  }

  /**
   * @description: 获取当前位置的列宽调整信息
   * @param {number} abstractX
   * @param {number} abstractY
   * @param {Group} cellGroup
   * @param {*} offset
   * @return {*}
   */
  getResizeColAt(
    abstractX: number,
    abstractY: number,
    cellGroup?: Group
  ): { col: number; row: number; x?: number; rightFrozen?: boolean } {
    const offset = this.table.theme.columnResize.resizeHotSpotSize / 2;
    let cell: { col: number; row: number; x?: number; rightFrozen?: boolean };
    if (!cellGroup) {
      const drawRange = this.table.getDrawRange();
      if (abstractY >= drawRange.top && abstractY <= drawRange.bottom) {
        // to do: 处理最后一列外调整列宽
        cell = this.table.getCellAtRelativePosition(abstractX - offset, abstractY);
        if (cell.col === this.table.colCount - 1) {
          return cell;
        }
      }
      return { col: -1, row: -1 };
    }

    if (!cellGroup.stage) {
      return { col: -1, row: -1 };
    }

    if (abstractX < cellGroup.globalAABBBounds.x1 + offset) {
      cell = { col: cellGroup.col - 1, row: cellGroup.row, x: cellGroup.globalAABBBounds.x1 };
    } else if (cellGroup.globalAABBBounds.x2 - offset < abstractX) {
      cell = { col: cellGroup.col, row: cellGroup.row, x: cellGroup.globalAABBBounds.x2 };
    }
    if (
      cell &&
      this.table.rightFrozenColCount > 0 &&
      // cell.col === this.table.colCount - this.table.rightFrozenColCount - 1 &&
      cell.col >= this.table.colCount - this.table.rightFrozenColCount - 1 &&
      this.table.tableNoFrameWidth -
        this.table.getFrozenColsWidth() -
        this.table.getRightFrozenColsWidth() +
        this.table.scrollLeft <
        this.bodyGroup.attribute.width
    ) {
      // 有右侧冻结列，并且横向没有滚动到最右侧时，右侧冻结列左侧调整对只对右侧冻结列生效
      cell.col = cell.col + 1;
      cell.rightFrozen = true;
    }

    if (cell) {
      return cell;
    }
    // }
    return { col: -1, row: -1 };
  }

  getResizeRowAt(abstractX: number, abstractY: number, cellGroup?: Group) {
    const offset = this.table.theme.columnResize.resizeHotSpotSize / 2;
    if (!cellGroup) {
      // to do: 处理最后一列外调整列宽
    } else {
      let cell: { col: number; row: number; y?: number; bottomFrozen?: boolean };
      if (abstractY < cellGroup.globalAABBBounds.y1 + offset) {
        cell = { col: cellGroup.col, row: cellGroup.row - 1, y: cellGroup.globalAABBBounds.y1 };
      } else if (cellGroup.globalAABBBounds.y2 - offset < abstractY) {
        cell = { col: cellGroup.col, row: cellGroup.row, y: cellGroup.globalAABBBounds.y2 };
      }
      if (
        cell &&
        this.table.bottomFrozenRowCount > 0 &&
        // cell.row === this.table.rowCount - this.table.bottomFrozenRowCount - 1 &&
        cell.row >= this.table.rowCount - this.table.bottomFrozenRowCount - 1 &&
        this.table.tableNoFrameHeight -
          this.table.getFrozenRowsHeight() -
          this.table.getBottomFrozenRowsHeight() +
          this.table.scrollTop <
          this.bodyGroup.attribute.height
      ) {
        // 有下侧冻结行，并且纵向没有滚动到最下侧时，下侧冻结行左侧调整对只对下侧冻结行生效
        cell.row = cell.row + 1;
        cell.bottomFrozen = true;
      }
      if (cell) {
        return cell;
      }
    }
    return { col: -1, row: -1 };
  }

  updateFrozen() {
    if (this.clear) {
      return;
    }
    this.resetFrozen();
    // this.dealFrozen();
    this.component.updateScrollBar();
  }

  updateRowFrozen() {
    if (this.clear) {
      return;
    }
    this.resetRowFrozen();
    // this.dealFrozen();
    this.component.updateScrollBar();
  }

  dealWidthRightFrozen(rightFrozenColCount: number) {
    if (this.clear) {
      this.table.internalProps.rightFrozenColCount = rightFrozenColCount;
      return;
    }
    dealRightFrozen(rightFrozenColCount, this);
  }
  dealWidthBottomFrozen(bottomFrozenRowCount: number) {
    if (this.clear) {
      this.table.internalProps.bottomFrozenRowCount = bottomFrozenRowCount;
      return;
    }
    dealBottomFrozen(bottomFrozenRowCount, this);
  }

  updateBorderSizeAndPosition() {
    if (this.bodyGroup.border) {
      this.bodyGroup.appendChild(this.bodyGroup.border);
      updateFrameBorderSize(this.bodyGroup);
      if (this.rowHeaderGroup.attribute.width === 0) {
        updateFrameBorder(this.bodyGroup, this.table.theme.bodyStyle.frameStyle);
      } else {
        updateFrameBorder(this.bodyGroup, this.table.theme.bodyStyle.frameStyle);
      }
    }
    if (this.colHeaderGroup.border) {
      this.colHeaderGroup.appendChild(this.colHeaderGroup.border);
      updateFrameBorderSize(this.colHeaderGroup);
      if (this.cornerHeaderGroup.attribute.width === 0) {
        updateFrameBorder(this.colHeaderGroup, this.table.theme.headerStyle.frameStyle);
      } else {
        updateFrameBorder(this.colHeaderGroup, this.table.theme.headerStyle.frameStyle);
      }
    }
    if (this.rowHeaderGroup.border) {
      this.rowHeaderGroup.appendChild(this.rowHeaderGroup.border);
      updateFrameBorderSize(this.rowHeaderGroup);
    }
    if (this.cornerHeaderGroup.border) {
      this.cornerHeaderGroup.appendChild(this.cornerHeaderGroup.border);
      updateFrameBorderSize(this.cornerHeaderGroup);
    }
    if (this.leftBottomCornerGroup.border) {
      this.leftBottomCornerGroup.appendChild(this.leftBottomCornerGroup.border);
      updateFrameBorderSize(this.leftBottomCornerGroup);
    }
    if (this.bottomFrozenGroup.border) {
      this.bottomFrozenGroup.appendChild(this.bottomFrozenGroup.border);
      updateFrameBorderSize(this.bottomFrozenGroup);
    }
    if (this.rightFrozenGroup.border) {
      this.rightFrozenGroup.appendChild(this.rightFrozenGroup.border);
      updateFrameBorderSize(this.rightFrozenGroup);
    }
    if (this.rightTopCornerGroup.border) {
      this.rightTopCornerGroup.appendChild(this.rightTopCornerGroup.border);
      updateFrameBorderSize(this.rightTopCornerGroup);
    }
    if (this.rightBottomCornerGroup.border) {
      this.rightBottomCornerGroup.appendChild(this.rightBottomCornerGroup.border);
      updateFrameBorderSize(this.rightBottomCornerGroup);
    }

    updateCornerRadius(this.table);
  }

  sortCell() {
    if (this.isPivot) {
      // 透视表外部处理排序
    } else if ((this.table as any).transpose) {
      this.proxy.sortCellHorizontal();
    } else {
      this.proxy.sortCellVertical();
    }
  }

  getCellOverflowText(col: number, row: number): string | null {
    const cellGroup = this.getCell(col, row);
    const text = cellGroup.getChildByName('text', true) as unknown as Text | RichText;

    if (text && text.type === 'text') {
      if ((text.attribute as any).moreThanMaxCharacters) {
        return this.table.getCellValue(col, row);
      }
      // const textAttributeStr = isArray(text.attribute.text)
      //   ? text.attribute.text.join('')
      //   : (text.attribute.text as string);
      // let cacheStr = '';
      // if (isString(text.cache.clipedText)) {
      //   cacheStr = text.cache.clipedText;
      // } else {
      //   (text.cache as ITextCache).layoutData?.lines?.forEach((line: any) => {
      //     cacheStr += line.str;
      //   });
      // }
      // if (cacheStr !== textAttributeStr) {
      //   // return textAttributeStr;
      //   return this.table.getCellValue(col, row);
      // }

      if (text.cliped) {
        return this.table.getCellValue(col, row);
      }
    } else if (text && text.type === 'richtext') {
      const richtext = text;
      if (
        richtext.attribute.ellipsis &&
        richtext._frameCache &&
        richtext.attribute.height < richtext._frameCache.actualHeight
      ) {
        const textConfig = richtext.attribute.textConfig.find((item: any) => item.text);
        // return (textConfig as any).text as string;
        return this.table.getCellValue(col, row);
      }
    }
    return null;
  }

  updateDrill(visible: boolean, x: number, y: number, drillDown: boolean, drillUp: boolean) {
    this.component.drillIcon.update(visible, x, y, drillDown, drillUp, this);
  }

  updateCellContent(col: number, row: number, forceFastUpdate: boolean = false) {
    if (this.clear) {
      return undefined;
    }
    const cell = updateCell(col, row, this.table, undefined, undefined, forceFastUpdate);
    if (cell) {
      (cell as any)._vtableTextHighlightLayoutDirty = false;
      (cell as any)._vtableTextHighlightRevision =
        this.table.hasCellTextHighlight && !this.table.isCellTextHighlightVisible(col, row)
          ? -1
          : this.table.cellTextHighlightRenderRevision;
    }
    return cell;
  }

  setPixelRatio(pixelRatio: number) {
    // this.stage.setDpr(pixelRatio);
    // 这里因为本时刻部分节点有更新bounds标记，直接render回导致开启DirtyBounds，无法完整重绘画布；
    // 所以这里先关闭DirtyBounds，等待下一帧再开启
    this.stage.disableDirtyBounds();
    this.stage.window.setDpr(pixelRatio);
    this.stage.render();
    this.stage.enableDirtyBounds();
  }

  updateRow(
    removeCells: CellAddress[],
    addCells: CellAddress[],
    updateCells: CellAddress[] = [],
    recalculateColWidths: boolean = true,
    skipUpdateProxy?: boolean
  ) {
    this.table.internalProps.layoutMap.clearCellRangeMap();
    this.table.internalProps.useOneRowHeightFillAll = false;
    const addRows = deduplication(addCells.map(cell => cell.row)).sort((a, b) => a - b);
    const updateRows = deduplication(updateCells.map(cell => cell.row)).sort((a, b) => a - b);
    //这个值是后续为了autoFillHeight判断逻辑中用到的 判断是否更新前是未填满的情况
    const isNotFillHeight =
      this.table.getAllRowsHeight() -
        [...addRows, ...updateRows].reduce((tolHeight, rowNumber) => {
          return tolHeight + this.table.getRowHeight(rowNumber);
        }, 0) <=
      this.table.tableNoFrameHeight;

    // add or move rows
    updateRow(removeCells, addCells, updateCells, this.table, skipUpdateProxy);

    // update column width and row height

    recalculateColWidths && this.recalculateColWidths();

    // this.recalculateRowHeights();

    if (
      this.table.heightMode === 'adaptive' ||
      (this.table.autoFillHeight && (this.table.getAllRowsHeight() <= this.table.tableNoFrameHeight || isNotFillHeight))
    ) {
      this.table.scenegraph.recalculateRowHeights();
    } else if (this.table.isAutoRowHeight(this.table.columnHeaderLevelCount)) {
      // if (updateCells.length > 0) {
      //   this.table.scenegraph.recalculateRowHeights();
      // }
      for (let i = 0; i < updateRows.length; i++) {
        const row = updateRows[i];
        // const oldHeight = this.table.getRowHeight(row);
        const oldHeight = this.table.rowHeightsMap.get(row); // 避免在小数情况下的自动取整
        const newHeight = computeRowHeight(row, 0, this.table.colCount - 1, this.table);
        if (
          (row >= this.proxy.rowStart && row <= this.proxy.rowEnd) ||
          (row >= this.table.rowCount - this.table.bottomFrozenRowCount && row <= this.table.rowCount - 1)
        ) {
          this.table.scenegraph.updateRowHeight(row, newHeight - oldHeight);
        }
      }
    }
    // check frozen status
    this.table.stateManager.checkFrozen();

    // update frozen shadow
    if (!this.isPivot && !(this.table as any).transpose) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    } else if (this.table.options.frozenColCount) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
    } else if (this.table.options.rightFrozenColCount) {
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    }

    this.component.updateScrollBar();

    // rerender
    this.updateNextFrame();
  }
  updateCol(removeCells: CellAddress[], addCells: CellAddress[], updateCells: CellAddress[] = []) {
    // add or move rows
    updateCol(removeCells, addCells, updateCells, this.table);

    // update column width and row height

    this.recalculateColWidths();

    this.recalculateRowHeights();

    // check frozen status
    this.table.stateManager.checkFrozen();

    // update frozen shadow
    if (!this.isPivot && !(this.table as any).transpose) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    } else if (this.table.options.frozenColCount) {
      this.component.setFrozenColumnShadow(this.table.frozenColCount - 1);
    } else if (this.table.options.rightFrozenColCount) {
      this.component.setRightFrozenColumnShadow(this.table.colCount - this.table.rightFrozenColCount);
    }

    this.component.updateScrollBar();

    // rerender
    this.updateNextFrame();
  }

  updateCornerHeaderCells() {
    for (let col = 0; col < this.table.frozenColCount; col++) {
      for (let row = 0; row < this.table.frozenRowCount; row++) {
        // const cellGroup = this.highPerformanceGetCell(col, row);
        // cellGroup && (cellGroup.needUpdate = true);
        updateCell(col, row, this.table, false);
      }
    }
  }
  updateRowHeaderCells() {
    for (let col = 0; col < this.table.frozenColCount; col++) {
      for (let row = this.table.frozenRowCount; row < this.table.rowCount; row++) {
        // const cellGroup = this.highPerformanceGetCell(col, row);
        // cellGroup && (cellGroup.needUpdate = true);
        updateCell(col, row, this.table, false);
      }
    }
  }
  updateColumnHeaderCells() {
    for (let row = 0; row < this.table.frozenRowCount; row++) {
      for (let col = this.table.frozenColCount; col < this.table.colCount; col++) {
        updateCell(col, row, this.table, false);
      }
    }
  }
  getColumnGroupX(col: number) {
    if (col < this.table.rowHeaderLevelCount) {
      // row header
      return this.table.getColsWidth(0, col - 1);
    } else if (col < this.table.colCount - this.table.rightFrozenColCount) {
      // body
      return this.table.getColsWidth(this.table.rowHeaderLevelCount, col - 1);
    } else if (col < this.table.colCount) {
      // right frozen
      return this.table.getColsWidth(this.table.colCount - this.table.bottomFrozenRowCount, col - 1);
    }
    return 0;
  }

  /** 获取单元格在所属冻结区或表体容器内的纵坐标。 */
  getCellGroupY(row: number) {
    if (row < this.table.frozenRowCount) {
      // column header
      return this.table.getRowsHeight(0, row - 1);
    } else if (row < this.table.rowCount - this.table.bottomFrozenRowCount) {
      // body
      return this.table.getRowsHeight(this.table.frozenRowCount, row - 1);
    } else if (row < this.table.rowCount) {
      // bottom frozen
      return this.table.getRowsHeight(this.table.rowCount - this.table.bottomFrozenRowCount, row - 1);
    }
    return 0;
  }
  getCellGroupX(col: number) {
    if (col < this.table.rowHeaderLevelCount) {
      // column header
      return this.table.getColsWidth(0, col - 1);
    } else if (col < this.table.colCount - this.table.rightFrozenColCount) {
      // body
      return this.table.getColsWidth(this.table.rowHeaderLevelCount, col - 1);
    } else if (col < this.table.colCount) {
      // bottom frozen
      return this.table.getColsWidth(this.table.colCount - this.table.rightFrozenColCount, col - 1);
    }
    return 0;
  }
  // /** 更新场景树某个单元格的值 */
  // updateCellValue(col: number, row: number) {
  //   updateCell(col, row, this.table);
  // }
  updateDomContainer() {
    updateReactContainer(this.table);
  }

  setLoadingHierarchyState(col: number, row: number) {
    const cellGroup = this.getCell(col, row);
    const iconGraphic = cellGroup.getChildByName('collapse', true) || cellGroup.getChildByName('expand', true);
    if (iconGraphic) {
      const regedIcons = registerIcons.get();
      const loadingIcon = regedIcons[InternalIconName.loadingIconName];
      if (loadingIcon) {
        dealWithIcon(loadingIcon, iconGraphic, col, row);
      }
    }
  }

  temporarilyUpdateSelectRectStyle(rectAttribute: IRectGraphicAttribute) {
    temporarilyUpdateSelectRectStyle(rectAttribute, this);
  }

  resetSelectRectStyle() {
    this.recreateAllSelectRangeComponents();
  }
}
