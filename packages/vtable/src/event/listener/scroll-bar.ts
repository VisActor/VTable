import type { FederatedPointerEvent } from '@src/vrender';
import { throttle } from '../../tools/util';
import type { ListTableAPI } from '../../ts-types';
import { InteractionState } from '../../ts-types';
import type { EventManager } from '../event';
import type { SceneEvent } from '../util';
import { getCellEventArgsSet } from '../util';
import { TABLE_EVENT_TYPE } from '../../core/TABLE_EVENT_TYPE';

export function bindScrollBarListener(eventManager: EventManager) {
  const table = eventManager.table;
  const stateManager = table.stateManager;
  const scenegraph = table.scenegraph;
  const visible1 = table.theme.scrollStyle?.visible as string;
  const horizontalVisible = table.theme.scrollStyle?.horizontalVisible ?? visible1;
  const verticalVisible = table.theme.scrollStyle?.verticalVisible ?? visible1;

  // 监听滚动条 hover：
  // - focus：hover 显示，pointerout 立即隐藏
  // - scrolling：hover 显示（用于支持“点轨道/拖拽”交互），pointerout 时重新触发 autoHide 计时
  scenegraph.component.vScrollBar.addEventListener('pointerover', (e: any) => {
    if (verticalVisible === 'focus' || verticalVisible === 'scrolling') {
      stateManager.showVerticalScrollBar();
    }
  });
  scenegraph.component.hScrollBar.addEventListener('pointerover', (e: any) => {
    if (horizontalVisible === 'focus' || horizontalVisible === 'scrolling') {
      stateManager.showHorizontalScrollBar(false, 'body');
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointerover', (e: any) => {
    if (horizontalVisible === 'focus' || horizontalVisible === 'scrolling') {
      stateManager.showHorizontalScrollBar(false, 'frozen');
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointerover', (e: any) => {
    if (horizontalVisible === 'focus' || horizontalVisible === 'scrolling') {
      stateManager.showHorizontalScrollBar(false, 'rightFrozen');
    }
  });
  scenegraph.component.vScrollBar.addEventListener('pointerout', (e: any) => {
    if (stateManager.interactionState === InteractionState.scrolling) {
      return;
    }
    if (verticalVisible === 'focus') {
      stateManager.hideVerticalScrollBar();
    } else if (verticalVisible === 'scrolling') {
      stateManager.showVerticalScrollBar(true);
    }
  });
  scenegraph.component.hScrollBar.addEventListener('pointerout', (e: any) => {
    if (stateManager.interactionState === InteractionState.scrolling) {
      return;
    }
    if (horizontalVisible === 'focus') {
      stateManager.hideHorizontalScrollBar();
    } else if (horizontalVisible === 'scrolling') {
      // 鼠标离开滚动条后，滚动条应当回到“滚动时显示”的策略：延迟隐藏
      stateManager.showHorizontalScrollBar(true, 'body');
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointerout', (e: any) => {
    if (stateManager.interactionState === InteractionState.scrolling) {
      return;
    }
    if (horizontalVisible === 'focus') {
      stateManager.hideHorizontalScrollBar();
    } else if (horizontalVisible === 'scrolling') {
      stateManager.showHorizontalScrollBar(true, 'frozen');
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointerout', (e: any) => {
    if (stateManager.interactionState === InteractionState.scrolling) {
      return;
    }
    if (horizontalVisible === 'focus') {
      stateManager.hideHorizontalScrollBar();
    } else if (horizontalVisible === 'scrolling') {
      stateManager.showHorizontalScrollBar(true, 'rightFrozen');
    }
  });
  scenegraph.component.vScrollBar.addEventListener('pointermove', (e: FederatedPointerEvent) => {
    scenegraph.table.stateManager.updateCursor('default');
    e.stopPropagation(); //防止冒泡到stage上 检测到挨着列间隔线判断成可拖拽
  });
  scenegraph.component.vScrollBar.addEventListener('pointerdown', (e: FederatedPointerEvent) => {
    e.stopPropagation(); //防止冒泡到stage上 检测到挨着列间隔线判断成拖拽状态
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.vScrollBar.addEventListener('scrollDown', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.LastBodyPointerXY = { x: e.x, y: e.y };
    scenegraph.table.eventManager.isDown = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.vScrollBar.addEventListener('pointerup', () => {
    stateManager.fastScrolling = false;
    scenegraph.table.eventManager.isDraging = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.vScrollBar.addEventListener('pointerupoutside', () => {
    stateManager.fastScrolling = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.vScrollBar.addEventListener('scrollUp', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.isDraging = false;
  });

  scenegraph.component.hScrollBar.addEventListener('pointermove', (e: FederatedPointerEvent) => {
    scenegraph.table.stateManager.updateCursor();
    e.stopPropagation(); //防止冒泡到stage上 检测到挨着列间隔线判断成可拖拽
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointermove', (e: FederatedPointerEvent) => {
    scenegraph.table.stateManager.updateCursor();
    e.stopPropagation();
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointermove', (e: FederatedPointerEvent) => {
    scenegraph.table.stateManager.updateCursor();
    e.stopPropagation();
  });
  scenegraph.component.hScrollBar.addEventListener('pointerdown', (e: FederatedPointerEvent) => {
    e.stopPropagation(); //防止冒泡到stage上 检测到挨着列间隔线判断成拖拽状态
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointerdown', (e: FederatedPointerEvent) => {
    e.stopPropagation();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointerdown', (e: FederatedPointerEvent) => {
    e.stopPropagation();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.hScrollBar.addEventListener('scrollDown', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.LastBodyPointerXY = { x: e.x, y: e.y };
    scenegraph.table.eventManager.isDown = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('scrollDown', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.LastBodyPointerXY = { x: e.x, y: e.y };
    scenegraph.table.eventManager.isDown = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('scrollDown', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.LastBodyPointerXY = { x: e.x, y: e.y };
    scenegraph.table.eventManager.isDown = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    if ((scenegraph.table as any).hasListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE)) {
      scenegraph.table.fireListeners(TABLE_EVENT_TYPE.MOUSEDOWN_TABLE, {
        event: e.nativeEvent
      });
    }
  });
  scenegraph.component.hScrollBar.addEventListener('pointerup', () => {
    stateManager.fastScrolling = false;
    scenegraph.table.eventManager.isDraging = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.hScrollBar.addEventListener('pointerupoutside', () => {
    stateManager.fastScrolling = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.hScrollBar.addEventListener('scrollUp', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.isDraging = false;
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointerup', () => {
    stateManager.fastScrolling = false;
    scenegraph.table.eventManager.isDraging = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('pointerupoutside', () => {
    stateManager.fastScrolling = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.frozenHScrollBar.addEventListener('scrollUp', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.isDraging = false;
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointerup', () => {
    stateManager.fastScrolling = false;
    scenegraph.table.eventManager.isDraging = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('pointerupoutside', () => {
    stateManager.fastScrolling = false;
    if (stateManager.interactionState === InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.default);
    }
  });
  scenegraph.component.rightFrozenHScrollBar.addEventListener('scrollUp', (e: FederatedPointerEvent) => {
    scenegraph.table.eventManager.isDraging = false;
  });
  const throttleVerticalWheel = throttle(stateManager.updateVerticalScrollBar, 20);
  const throttleHorizontalWheel = throttle(stateManager.updateHorizontalScrollBar, 20);
  const throttleFrozenHorizontalWheel = throttle(stateManager.updateFrozenHorizontalScrollBar, 20);
  const throttleRightFrozenHorizontalWheel = throttle(stateManager.updateRightFrozenHorizontalScrollBar, 20);

  const canHandleScrollDrag = (scrollBar: typeof scenegraph.component.vScrollBar, previousRange: [number, number]) => {
    if (eventManager._enableTableScroll) {
      return true;
    }
    // The component moves its thumb before emitting scrollDrag.
    scrollBar.setAttribute('range', previousRange);
    return false;
  };

  // 监听滚动条组件scroll事件
  scenegraph.component.vScrollBar.addEventListener('scrollDrag', (e: any) => {
    if (!canHandleScrollDrag(scenegraph.component.vScrollBar, e.detail.pre)) {
      return;
    }
    if (scenegraph.table.eventManager.isDown) {
      scenegraph.table.eventManager.isDraging = true;
    }
    stateManager.fastScrolling = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    //滚动后 选中图元的状态希望能保留 所以这里不更新chart状态
    // table.scenegraph.updateChartState(null, undefined);
    table.scenegraph.deactivateChart(-1, -1, true);
    const ratio = e.detail.value[0] / (1 - e.detail.value[1] + e.detail.value[0]);
    throttleVerticalWheel(ratio, e);
  });

  scenegraph.component.hScrollBar.addEventListener('scrollDrag', (e: any) => {
    if (!canHandleScrollDrag(scenegraph.component.hScrollBar, e.detail.pre)) {
      return;
    }
    if (scenegraph.table.eventManager.isDown) {
      scenegraph.table.eventManager.isDraging = true;
    }
    stateManager.fastScrolling = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    //滚动后 选中图元的状态希望能保留 所以这里不更新chart状态
    // table.scenegraph.updateChartState(null, undefined);
    table.scenegraph.deactivateChart(-1, -1, true);
    // stateManager.table.scenegraph.proxy.isSkipProgress = true;
    const ratio = e.detail.value[0] / (1 - e.detail.value[1] + e.detail.value[0]);
    throttleHorizontalWheel(ratio);
    // setTimeout(() => {
    //   console.log('isSkipProgress', false);
    //   stateManager.table.scenegraph.proxy.isSkipProgress = false;
    // }, 10);
  });

  scenegraph.component.frozenHScrollBar.addEventListener('scrollDrag', (e: any) => {
    if (!canHandleScrollDrag(scenegraph.component.frozenHScrollBar, e.detail.pre)) {
      return;
    }
    if (scenegraph.table.eventManager.isDown) {
      scenegraph.table.eventManager.isDraging = true;
    }
    stateManager.fastScrolling = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    table.scenegraph.deactivateChart(-1, -1, true);
    const ratio = e.detail.value[0] / (1 - e.detail.value[1] + e.detail.value[0]);
    throttleFrozenHorizontalWheel(ratio);
  });

  scenegraph.component.rightFrozenHScrollBar.addEventListener('scrollDrag', (e: any) => {
    if (!canHandleScrollDrag(scenegraph.component.rightFrozenHScrollBar, e.detail.pre)) {
      return;
    }
    if (scenegraph.table.eventManager.isDown) {
      scenegraph.table.eventManager.isDraging = true;
    }
    stateManager.fastScrolling = true;
    if (stateManager.interactionState !== InteractionState.scrolling) {
      stateManager.updateInteractionState(InteractionState.scrolling);
    }
    scenegraph.table.stateManager.hideMenu();
    (scenegraph.table as ListTableAPI).editorManager?.completeEdit();
    table.scenegraph.deactivateChart(-1, -1, true);
    const ratio = e.detail.value[0] / (1 - e.detail.value[1] + e.detail.value[0]);
    throttleRightFrozenHorizontalWheel(ratio);
  });
}
