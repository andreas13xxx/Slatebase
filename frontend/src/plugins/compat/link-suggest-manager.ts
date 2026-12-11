/**
 * Obsidian's built-in link suggest ("[[" completion) exposes a `suggestManager` through
 * `workspace.editorSuggest.suggests`. Plugins patch its methods to add their own targets
 * (Advanced Canvas adds canvas nodes to `getHeadingSuggestions`).
 *
 * Slatebase completes links with its own CodeMirror source (`editor/suggest/link-complete.ts`).
 * This module provides the manager object plugins patch, and the editor calls
 * `getPluginHeadingSuggestions()` so their additions reach the completion list.
 *
 * @module link-suggest-manager
 */

import { debugOnce, warnOnce } from './log'

/** A heading suggestion in the shape of Obsidian's `HeadingSuggestion`. */
export interface LinkHeadingSuggestion {
  heading: string
  [key: string]: unknown
}

/** The manager object plugins patch. Method names follow Obsidian's internal class. */
export class LinkSuggestManager {
  private sourcePath = ''

  /** Obsidian's `app`; resolved lazily because the manager outlives plugin loads. */
  get app(): unknown {
    return (window as unknown as { app?: unknown }).app
  }

  /** Path of the note the link is typed in. */
  getSourcePath(): string {
    return this.sourcePath
  }

  /** Remembers the note the next suggestions are requested for. */
  setSourcePath(path: string): void {
    this.sourcePath = path
  }

  /**
   * Heading suggestions for `path`. The base list is empty on purpose: Slatebase's own
   * completion already lists headings and blocks; plugins append their extra targets.
   */
  async getHeadingSuggestions(_context: unknown, _path: string, _subpath: string): Promise<LinkHeadingSuggestion[]> {
    return []
  }
}

const manager = new LinkSuggestManager()

/** The single manager shared by every plugin and the editor. */
export function getLinkSuggestManager(): LinkSuggestManager {
  return manager
}

/**
 * Asks the (possibly plugin-patched) manager for extra heading-like targets of `targetPath`.
 * Returns the heading texts; a failing plugin is reported and ignored.
 */
export async function getPluginHeadingSuggestions(
  sourcePath: string,
  targetPath: string,
  subpath: string,
): Promise<string[]> {
  manager.setSourcePath(sourcePath)
  try {
    const name = sourcePath.split('/').pop() ?? sourcePath
    const dot = name.lastIndexOf('.')
    // Minimal stand-in for Obsidian's EditorSuggestContext (patches read `context.file`).
    const file = { path: sourcePath, name, extension: dot >= 0 ? name.slice(dot + 1) : '', basename: dot >= 0 ? name.slice(0, dot) : name }
    const result = await manager.getHeadingSuggestions({ file }, targetPath, subpath)
    if (!Array.isArray(result)) {
      debugOnce('link-suggest:non-array', 'getHeadingSuggestions returned a non-array; ignored')
      return []
    }
    return result.flatMap((s) => (typeof s?.heading === 'string' ? [s.heading] : []))
  } catch (err) {
    warnOnce('link-suggest:heading-failed', 'A plugin failed in getHeadingSuggestions; its link targets are skipped', err)
    return []
  }
}
