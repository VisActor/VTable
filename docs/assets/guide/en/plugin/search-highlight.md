---
title: Keyword search highlighting
---

# Keyword search highlighting plugin

`SearchHighlightPlugin` works with the engine's native text highlighting extension. The background and optional text color apply to matching text ranges. With `needle gap needle`, searching for `needle` highlights the two matches separately; `gap` keeps its original text and background.

Use matching builds of the plugin and engine that provide `registerCellTextHighlight`. Copying the plugin into an older engine without this extension is insufficient.

The plugin decorates native body text and skips headers. PivotChart participates in search invalidation, but labels rendered inside its charts are outside this text decoration mechanism. Native typography, alignment, wrapping, ellipsis and inline icons remain managed by the engine.

## Usage

```ts
import * as VTable from '@visactor/vtable';
import { SearchHighlightPlugin } from '@visactor/vtable-plugins';
import { SearchComponent } from '@visactor/vtable-search';

const highlight = new SearchHighlightPlugin({
  highlightStyle: { fill: '#ffd666' },
  focusHighlightStyle: { fill: '#ff9a3c' }
});
const columns = [{ field: 'description', title: 'Description', width: 320 }];
const records = [{ description: 'needle gap needle' }, { description: 'another needle' }];
const table = new VTable.ListTable({
  container: document.getElementById('table')!,
  columns,
  records,
  plugins: [highlight]
});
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

`highlightMode: 'none'` disables whole-cell search styles so the plugin can manage text highlighting independently. Synchronous `search()` remains available; adding the plugin does not turn it into asynchronous search.

To cancel a query, call `controller.abort()` or `search.cancelSearch()`. On component unmount, cancel pending work and release resources:

```ts
controller.abort();
search.release();
table.release();
```

Releasing the search component does not release the table. Releasing the table releases its plugins.

## Plugin API

- `setQuery(keyword, { caseSensitive? })`: matches text as existing visible content is drawn, without scanning offscreen records. Matching is case-insensitive by default. An empty keyword clears keyword highlighting.
- `setFocusCell({ col, row } | null)`: updates existing content associated with the previous and next focus. Merged cells use their logical range, and offscreen caches are invalidated so stale focus colors do not return when scrolling back.
- `setHighlights(cells, focusIndex?)`: accepts results from an external search provider. Each item contains `col`, `row` and `[start, end)` ranges using UTF-16 offsets in the original displayed string. The plugin copies and sorts input, merges overlapping ranges, and retains adjacent ranges separately. Coordinates inside a merged cell map to its logical anchor; visible fragments can still render when that anchor is offscreen.
- `clearHighlights()`: clears the keyword, external ranges and focus, and unregisters the text provider.
- `SearchHighlightPlugin.findIndexes(value, keyword, caseSensitive?)`: returns original-string ranges, including for numeric values and Unicode case expansion. Empty values are handled without matches.

Configuration accepts `id`, `highlightStyle` and `focusHighlightStyle`. Each style supports `fill` for the background and optional `textColor`.

Keyword matching caches at most 256 short-text results. Text longer than 4096 UTF-16 units is not cached. External-range mode stores the supplied matches, so its memory use grows with input size; prefer keyword mode for large views.

A business `customRender` can coexist with highlighting when it returns `renderDefault: true`. When `renderDefault: false` or a business `customLayout` owns the text, the plugin does not replace that rendering. CRLF normalization, removed leading blank lines and truncation are mapped by the engine; synthetic ellipsis does not inherit highlighting from truncated text. Numeric, boolean and string values retain their native clipping behavior.

Keep search and highlighting case rules aligned. `SearchComponent` is case-sensitive by default, while the plugin is case-insensitive by default; configure the plugin or supply a matching `queryMethod`.

## Asynchronous search

`searchAsync(keyword, options)` returns a Promise and accepts:

- `columns`: column indexes in the current view. Omit to search all columns; an empty array searches none. Invalid indexes throw an error.
- `maxResults`: the maximum number of matching cells to retain, defaulting to 1000. Scanning stops at this limit, and navigation cycles through retained results.
- `timeSliceMs`: the processing budget per slice, defaulting to 8ms. It must be greater than 0 and no greater than 50ms. Elapsed time is checked after candidates, including preparation steps; slices yield to the main thread. A single synchronous business matching or formatting callback cannot be interrupted.
- `signal`: an AbortSignal for cancellation.
- `onProgress`: receives scanned, retained-match and known total-range counts.

The result includes `queryStr`, `results`, `index`, `status`, `scannedCells` and `totalCells`:

- `complete`: the requested range was scanned.
- `limited`: the retention limit was reached. The retained result count is not the full match count.
- `cancelled`: the task was cancelled or superseded. Partial matches are not published as the current search state and cannot overwrite a newer query.

Ordinary tables scan the current data view. Tables using `groupBy` scan their derived view and invalidate coordinates after regrouping; derived group nodes are not treated as stable source-tree paths. Tree tables scan original nodes, including collapsed nodes, and retain paths for navigation. `next()` expands ancestors as needed. Tree preparation and sparse-node traversal also yield and check cancellation. Restricting `columns` limits default matching to fields mapped to those columns; custom `treeQueryMethod` receives the scoped field list and should respect it. Existing field order and first duplicate-field address semantics are retained.

Pagination and remote data can only expose the data actually provided to the current table instance. For server-wide search, query an external provider and display its results through the plugin API. Ordinary `totalCells` covers candidate coordinates, including headers, while `skipHeader` determines whether headers participate. Tree totals are not computed by a preliminary full traversal.

For master-detail tables, synchronous `search()` retains dynamic subtable discovery and navigation. `searchAsync()` scans a snapshot of the master and subtables that exist when it starts. All tables share `maxResults` and the time-slice budget, while data and view versions are checked per table. Call `searchAsync()` again to include newly created or expanded subtables; navigation through asynchronous results does not synchronously scan new subtables. Results retain `table`, `tableId` and the subtable’s `parentRow`.

`columns` is validated against the master table and applied as local view indexes to each table. Indexes beyond a subtable’s column count are skipped for that subtable. The retention limit is shared across tables.

## Data changes and lifecycle

Public writes and replacements invalidate stale data snapshots even when business events are disabled. Sorting, pagination, filtering and successful reordering invalidate old visible coordinates. View-only tree expansion preserves original-path results, so navigation can expand parents without losing subsequent matches. Direct source mutation should be followed by the public `refreshAfterSourceChange()` notification.

Replacement operations invalidate before mutation and again on normal or exceptional completion. `onInvalidate` can run multiple times per public operation and should be idempotent. Source-view refresh retains unapplied changes after failure and consumes them only after success. A same-value refresh with no pending source change does not invalidate an otherwise valid snapshot. PivotTable and PivotChart use the same data/view protocol; throttled PivotChart filtering invalidates when the rule is actually applied.

Business callbacks can start another search or release the component. Old synchronous and asynchronous calls check ownership after callbacks and do not publish over newer state. Pure `cancelSearch()` does not repeatedly repaint the same cached cell. Continuous real changes yield after at most two refreshes of a coordinate per batch. `release()` closes query entry points immediately, cancels deferred refreshes and prevents cleanup callbacks from reviving the component. Business rendering errors continue to propagate.

## Engine extension points

- `table.registerCellTextHighlight(id, provider, onInvalidate?)`: registers a provider and returns a cleanup function for that registration.
- `table.hasCellTextHighlight`: whether a provider is registered.
- `table.getCellTextHighlight(col, row, text)`: resolves highlighting using the first matching provider in registration order.
- `table.cellTextHighlightDataReady`: becomes `true` after initial synchronous layout. It preserves externally configured ranges during construction; subsequent replacements clear stale ranges normally.
- `table.cellTextHighlightRevision` and `table.cellTextHighlightViewRevision`: data/global-query and visible-coordinate versions. Original tree paths depend on the data version; ordinary coordinates depend on both.
- `table.invalidateCellTextHighlightView()`: notifies providers that visible coordinates are stale.

Providers receive the complete displayed text before normalization or truncation and return ordered, nonoverlapping ranges, a background and optional text color. The engine retains whole-line native drawing rather than splitting text at matches, preserving kerning, shaping, bidirectional order and baselines. Native RichText used for inline icons retains its existing text and icon layout. Complex visual ranges are measured on demand with bounded caches that do not retain table or record objects.

Viewport refresh hooks support borrowed stages and user `beforeRender` callbacks; releasing a table removes only its own hooks. Size and freeze changes invalidate existing caches without creating offscreen content or scanning the full table. Vertical content updates traverse maintained cached columns, including frozen areas, rather than every logical column.

## Large-data boundaries and verification

The demo includes small data, 10,000 rows × 100 real fields, and a 100,000 rows × 10,000 columns on-demand view. The last preset stores five fields per row and computes other values deterministically. It represents one billion logical cells, not one billion resident strings.

Setting a keyword only processes visible text. Full asynchronous scanning still takes work proportional to the requested range; slicing makes it responsive to scrolling and cancellation rather than making a billion-cell scan instantaneous.

Run the production verification from the repository root:

```bash
node packages/vtable-plugins/scripts/check-search-highlight-types.cjs
pnpm --package=playwright@1.65.1 dlx node packages/vtable-plugins/scripts/check-search-highlight.cjs \
  --work=/absolute/path/to/build --output=/absolute/path/to/results.json --repeat=3
```

Use `--checks-only=true` for functional checks. Omit it for performance verification. To include demo menu switching and delayed-module loading, start the plugin demo server and pass its URL through `--dev-url`.

The script records full dense scans, first retained matches, cancellation, navigation, real wheel scrolling, heap, process-family RSS and repeated lifecycle cleanup. Complex-text cases use real Chinese, English and Arabic fields. Missing RSS samples, sampling errors, resource-limit violations and final-sample overruns fail the case.

Frame reports retain original rAF start/end timestamps and slow-frame decision data. Only machine-precision error near the 50ms threshold is excluded; real 50.0001ms and 50.1ms intervals still count. First-frame exclusion, FPS, P95 and the 1% slow-frame budget retain their definitions. Functional assertion or performance-budget failures produce a nonzero exit code. Raw results and environment details should accompany performance claims in a PR.
