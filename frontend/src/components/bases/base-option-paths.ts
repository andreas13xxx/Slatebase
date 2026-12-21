/**
 * The vault paths a plugin view's `file` / `folder` option offers, as Obsidian does: every file
 * (or folder) of the open vault the option's `filter(TFile | TFolder)` lets through. Read from the
 * plugin compat vault, so the filter gets the same `TFile`/`TFolder` objects as in Obsidian.
 */

import { getActiveVaultShimRef } from '../../plugins/compat/shims/vault-shim'
import { warnFailure } from '../../utils/reportFailure'

/** Upper bound of suggestions, so a vault with many files does not build a huge list. */
const MAX_PATH_SUGGESTIONS = 2000

interface PathLike { path: string; children?: unknown }

/** Paths of the vault's files (`kind: 'file'`) or folders (`'folder'`, root excluded) that pass `filter`. */
export function optionPaths(kind: 'file' | 'folder', filter?: (entry: never) => boolean): string[] {
  const vault = getActiveVaultShimRef()
  if (!vault) return []
  const entries = (kind === 'file' ? vault.getFiles() : vault.getAllLoadedFiles()) as unknown as PathLike[]
  const out: string[] = []
  let filterFailed = false
  for (const entry of entries) {
    if (kind === 'folder' && (!Array.isArray(entry.children) || entry.path === '' || entry.path === '/')) continue
    if (filter && !filterFailed) {
      try {
        if (filter(entry as never) === false) continue
      } catch (err) {
        // A throwing filter offers everything rather than nothing, but not silently.
        warnFailure('bases', err, `A plugin view ${kind} option filter() threw`)
        filterFailed = true
      }
    }
    out.push(entry.path)
    if (out.length >= MAX_PATH_SUGGESTIONS) break
  }
  return out.sort((a, b) => a.localeCompare(b))
}
