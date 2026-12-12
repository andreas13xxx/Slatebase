/**
 * Canvas link index — emulates Obsidian's internal `app.fileManager.linkUpdaters.canvas.canvas.index`.
 *
 * Obsidian keeps, per `.canvas` file, an entry `{ caches, embeds }`. Datacore
 * reads `index[path]` right after `vault.cachedRead()` to learn which files a
 * canvas embeds. Slatebase has no such internal index, so it is filled from the
 * file content the vault shim has just read or written.
 *
 * `embeds` lists the canvas's file nodes. `caches` stays empty: its internal
 * format is not public, and no known plugin needs more than the empty default.
 *
 * @module canvas-link-index
 */

import { parseCanvas } from '../../canvas/parser'
import { warnLog } from './log'

/** One embedded file of a canvas (shaped like a metadata-cache reference). */
export interface CanvasEmbedEntry {
  /** Link target: the file path, plus `subpath` when the node has one. */
  link: string
  /** Original link text; identical to `link`. */
  original: string
  /** Display text; identical to `link`. */
  displayText: string
}

/** Index entry of one canvas file. */
export interface CanvasIndexEntry {
  /** Internal Obsidian cache; always empty here. */
  caches: Record<string, unknown>
  /** Files embedded by the canvas's file nodes. */
  embeds: CanvasEmbedEntry[]
}

const index = new Map<string, CanvasIndexEntry>()

/** True for paths of canvas files. */
export function isCanvasPath(path: string): boolean {
  return path.toLowerCase().endsWith('.canvas')
}

/**
 * Rebuild the entry of one canvas from its JSON text.
 * A canvas that does not parse keeps no entry and logs a warning.
 */
export function updateCanvasIndex(path: string, content: string): void {
  if (!isCanvasPath(path)) return
  const result = parseCanvas(content)
  if (!result.success || !result.document) {
    index.delete(path)
    warnLog(`[PluginCompat] Canvas "${path}" could not be parsed; fileManager.linkUpdaters.canvas.canvas.index has no entry for it.`)
    return
  }
  const embeds: CanvasEmbedEntry[] = []
  for (const node of result.document.nodes) {
    if (node.type !== 'file') continue
    const link = node.subpath ? `${node.file}${node.subpath}` : node.file
    embeds.push({ link, original: link, displayText: link })
  }
  index.set(path, { caches: {}, embeds })
}

/** Drop the entry of a deleted canvas. */
export function removeCanvasIndex(path: string): void {
  index.delete(path)
}

/** Move the entry of a renamed canvas to its new path. */
export function renameCanvasIndex(oldPath: string, newPath: string): void {
  const entry = index.get(oldPath)
  index.delete(oldPath)
  if (entry && isCanvasPath(newPath)) index.set(newPath, entry)
}

/** Forget everything, e.g. on a vault switch. */
export function clearCanvasIndex(): void {
  index.clear()
}

/**
 * The `index` object plugins read: `index[path]`. Only own keys are visible,
 * so a path without a canvas gives `undefined` like in Obsidian.
 */
export function getCanvasIndexObject(): Record<string, CanvasIndexEntry> {
  return new Proxy({} as Record<string, CanvasIndexEntry>, {
    get(_target, prop): unknown {
      return typeof prop === 'string' ? index.get(prop) : undefined
    },
    has(_target, prop): boolean {
      return typeof prop === 'string' && index.has(prop)
    },
    ownKeys(): string[] {
      return [...index.keys()]
    },
    getOwnPropertyDescriptor(_target, prop): PropertyDescriptor | undefined {
      if (typeof prop !== 'string' || !index.has(prop)) return undefined
      return { enumerable: true, configurable: true, value: index.get(prop) }
    },
  })
}
