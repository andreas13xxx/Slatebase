/**
 * Fills the plugin `metadataCache` with every note of the vault at startup.
 *
 * Obsidian builds its metadata cache before plugins load, and plugins rely on
 * that: Tasks reads a note only when `getFileCache(file).listItems` already
 * shows a task, so with an empty cache every Tasks query stayed empty. The
 * notes come in one request (`GET /vaults/:vaultId/markdown-contents`).
 */

import type { IApiClient } from '../../api'
import { warnOnce } from './log'

/** The part of `MetadataCacheShim` the priming step uses. */
export interface PrimeableMetadataCache {
  seedFromContents(files: ReadonlyArray<{ path: string; content: string }>): Promise<void>
}

/** How long plugin activation waits for the notes before starting without them. */
export const METADATA_PRIME_WAIT_MS = 10_000

/**
 * Loads all notes of `vaultId` and seeds `cache` with them.
 *
 * Resolves `true` once the cache holds the notes, `false` when loading failed or
 * the vault was switched meanwhile (`isCurrent()` turned false). Never rejects:
 * a failure only means plugins see the notes they read themselves, as before,
 * and is logged as a real gap.
 */
export async function primeMetadataCache(
  apiClient: Pick<IApiClient, 'fetchMarkdownContents'>,
  vaultId: string,
  cache: PrimeableMetadataCache,
  isCurrent: () => boolean,
): Promise<boolean> {
  try {
    const result = await apiClient.fetchMarkdownContents(vaultId)
    if (!isCurrent()) return false
    if (result.truncated) {
      warnOnce(
        `metadata-prime-truncated::${vaultId}`,
        `[metadataCache] The vault is larger than the startup limit; plugins see ${String(result.files.length)} notes in advance, the rest only once read.`,
      )
    }
    await cache.seedFromContents(result.files)
    return isCurrent()
  } catch (err) {
    warnOnce(
      `metadata-prime-failed::${vaultId}`,
      '[metadataCache] Could not load the vault\'s notes at startup; plugins such as Tasks only see notes that were opened.',
      err,
    )
    return false
  }
}

/** Waits for `promise`, but at most `ms` milliseconds. Resolves `true` if it settled in time. */
export async function waitAtMost(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), ms) })
  try {
    return await Promise.race([promise.then(() => true, () => true), timeout])
  } finally {
    // Promise.race does not stop the loser; clear the timer explicitly.
    clearTimeout(timer)
  }
}
