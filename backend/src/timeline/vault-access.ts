// ─── Timeline — vault access adapter ─────────────────────────────────────────

import fs from 'node:fs/promises'
import path from 'node:path'
import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import { isNodeError } from '../shared/fs-utils.js'
import { assertRealPathInsideVault } from '../vault/index.js'
import type { ITimelineVaultAccess } from './types.js'

/** Largest day file the import reads and writes. A day is a few kilobytes; this is a guard, not a target. */
export const MAX_DAY_FILE_BYTES = 2 * 1024 * 1024

/** Deepest folder level `listFiles` follows (folder/YYYY/MM is 2 below the target). */
const MAX_LIST_DEPTH = 4

export interface TimelineVaultAccessDeps {
  vaultService: Pick<IVaultService, 'saveFile' | 'resolveFilePath'>
  /** Absolute root of the vault, or `null` if the vault is unknown. */
  getVaultRoot(vaultId: string): string | null
  logger: ILogger
}

/**
 * Builds the vault access of the timeline.
 *
 * Reads tell "does not exist" (`null`) from "could not read" (throws): a locked or unreadable file
 * must never look like a missing one, or a day would be overwritten with a fresh file.
 * Writes go through `VaultService.saveFile` (path check, symlink guard, version of the old content,
 * atomic write).
 */
export function createTimelineVaultAccess(deps: TimelineVaultAccessDeps): ITimelineVaultAccess {
  const { vaultService, getVaultRoot, logger } = deps

  return {
    async readText(vaultId, filePath) {
      const root = getVaultRoot(vaultId)
      if (root === null) throw new Error(`Vault not found: ${vaultId}`)
      const resolved = vaultService.resolveFilePath(vaultId, filePath)
      try {
        await assertRealPathInsideVault(root, resolved, { vaultId, requestedPath: filePath, logger })
        const stat = await fs.stat(resolved)
        if (!stat.isFile()) throw new Error(`Not a file: ${filePath}`)
        if (stat.size > MAX_DAY_FILE_BYTES) throw new Error(`Timeline file too large: ${filePath}`)
        return await fs.readFile(resolved, 'utf-8')
      } catch (error) {
        if (isNodeError(error) && error.code === 'ENOENT') return null
        throw error
      }
    },

    async writeText(vaultId, filePath, content) {
      await vaultService.saveFile(vaultId, filePath, content, undefined, MAX_DAY_FILE_BYTES)
    },

    async listFiles(vaultId, folder) {
      const root = getVaultRoot(vaultId)
      if (root === null) return []
      const start = vaultService.resolveFilePath(vaultId, folder)
      const out: string[] = []

      async function walk(abs: string, rel: string, depth: number): Promise<void> {
        let entries
        try {
          entries = await fs.readdir(abs, { withFileTypes: true })
        } catch (error) {
          if (isNodeError(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return
          throw error
        }
        for (const e of entries) {
          // Symlinks are never followed.
          if (e.isSymbolicLink() || e.name.startsWith('.')) continue
          const childRel = `${rel}/${e.name}`
          if (e.isDirectory()) {
            if (depth < MAX_LIST_DEPTH) await walk(path.join(abs, e.name), childRel, depth + 1)
          } else if (e.isFile()) {
            out.push(childRel)
          }
        }
      }

      await walk(start, folder, 0)
      return out.sort()
    },
  }
}
