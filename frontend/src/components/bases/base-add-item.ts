/**
 * Pure helpers for `bases:add-item` — deriving where a new note goes and what
 * its blank frontmatter looks like, from the base's own definition. Kept out of
 * BasesView so they are unit-testable without mounting the component.
 */

import type { BaseDocument, BaseFilterNode, BaseView } from '@slatebase/shared-contracts'
import type { IApiClient } from '../../api'

/** Matches `file.inFolder("X")` / `file.inFolder('X')` and captures the folder. */
const IN_FOLDER_RE = /file\.inFolder\(\s*["']([^"']+)["']\s*\)/

/**
 * Target folder for a new note: the folder named by the first `file.inFolder`
 * filter (document or view), else '' (vault root). A note created there will
 * satisfy that folder filter and so appear as a row.
 */
export function deriveBaseScopeFolder(doc: BaseDocument, view: BaseView | undefined): string {
  const fromView = view ? findInFolder(view.filters) : null
  if (fromView) return fromView
  const fromDoc = findInFolder(doc.filters)
  return fromDoc ?? ''
}

/** Walks a filter tree (strings + and/or/not groups) for the first file.inFolder folder. */
function findInFolder(node: BaseFilterNode | undefined): string | null {
  if (!node) return null
  if (typeof node === 'string') {
    const m = IN_FOLDER_RE.exec(node)
    return m ? m[1]! : null
  }
  // A `not` group names a folder the note must NOT be in: never a target.
  if ('not' in node) return null
  const children = 'and' in node ? node.and : node.or
  for (const child of children) {
    const found = findInFolder(child)
    if (found) return found
  }
  return null
}

/**
 * Blank YAML frontmatter for the displayed property columns — Obsidian's "new
 * item from a base" behaviour: the displayed properties are already in the
 * frontmatter, and the base's filters pre-fill them where possible so the new
 * note actually matches (and the active filters are respected). Pre-fill
 * sources, in precedence:
 *   1. `overrides` (e.g. the Kanban column a note is created in → its groupBy
 *      value), highest priority so the note lands in the right column.
 *   2. a `property == "X"` equality filter → that key gets X.
 *   3. a `file.hasTag("X")` filter → the `tags` key gets X.
 * Returns '' when there are no property columns.
 */
export function buildBlankFrontmatter(
  columns: string[],
  doc: BaseDocument,
  view: BaseView | undefined,
  overrides: Record<string, string> = {},
): string {
  if (columns.length === 0 && Object.keys(overrides).length === 0) return ''
  const prefills = collectPrefills(doc.filters)
  if (view) collectPrefills(view.filters, prefills)
  Object.assign(prefills, overrides)
  // An override may name a key that is not a displayed column (e.g. the group
  // property is hidden from the card chips); write it anyway so the note lands
  // in the right group.
  const keys = [...columns]
  for (const key of Object.keys(overrides)) if (!keys.includes(key)) keys.push(key)
  const lines = keys.map((key) => {
    const value = prefills[key]
    return value !== undefined ? `${key}: ${yamlScalar(value)}` : `${key}:`
  })
  return `---\n${lines.join('\n')}\n---\n`
}

/**
 * A value as a YAML scalar: plain when that reads back as the same string (or a plain number),
 * double-quoted otherwise — `Phase: 2`, `#urgent`, `- x`, `[a]`, `true`, a leading/trailing space
 * and the like would otherwise break the frontmatter or turn into another type.
 */
export function yamlScalar(value: string): string {
  // A plain decimal reads back as the same number the Kanban column came from.
  if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value)) return value
  const plain = /^[A-Za-z_À-ɏ][^:#\n\r\t"'\\]*$/.test(value)
    && !/\s$/.test(value)
    && !/:\s|\s#/.test(value)
    // YAML 1.1 booleans/null — including the one-letter y/n — would change type.
    && !/^(true|false|yes|no|on|off|y|n|null|~)$/i.test(value)
  // Anything starting with a digit, sign or dot (1e3, 0x1F, 1_000, 007, 2024-01-05, .5, +1) can
  // parse as a number or date, so it is quoted unless it is a plain decimal (handled above).
  return plain ? value : JSON.stringify(value)
}

/** Matches `prop == "value"` / `prop == 'value'` equality predicates. */
const EQUALITY_RE = /([A-Za-z_][\w-]*)\s*==\s*["']([^"']*)["']/g
/** Matches `file.hasTag("X")` / `file.hasTag('X')` so a tag filter pre-fills `tags`. */
const HAS_TAG_RE = /file\.hasTag\(\s*["']([^"']+)["']\s*\)/g

/**
 * Collects pre-fillable values from a filter tree: `prop == "value"` equalities
 * (key→value) and `file.hasTag("X")` (→ the `tags` key). Only the cheap,
 * unambiguous predicates — `!=`, `contains`, ranges etc. cannot name a concrete
 * value and are left blank.
 */
function collectPrefills(node: BaseFilterNode | undefined, into: Record<string, string> = {}): Record<string, string> {
  if (!node) return into
  if (typeof node === 'string') {
    EQUALITY_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = EQUALITY_RE.exec(node)) !== null) {
      const key = m[1]!
      if (!key.startsWith('file.') && !key.startsWith('formula.')) into[key] = m[2]!
    }
    HAS_TAG_RE.lastIndex = 0
    while ((m = HAS_TAG_RE.exec(node)) !== null) into['tags'] = m[1]!
    return into
  }
  // A `not` group holds values the note must NOT have: never pre-fill them.
  if ('not' in node) return into
  const children = 'and' in node ? node.and : node.or
  for (const child of children) collectPrefills(child, into)
  return into
}

/**
 * Finds a non-colliding `<folder>/<base>.md` path by appending ` 1`, ` 2`, …
 * until the vault tree has no such file. Scans the current tree rather than
 * probing each path, so it is one round-trip.
 */
export async function resolveNewNotePath(
  apiClient: IApiClient,
  vaultId: string,
  folder: string,
  baseName: string,
): Promise<string> {
  const tree = await apiClient.fetchVaultTree(vaultId)
  const existing = new Set<string>()
  collectPaths(tree, existing)
  const prefix = folder ? `${folder}/` : ''
  let candidate = `${prefix}${baseName}.md`
  let n = 1
  while (existing.has(candidate)) {
    candidate = `${prefix}${baseName} ${String(n)}.md`
    n++
  }
  return candidate
}

/** Collects every file path in a directory tree into `into`. */
function collectPaths(node: unknown, into: Set<string>): void {
  if (!node || typeof node !== 'object') return
  const n = node as { path?: string; type?: string; children?: unknown[] }
  if (n.type === 'file' && typeof n.path === 'string') into.add(n.path)
  if (Array.isArray(n.children)) for (const c of n.children) collectPaths(c, into)
}
