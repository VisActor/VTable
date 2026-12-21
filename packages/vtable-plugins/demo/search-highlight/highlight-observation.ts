import type { ListTable } from '@visactor/vtable';

/** 验收读取实际文字装饰，不能把 RichText 类型本身当作高亮成功。 */
export function observeHighlight(mark: any) {
  const state = mark?._vtableTextHighlightState;
  return {
    highlighted: !!state?.visibleRanges?.length,
    backgrounds: state?.visibleRanges?.length && state.background ? [state.background] : [],
    matches: state?.visibleRanges?.map((range: any) => range.text) ?? [],
    ranges: state?.ranges ?? [],
    rects: state?.rects ?? []
  };
}

/** 复用原生 Text 已经算出的可见行，包含实际换行及省略结果。 */
export function observeTextLines(mark: any): string[] {
  if (!mark) {
    return [];
  }
  mark.AABBBounds;
  if (mark.type === 'text') {
    return (mark.multilineLayout?.lines ?? mark.cache?.layoutData?.lines ?? []).map((line: any) =>
      line.str.replace(/[\r\n]/g, ' ')
    );
  }
  // 图标内联本来就是 RichText，不能因采用装饰层而改变其原生布局。
  return (mark.attribute.textConfig ?? [])
    .map((part: any) => part.text ?? '')
    .join('')
    .split('\n');
}

/** 仅遍历小型验收表的实际坐标，合并格按锚点计数，兼容独立搜索覆盖层。 */
export function observeSearchStyledCellCount(
  table: Pick<ListTable, 'rowCount' | 'colCount' | 'getCellRange' | 'customCellStylePlugin'>
): number {
  const plugin = table.customCellStylePlugin;
  if (!plugin) {
    return 0;
  }
  const searchStyleIds = new Set(['__search_component_highlight', '__search_component_focus']);
  const visited = new Set<string>();
  let count = 0;
  for (let row = 0; row < table.rowCount; row++) {
    for (let col = 0; col < table.colCount; col++) {
      const { start } = table.getCellRange(col, row);
      const key = `${start.col}:${start.row}`;
      if (visited.has(key)) {
        continue;
      }
      visited.add(key);
      // 公开查询同时包含业务样式和搜索覆盖层，只统计保留的搜索样式标识。
      if (plugin.getCustomCellStyleIds(col, row).some(id => searchStyleIds.has(id))) {
        count++;
      }
    }
  }
  return count;
}
