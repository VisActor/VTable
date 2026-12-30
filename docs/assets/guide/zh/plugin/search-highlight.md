---
title: 关键字搜索高亮
---

# 关键字搜索高亮插件

`SearchHighlightPlugin` 与引擎的原生文本高亮扩展点配合使用。背景和可选文字颜色只覆盖真正命中的关键字，两个命中之间的间隔文字正常显示、不高亮。业务列配置不会被改写；原生字体、对齐、图标、换行与省略由引擎继续管理。

插件和引擎需要使用包含本次修改的配套构建。仅复制插件文件到未提供 `registerCellTextHighlight` 的旧引擎不能运行。

插件装饰表格正文的原生文字，跳过表头。透视图同样参与查询版本失效协议，其内部图表标签不属于该文字装饰范围。

## 使用

```ts
import * as VTable from '@visactor/vtable';
import { SearchHighlightPlugin } from '@visactor/vtable-plugins';
import { SearchComponent } from '@visactor/vtable-search';

const highlight = new SearchHighlightPlugin({
  highlightStyle: { fill: '#ffd666' },
  focusHighlightStyle: { fill: '#ff9a3c' }
});
const columns = [{ field: 'description', title: '描述', width: 320 }];
const records = [{ description: 'needle gap needle' }, { description: 'another needle' }];
const table = new VTable.ListTable({
  container: document.getElementById('table')!,
  columns,
  records,
  plugins: [highlight]
});

// 搜索结果与高亮显示分开管理；none 会彻底跳过整格样式登记与更新。
const search = new SearchComponent({ table, skipHeader: true, highlightMode: 'none' });
const controller = new AbortController();
highlight.setQuery('needle', { caseSensitive: true });
const result = await search.searchAsync('needle', {
  maxResults: 1000,
  timeSliceMs: 8,
  signal: controller.signal,
  onProgress: progress => console.log(progress.scannedCells, progress.matchedCells)
});

if (result.status !== 'cancelled' && result.results.length) {
  const next = search.next();
  const cell = next.results[next.index];
  if (cell?.col !== undefined && cell.row !== undefined) {
    highlight.setFocusCell({ col: cell.col, row: cell.row });
  }
}
```

用户取消时调用 `controller.abort()` 或 `search.cancelSearch()`；组件卸载时取消任务并释放资源：

```ts
controller.abort();
search.release();
table.release();
```

同步 `search()` 继续可用。需要长范围搜索时使用 `searchAsync()`；只添加插件不会自动把同步搜索变成异步。

## 插件接口

- `setQuery(keyword, { caseSensitive? })`：只刷新已存在的可见内容，进入视口的文本按需匹配。默认忽略大小写；设置空字符串清除关键字。
- `setFocusCell({ col, row } | null)`：仅更新旧、新焦点相关的已有节点，不遍历搜索结果。合并单元格按逻辑范围着色，立即刷新当前可见片段，并使已有离屏缓存过期，滚回后不会保留旧焦点颜色。
- `setHighlights(cells, focusIndex?)`：外部搜索器直接提供坐标及 `[start, end)` 范围，范围使用原始显示字符串的 UTF-16 下标。插件复制、排序并合并重叠区间；相邻区间保留。合并内部坐标归一到逻辑锚点，同一逻辑单元格的重复输入范围会归并，锚点离屏时可见片段仍可绘制。
- `clearHighlights()`：清除关键字、外部范围和焦点，并卸载文本贡献器。
- `SearchHighlightPlugin.findIndexes(value, keyword, caseSensitive?)`：支持数字、空值、Unicode 大小写展开，返回原串范围。

关键字模式的缓存最多保留 256 个短文本匹配结果，超过 4096 个 UTF-16 单元的文本不进入缓存。外部范围模式显式存储调用方提供的命中，空间仍与输入数量成正比；大表推荐关键字模式。

插件仅装饰原生表体文字。`customRender` 返回 `renderDefault: true` 时，业务图元和原生高亮文字可以共存；`renderDefault: false` 或业务 `customLayout` 自主管理文字，不强制覆盖。表头不由插件高亮。

例如 `needle gap needle` 搜索 `needle`，两个 `needle` 分别高亮，`gap` 保持原本的文字和背景。外部范围可以直接由 `getCellValue()` 的原文计算，CRLF 规范化、前导空行移除和长度截断由引擎映射，人工省略号不会继承被截断原文的高亮。

## 异步搜索接口

`searchAsync(keyword, options)` 返回 Promise，支持：

- `columns`：当前表格视图的列号数组；省略表示全部列，空数组表示不搜索。非法列号报错。
- `maxResults`：最多保存的命中单元格数，默认 1000。达到上限就停止扫描，导航只在已保存的结果中循环。
- `timeSliceMs`：计算片段预算，默认 8ms，合法范围为大于 0 且不超过 50ms。每个候选处理后检查实际耗时，片段间让出主线程；不能抢占单次业务匹配或格式化回调内部的同步计算。
- `signal`：取消信号。
- `onProgress`：报告已检查数量、已保存命中数量，以及已知的扫描总范围。

返回字段：

- `status: 'complete'`：本次范围扫描完成。
- `status: 'limited'`：达到结果上限即停止，结果数不能当作全量命中数。
- `status: 'cancelled'`：已取消，部分结果不会发布到当前搜索状态，也不会覆盖新查询。
- `results`、`index`：已保存结果及当前导航索引。
- `scannedCells`、`totalCells`：已检查范围和已知总范围。普通表包含表头的候选坐标，`skipHeader` 决定表头是否参与匹配；树形数据包含折叠节点，总范围不预先遍历计算。

普通表扫描当前表格数据视图。`groupBy` 分组表扫描当前派生视图，并在重新分组后使旧坐标失效；分组节点不作为稳定的原始树路径。树形表扫描原始节点并保留节点路径，导航时展开父节点。分页或远程数据只能搜索当前实例实际提供的数据；服务端全量搜索需由业务搜索器查询后使用插件接口显示。

主从表场景下，同步 `search()` 保留对动态子表的发现和结果定位。`searchAsync()` 只扫描启动时已存在的主表与子表快照，所有表共享 `maxResults` 和时间片预算，并分别检查数据与视图版本。扫描后新增或展开出来的子表需要重新调用 `searchAsync()`；异步结果导航不会同步补扫新子表。结果保留 `table`、`tableId` 和子表所属的 `parentRow`。

`columns` 先按主表列数校验，再按各表本地视图列号应用；超出某个子表列数的列会在该子表中跳过。不同表的结果总数共用一个上限，不会逐表各收集 1000 条。

树形搜索限定 `columns` 后，默认节点匹配只读取对应列映射的字段，不会通过整节点回退命中其他列或隐藏元数据。显式配置的 `treeQueryMethod` 仍接收原始节点，第三个参数会传入过滤后的字段列表；自定义回调应遵守该范围。未限定列时保留既有字段约定。

没有限定字段的稀疏节点也会分片让出主线程，每次恢复后立即检查取消、数据版本和表格释放状态。`addRecord`、`addRecords`、`deleteRecords`、`updateRecords` 的实际写入会使搜索版本失效，即使关闭事件通知也生效；旧任务停止发布结果，旧坐标不能继续导航。

单元格写入、源记录字段写入及其批量接口同样不依赖业务事件通知来使版本失效。用户点击排序、记录重排、表头移动和拖拽会清除旧坐标；源字段变更事件中重入的搜索，也不能继续使用随后自动筛选或排序之前的坐标。同值写入、拒绝编辑和被拒绝的内置重排不无谓更新版本。自定义数据源的 `void` 重排委托无法报告是否实际变动，非同位委托执行后会保守失效。

`setRecordChildren()` 是子数据替换通知，包括重复传入已原地修改的数组，旧树路径命中也会失效。直接修改源数据后调用公开 `refreshAfterSourceChange()` 会使查询失效。内部同值刷新且没有待应用的源变更时不增加版本；先前关闭自动刷新的变更会留待后续刷新消费，即使本次写入同值，实际应用的筛选、排序或分组也会使旧坐标失效。纯层级展开、折叠只使依赖可见行列坐标的结果失效，原始树路径结果可继续导航，`next()` 自身展开父节点不会清空后续命中。

同步编辑校验与贡献器回调同样可能重入搜索，批量更新不会继续保留其中间快照。异步搜索提交时，渲染、跳转、完成回调和末次进度之后都会重新检查任务归属，已被新查询取代的任务返回 `cancelled`，不继续发布旧通知。

样式补刷区分计算取消与实际样式变化。单纯 `cancelSearch()` 不会反复补刷同一格；业务渲染持续改变样式时，每批对同一坐标最多补刷两次，再让出主线程。`release()` 开始即关闭查询入口，清理期间重入的同步或异步查询不能复活控制器，延期补刷也会撤销；表格仍由调用方释放。

树形扫描按实际表头地址建立一次字段映射，准备映射和跳过范围外字段的步骤也参与分片与取消。零或单字段限定范围会直接访问选定属性；多个字段仍保留原节点字段顺序，显式 `fieldsToSearch` 保留传入顺序和首个重复字段地址语义。

搜索与插件的大小写规则必须保持一致：`SearchComponent` 默认区分大小写，插件默认忽略大小写，可配置插件或提供一致的 `queryMethod`。

## 引擎扩展点

- `table.registerCellTextHighlight(id, provider, onInvalidate?)` 注册贡献器，返回仅解除本次注册的清理函数。
- `table.hasCellTextHighlight` 表示是否存在贡献器。
- `table.cellTextHighlightDataReady` 在具体表格完成首次同步布局后为 `true`，构造返回时即可读取；后续更新不重置。插件以该状态保留构造前 `setHighlights()` 的范围，构造返回后的数据替换仍会正常清除旧范围。
- `table.getCellTextHighlight(col, row, text)` 获取高亮范围。多个贡献器按注册顺序采用首个命中结果。
- `table.cellTextHighlightRevision` 表示数据或全局查询失效版本，`table.cellTextHighlightViewRevision` 表示可见坐标版本。普通/分组结果检查两者，原始树路径导航仅依赖数据版本；纯视图变化通过 `invalidateCellTextHighlightView()` 通知贡献器清理坐标状态。

数据替换、排序、换列、翻页和筛选会在操作前及收尾使快照失效，操作体抛错也执行收尾。`onInvalidate` 可能在同一公开操作中被调用多次，回调应保持幂等；版本用于判断快照是否过期，不承诺每次只增加一。回调或业务渲染中建立的中间查询不能继续发布或导航，基于最终数据启动的查询仍可正常使用。

透视表与透视图的数据替换、配置和筛选更新同样接入该协议。透视表指标编辑及树节点替换更新数据版本；排序、翻页、折叠和成功移动表头更新坐标版本。透视图节流筛选在实际应用规则时失效，排队期间不会提前宣称数据已更新。源记录积压刷新在实际重排前和正常或异常收尾更新坐标版本；业务异常原样传播，积压仅在刷新成功后消费，后续无积压的同值刷新不增加版本。

外部范围按逻辑单元格收集后统一归一化，每格只排序合并一次，避免同一合并区域包含大量别名时反复处理累计前缀。显示映射保留原始值类型：数值、布尔值和字符串分别沿用原生布局的截断结果，焦点、尺寸和内容更新不会把完整可见数值误当作已截断字符串。

贡献器接收未经换行规范化或截断的完整显示文本，返回有序且不重叠的范围、背景色及可选文字颜色。引擎保留原生 Text 的整行绘制，装饰层复用实际可见行与字形位置，不按命中拆分文字，因此不会改变字距、连写、双向阅读顺序或基线。原生内联图标本来使用的 RichText 也保留其已有文字段及图标布局。

常见可分离字距的文本使用 Canvas 测量；复杂文字的视觉选区按需读取整行 DOM Range，并使用有界缓存，缓存只保存数值，不保留测量节点、表格或记录引用。

视口补刷使用独立的 stage 绘制钩子，兼容借用的 `options.stage` 和调用方的 `renderOption.beforeRender`。释放表格仅移除本实例的钩子，保留用户回调与共享 stage 上其他表格的钩子。

离屏缓存节点调宽或调高时会保存新布局参数并标记待更新，返回视口后按新尺寸恢复文字、裁剪和高亮；不会为离屏内容额外创建 RichText，也不会为几何变更扫描全表。

冻结列的属性赋值、公开方法和内部调整共享几何失效流程。可见性缓存及绘制补刷同时纳入四向冻结数量，取消冻结后原冻结列不会继续被旧缓存判为离屏。

纵向内容补刷按目标行区段的实际缓存列遍历，包含顶部、底部与两侧冻结区，并对跨区段的列去重；不逐项查询尚未创建的逻辑列。容器和边框高度相同时不重复写入，避免无变化操作递归标记整批缓存的位置失效。逻辑数据范围与既有缓存数量保持不变。

## 大数据边界与验证

演示提供小数据、1 万行 × 100 列真实字段、10 万行 × 1 万列按需计算三种形态。最后一种只有五个字段实际存储，其余按行列确定性求值，代表十亿逻辑单元格，并不代表十亿字符串驻留内存。

设置关键字只处理可见文字，不需要先搜索整个数据集。异步扫描仍具有与扫描范围成正比的计算量；分片与取消保证任务可响应，不承诺十亿单元格的全量无命中搜索瞬间完成。

生产构建验证入口：

```bash
node packages/vtable-plugins/scripts/check-search-highlight-types.cjs
pnpm --package=playwright@1.65.1 dlx node packages/vtable-plugins/scripts/check-search-highlight.cjs \
  --work=/绝对路径/构建目录 --output=/绝对路径/原始报告.json --repeat=3
```

需要验证演示菜单切换和延迟模块加载时，先启动插件演示服务，再传入 `--dev-url=http://127.0.0.1:3013/`。`--checks-only=true` 只运行功能回归，最终性能验收应省略该选项。功能检查包含静默写入、事件重入、排序与行列重排、非零成本匹配分片、离屏调宽及演示退出后的资源归属。

搜索演示的 `createTable()` 返回幂等清理函数；演示宿主离开页面时调用它，取消在途搜索、释放控制器和表格并移除工具栏。模式切换只重建当前实例。旧按钮、旧异步任务或晚到模块不能重新接管后来创建的演示。

该脚本记录稠密数据完整扫描、首批命中、取消、导航、真实横纵滚轮、堆、进程族 RSS 与五轮生命周期。候选矩阵还包含 1 万行 × 100 列的中英文与阿拉伯文混排真实字段，检查复杂文字选区测量的滚动成本，沿用稠密表的预算。基线对照可以通过 `--baseline=/原始源码快照目录` 加载原始文件；报告记录源码摘要与设备环境。功能断言和性能预算任一失败均返回非零。

RSS 报告同时记录有效样本数量和采样错误。没有有效样本、读取失败、无效数值或最后一次补采超预算都会判定失败，不能用零值代替缺失测量。采样器回归可用 `node --test packages/vtable-plugins/scripts/__tests__/rss-sampler.test.cjs` 执行。

帧报告保留原始 rAF 起止时间戳及慢帧判定依据。50ms 边界仅排除时间戳数值精度造成的舍入误差，真实的 50.0001ms、50.1ms 仍算慢帧；首帧排除、FPS、P95 和 1% 慢帧预算保持原有口径。
