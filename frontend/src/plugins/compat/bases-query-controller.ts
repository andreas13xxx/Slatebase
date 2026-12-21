/**
 * BasesQueryController — feeds a plugin-contributed Bases view its data.
 *
 * This is the bridge between a plugin's Bases view and Slatebase's Bases data
 * layer. It does NOT introduce a second query pipeline: it calls the same
 * `runBaseQuery` the built-in table uses, so a plugin view and the built-in
 * table see identical rows. Formula columns are evaluated with the shared
 * engine (`shared-contracts/src/bases/formula/`).
 *
 * Each run produces `BasesEntry` objects whose column values are wrapped as
 * `Value` objects (via `bases-value-factory`), sets them on the view
 * (`view.data`, `view.allProperties`) and calls `view.onDataUpdated()`.
 * A `vault:change` event for this vault re-runs the query and calls
 * `onDataUpdated()` again — the same live-refresh behaviour as the table.
 *
 * @module bases-query-controller
 */

import type { IApiClient } from '../../api'
import type { BaseDocument, BaseRow, BaseView } from '@slatebase/shared-contracts'
import type { PropertyType } from '../../state/propertyTypes'
import { runBaseQuery } from '../../bases/query-engine'
import { LINK_FIELDS } from '@slatebase/shared-contracts'
import { computeSummaries, durationMs, evaluateFormula, evaluateFormulaColumn, formatFormulaValue, isDuration, rowContext, rowValueKey, type FormulaValue } from '@slatebase/shared-contracts'
import { groupRows, UNGROUPED } from '../../components/bases/base-groups'
import { onRealtimeVaultChange } from '../../state/realtimeVaultBridge'
import { extractErrorMessage } from '../../utils/error'
import { toValue } from './bases-value-factory'
import {
  StringValue, NumberValue, BooleanValue, NullValue, DateValue, DurationValue, FileValue, HTMLValue, IconValue,
  ImageValue, LinkValue, ListValue, ObjectValue, RegExpValue, type Value,
} from './bases-values'
import { debugOnce, warnOnce } from './log'
import { translateNow } from '../../i18n'
import { getActiveVaultShimRef, treeNodeToTFile } from './shims/vault-shim'
import type { DirectoryTree } from '../../types'

/** Rows whose note content is read ahead for the metadata cache, and how many reads run at once. */
const PREFETCH_MAX_ROWS = 100
const PREFETCH_CONCURRENCY = 5
/** Retries of `onDataUpdated()` while a plugin's map style is still loading. */
const DATA_UPDATE_MAX_RETRIES = 5
const DATA_UPDATE_RETRY_MS = 300

/** The subset of a BasesView instance this controller drives. */
export interface DrivableBasesView {
  type?: string
  config?: unknown
  allProperties?: string[]
  data?: unknown
  onDataUpdated?(): void | Promise<unknown>
}

/**
 * Evaluates one formula column for a row via the shared engine (same as the
 * built-in table), so a plugin view's formula columns see `file.*`, other
 * formulas and `this` exactly like the table does — rather than a separate,
 * narrower context.
 */
function formulaValue(doc: BaseDocument, row: BaseRow, formulaKey: string, thisRow: BaseRow | undefined): Value {
  const result = evaluateFormulaColumn(doc, row, formulaKey, thisRow)
  if (!result.ok) {
    // Obsidian hands the plugin an error value; the Value API here has none, so the plugin sees
    // an empty value. The reason is logged once per formula and message instead of vanishing.
    warnOnce(`bases-plugin-formula:${formulaKey}:${result.error}`, `Bases formula "${formulaKey}" failed for a plugin view: ${result.error}`)
    return NullValue.value
  }
  return toTypedValue(result.value)
}

/**
 * Wraps a formula result in the `Value` subclass Obsidian would hand a plugin: a duration stays a
 * `DurationValue` (its `data` is the length in ms), a link a `LinkValue`, an object an `ObjectValue`,
 * and a list is a `ListValue` of its converted items.
 */
function toTypedValue(v: FormulaValue | undefined): Value {
  if (v === null || v === undefined) return NullValue.value
  if (typeof v === 'number') return new NumberValue(v)
  if (typeof v === 'boolean') return new BooleanValue(v)
  if (typeof v === 'string') return new StringValue(v)
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? NullValue.value : new DateValue(formatFormulaValue(v))
  if (Array.isArray(v)) return new ListValue(v.map(toTypedValue))
  if (isDuration(v)) return new DurationValue(durationMs(v), { months: v.months, ms: v.ms })
  switch (v.kind) {
    case 'link': {
      const link = new LinkValue(v.path)
      link.path = v.path
      if (v.display !== undefined) link.displayText = v.display
      return link
    }
    case 'html': return new HTMLValue(v.html)
    case 'icon': return new IconValue(v.name)
    case 'image': return new ImageValue(v.path)
    case 'regex': return new RegExpValue({ source: v.source, flags: v.flags })
    case 'object': return new ObjectValue(new Map([...v.entries].map(([k, item]) => [k, toTypedValue(item)])))
  }
}

/** Normalizes a raw row value into a string[] for the value factory. */
function toStringList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v))
  if (raw === undefined || raw === null) return []
  return [String(raw)]
}

/**
 * The `TFile` for a row. Plugins treat `entry.file` as a real TFile — they read
 * `basename` (node labels, item titles), key `metadataCache.resolvedLinks` by
 * its `path` and hand it to `getFileCache()`. Prefer the vault's own object;
 * synthesize one with the same shape when the file is not in the tree yet.
 */
function resolveEntryFile(row: BaseRow): unknown {
  const vault = getActiveVaultShimRef() as { getFileByPath?(p: string): unknown } | null
  const found = vault?.getFileByPath?.(row.path)
  if (found) return found
  const name = row.path.split('/').pop() ?? row.path
  return treeNodeToTFile({ name, path: row.path, type: 'file' } as unknown as DirectoryTree, null)
}

/** Computes a summary over a subset of a result's entries (installed by the controller). */
export type SummaryResolver = (entries: unknown[], prop: string, summaryKey: string) => unknown

/**
 * Drives a plugin Bases view. Call `start()` once (runs the first query and
 * subscribes to live updates); call `stop()` on teardown. The controller
 * writes `data`/`allProperties`/`config` onto `view` before each
 * `onDataUpdated()`.
 */
export class BasesQueryController {
  private readonly apiClient: IApiClient
  private readonly vaultId: string
  private doc: BaseDocument
  private view: BaseView
  /** The host row of the last query (`this`), for `config.getEvaluatedFormula()`. */
  private thisRow: BaseRow | undefined
  private readonly hostPath: string | undefined
  private readonly target: DrivableBasesView
  private readonly onError: (message: string) => void
  private readonly onTruncated: (truncated: boolean) => void
  /** The row each published entry was built from, so a summary can be computed over a subset of entries. */
  private readonly entryRows = new WeakMap<object, BaseRow>()
  private unsubscribe: (() => void) | null = null
  private declaredTypes: Map<string, PropertyType> = new Map()
  private stopped = false
  /** Notes whose prefetch read failed; not retried on every refresh. */
  private readonly unreadable = new Set<string>()

  constructor(opts: {
    apiClient: IApiClient
    vaultId: string
    doc: BaseDocument
    view: BaseView
    /** Vault-relative path of the host note `this` refers to; absent when there is no host. */
    hostPath?: string
    target: DrivableBasesView
    onError?: (message: string) => void
    /** Told after each query whether the candidate cap cut the result (the host shows the notice). */
    onTruncated?: (truncated: boolean) => void
  }) {
    this.apiClient = opts.apiClient
    this.vaultId = opts.vaultId
    this.doc = opts.doc
    this.view = opts.view
    this.hostPath = opts.hostPath
    this.target = opts.target
    this.onError = opts.onError ?? (() => {})
    this.onTruncated = opts.onTruncated ?? (() => {})
  }

  /**
   * The `.base` changed (an edit, a toolbar change, `config.set()`): re-run the query with the new
   * document instead of remounting the plugin view, which would lose its state (map position, scroll).
   */
  update(doc: BaseDocument, view: BaseView): void {
    if (this.stopped) return
    this.doc = doc
    this.view = view
    void this.refresh()
  }

  /**
   * `BasesViewConfig.getEvaluatedFormula(view, key)`: the view option `key` holds an expression
   * (a `BasesFormulaOption`), evaluated against the host note like a formula column would be.
   */
  evaluateConfigFormula(source: unknown, key: string): Value {
    if (typeof source !== 'string' || source.trim() === '') return NullValue.value
    const host: BaseRow = this.thisRow ?? { path: this.hostPath ?? '', fileName: '', values: {} }
    const result = evaluateFormula(source, rowContext(host, this.doc, this.thisRow))
    if (!result.ok) {
      warnOnce(`bases-config-formula-error:${key}:${result.error}`, `BasesViewConfig.getEvaluatedFormula("${key}") failed: ${result.error}`)
      return NullValue.value
    }
    return toTypedValue(result.value)
  }

  /** Runs the first query, loads declared property types, and subscribes to vault:change. */
  async start(): Promise<void> {
    const config = this.target.config as { _resolveFormula?: (key: string) => unknown; get?(key: string): unknown } | undefined
    if (config) config._resolveFormula = (key) => this.evaluateConfigFormula(config.get?.(key), key)
    try {
      const registry = await this.apiClient.getPropertyTypes(this.vaultId)
      for (const entry of registry.entries) this.declaredTypes.set(entry.key, entry.type)
    } catch (err) {
      // A missing/failed property-type registry is non-fatal — fall back to inference.
      debugOnce(`bases-plugin-property-types:${this.vaultId}`, 'Bases plugin view: property types not loaded, types are inferred from the values', err)
    }
    await this.refresh()
    this.unsubscribe = onRealtimeVaultChange((event) => {
      if (event.vaultId === this.vaultId && !this.stopped) void this.refresh()
    })
  }

  /**
   * Property keys a plugin view references through its own view config (not
   * through `view.order`). The Maps plugin, for instance, reads
   * `config.getAsPropertyId('coordinates')` and then `entry.getValue(thatProp)`
   * — the referenced property is whatever STRING sits in the view's config
   * bucket (`_unknown`), e.g. `coordinates: geo`. These string values are
   * candidate property names, so request them as extra query columns; a value
   * that is not a real property simply returns no row value, which is harmless.
   */
  private pluginConfigColumns(): string[] {
    const u = this.view._unknown ?? {}
    const cols = new Set<string>()
    for (const value of Object.values(u)) {
      if (typeof value === 'string' && value.trim()) cols.add(value.trim())
    }
    // A plugin view can read any link list through `entry.getValue()`, and its forward links feed
    // the shared metadata cache (`publishIndexedLinks`): always fetch all three.
    for (const field of LINK_FIELDS) cols.add(field)
    return Array.from(cols)
  }

  /**
   * Hands each row's forward links (from the server's link index) to the
   * shared metadata cache, so `app.metadataCache.resolvedLinks` — which a
   * graph view walks for its edges — knows them without reading every note.
   */
  private publishIndexedLinks(rows: BaseRow[]): void {
    const cache = (window as unknown as { app?: { metadataCache?: { setIndexedLinks?(p: string, l: string[]): void } } })
      .app?.metadataCache
    if (typeof cache?.setIndexedLinks !== 'function') return
    for (const row of rows) {
      const links = row.values['file.links']
      cache.setIndexedLinks(row.path, Array.isArray(links) ? links.map(String) : [])
    }
  }

  /** Re-runs the query and calls the view's onDataUpdated(). */
  async refresh(): Promise<void> {
    try {
      const { rows, thisRow, truncated } = await runBaseQuery(
        this.apiClient, this.vaultId, this.doc, this.view, this.hostPath, this.pluginConfigColumns(),
      )
      if (this.stopped) return
      this.thisRow = thisRow
      this.onTruncated(truncated)
      this.publishIndexedLinks(rows)
      const entries = rows.map((row) => this.buildEntry(row, thisRow))
      const columns = this.view.order ?? Object.keys(this.doc.properties ?? {})
      this.target.allProperties = columns
      const QueryResult = window.obsidian?.['BasesQueryResult'] as unknown as (new (e: unknown[], g?: unknown[], p?: string[], s?: SummaryResolver) => unknown) | undefined
      const groups = this.buildGroups(rows, entries)
      this.target.data = QueryResult ? new QueryResult(entries, groups, columns, (subset, prop, key) => this.summaryValue(subset, prop, key)) : entries
      this.notifyDataUpdated()
      void this.prefetchContent(rows)
    } catch (err) {
      if (!this.stopped) this.onError(extractErrorMessage(err, translateNow('basesUi.queryFailed')))
    }
  }

  /**
   * Reads the notes of the first rows so `metadataCache.getCache(path)` knows their
   * sections, headings and links — real Obsidian has this for every note up front.
   * Plugin cards use it, e.g. TaskNotes' "task has details" icon is shown only
   * when the cache reports a non-frontmatter section. Reads are bounded and run in
   * the background; the view is refreshed once if anything new was learned.
   */
  private async prefetchContent(rows: BaseRow[]): Promise<void> {
    const app = (window as unknown as { app?: {
      vault?: { getFileByPath?(p: string): unknown; read?(f: unknown): Promise<string> }
      metadataCache?: { getCache?(p: string): unknown }
    } }).app
    const vault = app?.vault
    const cache = app?.metadataCache
    if (!vault?.getFileByPath || !vault.read || !cache?.getCache) return
    const pending = rows
      .slice(0, PREFETCH_MAX_ROWS)
      .filter((r) => r.path.toLowerCase().endsWith('.md') && !this.unreadable.has(r.path) && !cache.getCache?.(r.path))
    if (pending.length === 0) return
    let learned = 0
    let next = 0
    const worker = async (): Promise<void> => {
      while (!this.stopped && next < pending.length) {
        const row = pending[next++]!
        const file = vault.getFileByPath?.(row.path)
        if (!file) continue
        try {
          await vault.read?.(file)
          learned++
        } catch {
          // An unreadable note keeps an empty cache entry and is not retried.
          this.unreadable.add(row.path)
        }
      }
    }
    await Promise.all(Array.from({ length: PREFETCH_CONCURRENCY }, worker))
    if (this.stopped || learned === 0) return
    this.notifyDataUpdated()
  }

  /**
   * Calls the plugin's `onDataUpdated()` and reports failures, sync or async
   * (plugins often declare it `async`, so a throw arrives as a rejected promise).
   * A map view that touches its style before MapLibre finished loading it fails
   * with "Style is not done loading"; that is retried a few times.
   */
  private notifyDataUpdated(attempt = 0): void {
    const fail = (err: unknown): void => {
      if (this.stopped) return
      const msg = err instanceof Error ? err.message : String(err)
      if (/not done loading/i.test(msg) && attempt < DATA_UPDATE_MAX_RETRIES) {
        setTimeout(() => this.notifyDataUpdated(attempt + 1), DATA_UPDATE_RETRY_MS)
        return
      }
      warnOnce('BasesQueryController.onDataUpdated', '[BasesQueryController] plugin onDataUpdated() threw:', err)
    }
    try {
      const result: unknown = this.target.onDataUpdated?.()
      if (result && typeof (result as Promise<unknown>).then === 'function') {
        ;(result as Promise<unknown>).then(undefined, fail)
      }
    } catch (err) {
      fail(err)
    }
  }

  /**
   * Splits the entries into `BasesEntryGroup`s per the view's `groupBy` (same
   * grouping as the built-in table: `groupOrder`, direction, "no value" last).
   * Returns `undefined` for an ungrouped view — `BasesQueryResult` then reports
   * the single key-less group Obsidian reports for it.
   */
  private buildGroups(rows: BaseRow[], entries: unknown[]): unknown[] | undefined {
    const grouped = groupRows(rows, this.view)
    if (!grouped) return undefined
    const GroupCtor = window.obsidian?.['BasesEntryGroup'] as unknown as (new () => { key: unknown; entries: unknown[] }) | undefined
    if (!GroupCtor) return undefined
    const entryByRow = new Map<BaseRow, unknown>(rows.map((row, i) => [row, entries[i]]))
    const property = rowValueKey(this.view.groupBy?.property ?? '')
    return grouped.map((g) => {
      const group = new GroupCtor()
      // A group of notes without a value has no key (`hasKey()` is false).
      group.key = g.key === UNGROUPED ? null : toValue([g.key], this.declaredTypes.get(property))
      group.entries = g.rows.map((r) => entryByRow.get(r))
      return group
    })
  }

  /** Builds a BasesEntry (via the global class) for one row, with Value columns. */
  private buildEntry(row: BaseRow, thisRow: BaseRow | undefined): unknown {
    const EntryCtor = window.obsidian?.['BasesEntry'] as unknown as (new (app?: unknown) => {
      file: unknown
      setValue(key: string, value: unknown): void
    }) | undefined
    const columns = this.view.order ?? Object.keys(this.doc.properties ?? {})
    const formulaKeys = new Set(Object.keys(this.doc.formulas ?? {}))

    const entry = EntryCtor ? new EntryCtor() : ({ file: null, setValue() {} } as { file: unknown; setValue(k: string, v: unknown): void })
    entry.file = resolveEntryFile(row)

    // `file.*` pseudo-properties resolve on every entry in Obsidian, whether or
    // not they are displayed columns — a chart's X axis (`x: file.name`) or a
    // timeline's title field reads them without listing them in `order`.
    entry.setValue('file.name', new StringValue(row.fileName))
    entry.setValue('file.path', new StringValue(row.path))
    for (const [key, value] of this.fileProperties(row, entry.file)) entry.setValue(key, value)

    // Displayed columns (incl. formula and file.* pseudo-columns).
    for (const col of columns) {
      const formulaKey = col.startsWith('formula.') ? col.slice('formula.'.length) : col
      if (formulaKeys.has(formulaKey)) {
        entry.setValue(col, formulaValue(this.doc, row, formulaKey, thisRow))
      } else if (col === 'file.name') {
        entry.setValue(col, new StringValue(row.fileName))
      } else {
        // Obsidian writes `note.status`; the row holds frontmatter under the bare key.
        const key = rowValueKey(col)
        entry.setValue(col, toValue(toStringList(row.values[key]), this.declaredTypes.get(key)))
      }
    }

    // Every other property the query returned (e.g. a plugin's marker
    // properties like `coordinates`, which are not displayed columns). The
    // plugin reads them via `entry.getValue(<prop>)`, so they must be present
    // on the entry even though they are not in the view's column order.
    for (const key of Object.keys(row.values)) {
      if (columns.includes(key) || columns.includes(`note.${key}`)) continue
      entry.setValue(key, toValue(toStringList(row.values[key]), this.declaredTypes.get(key)))
    }

    // Plugins such as TaskNotes build their cards from the note's raw properties
    // (`entry.properties`), not from `getValue()`. Without them only the title is
    // left. Bare keys, formulas and `file.*` excluded — those are not frontmatter.
    ;(entry as { properties?: Record<string, unknown> }).properties = this.rawProperties(row)

    this.entryRows.set(entry, row)
    return entry
  }

  /**
   * `BasesQueryResult.getSummaryValue()`: the summary `summaryKey` (a built-in such as `Sum`, or a custom one
   * from the base's `summaries:` map) of property `prop` over `entries`. `NullValue` if it is not computable.
   */
  private summaryValue(entries: unknown[], prop: string, summaryKey: string): Value {
    const rows: BaseRow[] = []
    for (const entry of entries) {
      const row = typeof entry === 'object' && entry !== null ? this.entryRows.get(entry) : undefined
      if (row) rows.push(row)
    }
    const computed = computeSummaries(rows, { ...this.view, summaries: { [prop]: summaryKey } }, this.doc)
    return toTypedValue(computed[prop]?.value ?? null)
  }

  /**
   * The `file.*` properties derivable without a query column: from the path (`ext`, `folder`,
   * `basename`, `file`) and from the file's stat when the vault shim has one (`size`, `ctime`,
   * `mtime`). `file.tags` and `file.links` need the index, so they appear only as query columns.
   */
  private fileProperties(row: BaseRow, file: unknown): Array<[string, Value]> {
    const slash = row.path.lastIndexOf('/')
    const name = slash === -1 ? row.path : row.path.slice(slash + 1)
    const dot = name.lastIndexOf('.')
    const out: Array<[string, Value]> = [
      ['file.ext', new StringValue(dot > 0 ? name.slice(dot + 1) : '')],
      ['file.folder', new StringValue(slash === -1 ? '' : row.path.slice(0, slash))],
      ['file.basename', new StringValue(row.fileName)],
      ['file.file', new FileValue(file ?? row.path)],
    ]
    const stat = (file as { stat?: { size?: unknown; ctime?: unknown; mtime?: unknown } } | null)?.stat
    if (typeof stat?.size === 'number') out.push(['file.size', new NumberValue(stat.size)])
    if (typeof stat?.ctime === 'number' && stat.ctime > 0) out.push(['file.ctime', new DateValue(new Date(stat.ctime).toISOString())])
    if (typeof stat?.mtime === 'number' && stat.mtime > 0) out.push(['file.mtime', new DateValue(new Date(stat.mtime).toISOString())])
    return out
  }

  /** The row's note properties as plain frontmatter-shaped values (bare keys). */
  private rawProperties(row: BaseRow): Record<string, unknown> {
    const props: Record<string, unknown> = {}
    for (const [key, raw] of Object.entries(row.values)) {
      if (key.startsWith('file.') || key.startsWith('formula.')) continue
      const bare = key.replace(/^note\./, '')
      const list = toStringList(raw)
      if (list.length === 0) continue
      const type = this.declaredTypes.get(key) ?? this.declaredTypes.get(bare)
      if (list.length > 1 || type === 'list' || type === 'tags') props[bare] = list
      else if (type === 'number' && list[0] !== undefined && list[0].trim() !== '' && Number.isFinite(Number(list[0]))) props[bare] = Number(list[0])
      else if (type === 'checkbox' && (list[0] === 'true' || list[0] === 'false')) props[bare] = list[0] === 'true'
      else props[bare] = list[0]
    }
    return props
  }

  /** Unsubscribes from live updates. Safe to call more than once. */
  stop(): void {
    this.stopped = true
    this.unsubscribe?.()
    this.unsubscribe = null
  }
}
