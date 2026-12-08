import { CustomCellStylePlugin } from '../../vtable/src/plugins/custom-cell-style';
import { observeSearchStyledCellCount } from '../demo/search-highlight/highlight-observation';

function fixture(merged = false) {
  const table = {
    rowCount: 3,
    colCount: 2,
    getCellRange: (col: number, row: number) =>
      merged && row === 1
        ? { start: { col: 0, row: 1 }, end: { col: 1, row: 1 } }
        : { start: { col, row }, end: { col, row } }
  };
  const plugin = new CustomCellStylePlugin(
    table as any,
    [],
    [{ cellPosition: { col: 0, row: 1 }, customStyleId: 'business-style' }]
  );
  return Object.assign(table, { customCellStylePlugin: plugin });
}

describe('搜索样式验收观察', () => {
  test('搜索仅在独立覆盖层时仍能检测高亮和聚焦，业务样式不计入', () => {
    const table = fixture();
    const plugin = table.customCellStylePlugin;
    // 业务登记数组保持原样，搜索的两个样式均通过真实覆盖层公开入口登记。
    plugin.setCustomCellStyleOverlay('search', { col: 0, row: 1 }, '__search_component_highlight');
    plugin.setCustomCellStyleOverlay('search', { col: 1, row: 2 }, '__search_component_focus');
    expect(plugin.customCellStyleArrangement).toHaveLength(1);
    expect(observeSearchStyledCellCount(table)).toBe(2);
    plugin.clearCustomCellStyleArrangement();
    expect(plugin.customCellStyleArrangement).toHaveLength(0);
    expect(observeSearchStyledCellCount(table)).toBe(2);
  });

  test('清理覆盖层后无搜索残留，仍保留的业务样式不产生假命中', () => {
    const table = fixture();
    const plugin = table.customCellStylePlugin;
    plugin.setCustomCellStyleOverlay('search', { col: 0, row: 1 }, '__search_component_highlight');
    expect(observeSearchStyledCellCount(table)).toBe(1);
    plugin.clearCustomCellStyleOverlay('search');
    expect(plugin.getCustomCellStyleIds(0, 1)).toEqual(['business-style']);
    expect(observeSearchStyledCellCount(table)).toBe(0);
  });

  test('合并区域多个坐标及重叠搜索样式只计一个逻辑格', () => {
    const table = fixture(true);
    const plugin = table.customCellStylePlugin;
    const range = { start: { col: 0, row: 1 }, end: { col: 1, row: 1 } };
    plugin.setCustomCellStyleOverlay('search', { range }, '__search_component_highlight');
    plugin.setCustomCellStyleOverlay('focus', { col: 1, row: 1 }, '__search_component_focus');
    expect(observeSearchStyledCellCount(table)).toBe(1);
  });
});
