// ─── OwnTracks — vault access adapter and daily-note path ───────────────────

import fs from 'node:fs/promises'
import { renderTemplatePlaceholders } from '@slatebase/shared-contracts'
import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { INoteConfigService } from '../obsidian-config/index.js'
import { isNodeError } from '../shared/fs-utils.js'
import { assertRealPathInsideVault } from '../vault/index.js'
import type { IOwnTracksVaultAccess } from './types.js'

/** Largest day file or daily note read and written. A guard, not a target. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

export interface OwnTracksVaultAccessDeps {
  vaultService: Pick<IVaultService, 'saveFile' | 'resolveFilePath'>
  /** Absolute root of the vault, or `null` if the vault is unknown. */
  getVaultRoot(vaultId: string): string | null
  logger: ILogger
}

/**
 * Reads tell "does not exist" (`null`) from "could not read" (throws): an unreadable file must never
 * look like a missing one. Writes go through `VaultService.saveFile` (path check, symlink guard,
 * version of the old content, atomic write).
 */
export function createOwnTracksVaultAccess(deps: OwnTracksVaultAccessDeps): IOwnTracksVaultAccess {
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
        if (stat.size > MAX_FILE_BYTES) throw new Error(`File too large: ${filePath}`)
        return await fs.readFile(resolved, 'utf-8')
      } catch (error) {
        if (isNodeError(error) && error.code === 'ENOENT') return null
        throw error
      }
    },
    async writeText(vaultId, filePath, content) {
      await vaultService.saveFile(vaultId, filePath, content, undefined, MAX_FILE_BYTES)
    },
  }
}

/**
 * Builds the lookup of a day's daily-note path from Obsidian's `daily-notes.json`.
 * Returns `null` when the format yields nothing usable or the path leaves the vault.
 */
export function createDailyNotePathResolver(deps: {
  noteConfig: INoteConfigService
  getVaultRoot(vaultId: string): string | null
  defaultFormat: string
}): (vaultId: string, date: string) => Promise<string | null> {
  return async (vaultId, date) => {
    const root = deps.getVaultRoot(vaultId)
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
    if (root === null || match === null) return null
    const config = await deps.noteConfig.get(root)
    const format = config.dailyFormat ?? deps.defaultFormat
    // Local noon: no zone shift can move the calendar day.
    const noon = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)
    const name = renderTemplatePlaceholders(`{{date:${format}}}`, '', noon)
    const folder = (config.dailyFolder ?? '').replace(/^\/+|\/+$/g, '')
    const full = `${folder === '' ? '' : `${folder}/`}${name}.md`
    if (full.split('/').some((part) => part === '' || part === '.' || part === '..')) return null
    return full
  }
}

/**
 * The notes among written paths. The activity log lists notes; the pin images and route files the
 * module writes next to them are no edits a reader wants to see (the first write of a vault alone
 * creates 50 pin images).
 */
export function markdownPathsOf(paths: readonly string[]): string[] {
  return paths.filter((p) => p.toLowerCase().endsWith('.md'))
}
