/**
 * Bases data model types — Obsidian-compatible `.base` YAML format.
 *
 * A `.base` file declares, over a vault's metadata layer: which notes to
 * include (filters), which columns to show (properties + formulas), and one
 * or more named views (table first). Forward-compatible: unknown fields are
 * preserved via `_unknown` passthrough, mirroring the Canvas parser so a
 * round-trip never drops newer Obsidian `.base` fields.
 *
 * This file models the on-disk shape (plus the query-route wire types). Spec building,
 * filtering and formula columns live in `base-eval.ts`, the expression engine in `formula/`;
 * the frontend's `bases/query-engine.ts` only adds the API round-trip.
 */

// ─── Filters ────────────────────────────────────────────────────────────────

/**
 * A filter node in the Obsidian `.base` format. A leaf is an EXPRESSION STRING
 * (`'status != "done"'`, `file.hasTag("book")`), evaluated by the shared
 * expression engine (`formula/`); a group is one of `and`/`or`/`not` holding
 * further nodes. `not` is a group operator (every child must be false), not a
 * per-condition flag — this matches Obsidian, and replaces the earlier
 * invented object-condition schema (removed; no backward compatibility).
 */
export type BaseFilterNode = string | BaseFilterAnd | BaseFilterOr | BaseFilterNot

/** An AND group — every child must match. */
export interface BaseFilterAnd {
  and: BaseFilterNode[]
}

/** An OR group — at least one child must match. */
export interface BaseFilterOr {
  or: BaseFilterNode[]
}

/** A NOT group — none of the children may match. */
export interface BaseFilterNot {
  not: BaseFilterNode[]
}

// ─── Formulas ─────────────────────────────────────────────────────────────────

/**
 * A map of formula column id → expression source. The expression is evaluated
 * per row by the `formula/` interpreter and is display-only (never written
 * back into a note).
 */
export type BaseFormulas = Record<string, string>

// ─── Column / property display metadata ─────────────────────────────────────

/** Per-column display metadata (display name and future column hints). */
export interface BaseColumnMeta {
  /** Human-readable column header. Falls back to the key if absent. */
  displayName?: string
  /** Unknown fields preserved for round-trip compatibility. */
  _unknown?: Record<string, unknown>
}

/** Map of column id (property key or formula id) → display metadata. */
export type BaseProperties = Record<string, BaseColumnMeta>

// ─── Views ──────────────────────────────────────────────────────────────────

/** Sort direction for a view column. */
export type BaseSortDirection = 'asc' | 'desc'

/** A single sort clause within a view. */
export interface BaseSortClause {
  /** Column id (property key or formula id) to sort by. */
  column: string
  /** Direction; defaults to `asc`. */
  direction?: BaseSortDirection
}

/**
 * Grouping spec for a view (the Obsidian `groupBy` object). `property` is the
 * column id to group by; `direction` orders the groups (case preserved from
 * the file, compared case-insensitively).
 */
export interface BaseGroupBy {
  property: string
  direction?: string
}

/** One `groupOrder` entry: a group value, or `null` for entries without a value. */
export type BaseGroupValue = string | number | boolean | null

/** Per-view summary assignment: column id → named summary (e.g. `Average`). */
export type BaseSummaries = Record<string, string>

/**
 * The view types Slatebase renders itself (Obsidian's built-in layouts: table, cards, list and,
 * since 1.14, kanban). Every other `type` belongs to a plugin (`registerBasesView`), e.g. `map`.
 */
export const BUILT_IN_VIEW_TYPES: ReadonlySet<string> = new Set(['table', 'cards', 'kanban', 'list'])

/**
 * A named view within a base. The `BUILT_IN_VIEW_TYPES` render in-app; other
 * `type` values are handed to a plugin-registered view or round-trip untouched.
 */
export interface BaseView {
  /** View type. A built-in type renders in-app; others via a plugin or `_unknown`. */
  type: string
  /** View name shown in the view switcher. */
  name?: string
  /** Ordered list of column ids to display. */
  order?: string[]
  /** Sort clauses applied in order. */
  sort?: BaseSortClause[]
  /**
   * Grouping spec, used by every built-in view: each distinct value of
   * `groupBy.property` becomes a group (a collapsible section in table and list, a
   * column of the Kanban board, a row of cards); notes with no value form an
   * "Ohne {property}" group.
   */
  groupBy?: BaseGroupBy
  /** View-level filter (concatenated with the document filter via AND). */
  filters?: BaseFilterNode
  /** Maximum rows this view shows. */
  limit?: number
  /**
   * Ordered list of `groupBy` values to show. When set, only these groups appear,
   * in this order; an empty list hides all groups; `null` is the group of entries
   * with no value (Obsidian 1.14.3).
   */
  groupOrder?: BaseGroupValue[]
  /** Cards: property (column id) holding the card image (attachment link, URL or `#hex` colour). */
  image?: string
  /** Cards: `cover` (crops, default) or `contain` (no crop). */
  imageFit?: string
  /** Cards: image aspect ratio as width / height (default 1). */
  imageAspectRatio?: number
  /** Cards: card width in px (default 200). */
  cardSize?: number
  /** Kanban: width of each column (and its cards) in px; unset is automatic. Written by Obsidian (`columnWidth: 360`). */
  columnWidth?: number
  /** Column id → named summary aggregation. */
  summaries?: BaseSummaries
  /** Table: column id → column width in px (Obsidian's `columnSize`). A column without an entry sizes itself. */
  columnSize?: Record<string, number>
  /**
   * Table: row height. Obsidian writes `medium`, `tall` or `extra`; absent is the
   * default (short). Unknown values are kept as written and shown as the default.
   */
  rowHeight?: string
  /**
   * List: marker in front of each entry. Obsidian writes `number` or `none`;
   * absent is the default (bullet). Unknown values are kept and shown as bullets.
   */
  markers?: string
  /** List: indent the property line under the entry title. */
  indentProperties?: boolean
  /** List: text between the property values of one entry (Obsidian writes e.g. `;`). */
  separator?: string
  /** Unknown fields preserved for round-trip compatibility. */
  _unknown?: Record<string, unknown>
}

// ─── Document ─────────────────────────────────────────────────────────────────

/** A parsed `.base` document. */
export interface BaseDocument {
  /** Root filter node, or undefined when the base includes the whole vault. */
  filters?: BaseFilterNode
  /** Formula column definitions (id → expression). */
  formulas?: BaseFormulas
  /** Per-column display metadata. */
  properties?: BaseProperties
  /** Custom summary formula definitions (id → expression). */
  summaries?: BaseSummaries
  /** Named views; at least one is expected for rendering. */
  views: BaseView[]
  /** Unknown top-level fields preserved for round-trip compatibility. */
  _unknown?: Record<string, unknown>
}

// ─── Query / row model (runtime, not persisted) ──────────────────────────────

/** A resolved table row: a note plus the raw values of its requested columns. */
export interface BaseRow {
  /** Vault-relative path of the note. */
  path: string
  /** File name without extension (the `file.name` pseudo-column). */
  fileName: string
  /** Raw property values keyed by property key. */
  values: Record<string, unknown>
  /**
   * Property keys known to be lists vault-wide (from the backend's registry +
   * observed multi-value form). A one-element value for such a key stays a
   * list instead of unwrapping to a scalar. Absent falls back to `LIST_KEYS`.
   */
  listKeys?: ReadonlySet<string>
}

// ─── Parse result ─────────────────────────────────────────────────────────────

/** A single validation error with an optional path into the document. */
export interface BaseValidationError {
  message: string
  path?: string
}

/** Result of parsing a `.base` file: either a document or a list of errors. */
export type BaseParseResult =
  | { success: true; document: BaseDocument; errors?: BaseValidationError[] }
  | { success: false; errors: BaseValidationError[] }

// ─── Query wire types (mirror backend BaseQuerySpec / BaseQueryResult) ────────

/** A single sort clause sent to the backend query route. */
export interface BaseQuerySortWire {
  column: string
  direction?: 'asc' | 'desc'
}

/**
 * Normalized query spec posted to `POST /vaults/:vaultId/bases/query`. The rich
 * Obsidian filter expressions are evaluated by the caller (`filterRows`); the
 * backend only returns candidate rows. `filters` carries a CONSERVATIVE
 * structured prefilter (a necessary-condition subset extracted from the
 * expression filter, see `prefilter.ts`) so the backend can narrow candidates
 * BEFORE its row cap applies — it never replaces the client-side filter.
 */
export interface BaseQuerySpecWire {
  columns: string[]
  sort?: BaseQuerySortWire[]
  limit?: number
  /** Conservative structured prefilter (backend `BaseQueryNode` shape). */
  filters?: unknown
  /**
   * `file.*` pseudo-columns referenced by the base (column, sort, filter or
   * formula), e.g. `file.size`. The backend derives these itself, but a stat()
   * is only worth doing when actually referenced; `file.size` is the one that
   * needs it. The link lists go by `linkFields` instead.
   */
  fileColumns?: string[]
  /**
   * Return EVERY property of each note (up to a backend cap), not only the requested columns. Set
   * when an expression reads `file.properties` / `this.file.properties`, which are objects of all of
   * a note's properties.
   */
  allProperties?: boolean
  /**
   * Which of `file.links`, `file.embeds` and `file.backlinks` the rows must carry: only the ones the
   * base reads, so a large vault does not send every note's link lists with every row. Omitted means
   * all three (an older client, or one that cannot tell in advance, like a plugin view).
   */
  linkFields?: string[]
}

/** The `file.*` fields that hold a note's link lists (see `BaseQuerySpecWire.linkFields`). */
export const LINK_FIELDS: readonly string[] = ['file.links', 'file.embeds', 'file.backlinks']

/** A single row returned by the backend query. */
export interface BaseQueryRowWire {
  path: string
  fileName: string
  ctime?: number | undefined
  mtime?: number | undefined
  /** File extension without the dot (`file.ext`), e.g. `md`. */
  ext?: string | undefined
  /** Parent folder path (`file.folder`), '' for a vault-root file. */
  folder?: string | undefined
  /** All tags on the file (`file.tags`), without the leading `#`. */
  tags?: string[] | undefined
  /** Internal link targets in the file (`file.links`), vault-relative. */
  links?: string[] | undefined
  /** Embed targets in the file (`file.embeds`), vault-relative. */
  embeds?: string[] | undefined
  /** File size in bytes (`file.size`), when the base referenced it. */
  size?: number | undefined
  /** Vault-relative paths of files linking to this one (`file.backlinks`). */
  backlinks?: string[] | undefined
  values: Record<string, string[]>
}

/** The backend query response. */
export interface BaseQueryResultWire {
  rows: BaseQueryRowWire[]
  total: number
  /**
   * True when the backend hit its candidate-row cap, so `rows` may be missing
   * matches. The view surfaces this so the result is never silently truncated.
   */
  truncated?: boolean
  /**
   * Property keys the backend knows to be LISTS vault-wide — either declared
   * `list`/`tags`/`aliases` in the property-type registry, or observed with two
   * or more values somewhere in the vault. The engine treats a one-element
   * value for such a key as a list instead of unwrapping it to a scalar, so a
   * genuinely list-typed property with a single current value still behaves as
   * a list. Absent/empty falls back to the static `LIST_KEYS` heuristic.
   */
  listKeys?: string[]
  /**
   * Every frontmatter property key observed across the MATCHED notes (after the
   * base's structured prefilter, independent of the row limit). The toolbar
   * offers these as pickable columns so a user sees the properties of the
   * base's own files — Obsidian's behaviour — not just the requested columns.
   */
  propertyKeys?: string[]
}
