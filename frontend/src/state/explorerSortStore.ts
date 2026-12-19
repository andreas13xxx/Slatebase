/**
 * explorerSortStore — the file explorer's sort order of the open vault.
 *
 * Obsidian keeps it in the layout file `.obsidian/workspace.json` (`sortOrder` of the explorer leaf),
 * so it is the same for everyone who opens the vault and changing it needs write access. Where the
 * file names no order, or one Slatebase does not know (a plugin's own), the explorer shows
 * alphabetical order and leaves the stored value alone. Writes are optimistic and roll back
 * (rejecting) when refused, like `pagePreviewConfigStore`.
 *
 * @module state/explorerSortStore
 */

import { useCallback, useSyncExternalStore } from 'react'
import {
  DEFAULT_EXPLORER_SORT_ORDER,
  isExplorerSortOrder,
  sortExplorerEntries,
  type DirectoryTree,
  type ExplorerSortOrder,
} from '@slatebase/shared-contracts'
import type { IApiClient } from '../api'
import { warnFailure } from '../utils/reportFailure'

/** Path of the layout file, as reported by `vault:change` events. */
export const EXPLORER_SORT_CONFIG_PATH = '.obsidian/workspace.json'

let activeVaultId: string | null = null
let apiClient: IApiClient | null = null
let current: ExplorerSortOrder = DEFAULT_EXPLORER_SORT_ORDER
/** Bumped on every switch and every applied response, so a slow older response cannot win. */
let generation = 0
/** Changes on every notification, so `useSyncExternalStore` also sees `resortExplorer()`. */
let version = 0

const subscribers = new Set<() => void>()

function notify(): void {
  version++
  for (const cb of subscribers) cb()
}

function apply(order: ExplorerSortOrder): void {
  current = order
  notify()
}

function fromConfig(fields: Record<string, unknown>): ExplorerSortOrder {
  return isExplorerSortOrder(fields['sortOrder']) ? fields['sortOrder'] : DEFAULT_EXPLORER_SORT_ORDER
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb)
  return () => { subscribers.delete(cb) }
}

/** The order the explorer uses right now. */
export function getExplorerSortOrder(): ExplorerSortOrder {
  return current
}

/** Subscribes a component to the explorer's sort order. */
export function useExplorerSortOrder(): ExplorerSortOrder {
  // The version makes a re-sort request render again even though the order did not change.
  useSyncExternalStore(subscribe, () => version, () => version)
  return current
}

/**
 * What a plugin can change about the order of a folder (Obsidian's `view.getSortedFolderItems`).
 * `sorted` is the built-in order of `folderPath` (the vault root is the empty path); the answer
 * holds the same entries in the order to show.
 */
export interface ExplorerSortHooks {
  sortChildren: (folderPath: string, sorted: DirectoryTree[]) => DirectoryTree[]
  /**
   * The user picked an order in the app's own UI. Returns true when a plugin replaced
   * `view.setSortOrder` and took the choice (it is expected to call the original), false when the
   * caller has to store the order itself.
   */
  chooseOrder: (order: ExplorerSortOrder) => boolean
}

let sortHooks: ExplorerSortHooks | null = null

/** Installs (or, with null, removes) the plugin sort hooks and sorts the explorer again. */
export function setExplorerSortHooks(hooks: ExplorerSortHooks | null): void {
  sortHooks = hooks
  notify()
}

/**
 * Orders the entries of one folder: the built-in order, then whatever a plugin made of it. Plugins
 * only know the open vault, so the other vaults of a multi-vault sidebar keep the built-in order.
 * A hook that throws is reported and the built-in order stays.
 */
export function sortExplorerChildren(
  vaultId: string,
  folderPath: string,
  children: readonly DirectoryTree[],
  order: ExplorerSortOrder = current,
): DirectoryTree[] {
  const sorted = sortExplorerEntries(children, order)
  if (sortHooks === null || vaultId !== activeVaultId) return sorted
  try {
    return sortHooks.sortChildren(folderPath, sorted)
  } catch (err) {
    warnFailure('explorer-sort-plugin', err, 'the built-in order is shown')
    return sorted
  }
}

/**
 * Hands an order the user picked to a plugin that wrapped `view.setSortOrder`. True: the plugin
 * took it. False: store it with `setExplorerSortOrder` (also when the hook threw, after reporting).
 */
export function offerExplorerSortChoiceToPlugins(order: ExplorerSortOrder): boolean {
  if (sortHooks === null) return false
  try {
    return sortHooks.chooseOrder(order)
  } catch (err) {
    warnFailure('explorer-sort-plugin', err, 'the order is stored without the plugin')
    return false
  }
}

/**
 * A sort function for the explorer that changes identity whenever the order, a plugin hook or a
 * re-sort request changes, so a `useMemo` that lists it re-sorts exactly then.
 */
export function useExplorerSorter(): (vaultId: string, folderPath: string, children: readonly DirectoryTree[]) => DirectoryTree[] {
  // `version` moves on every notification, including a changed order, and the returned function
  // reads the order when it runs.
  const stamp = useSyncExternalStore(subscribe, () => version, () => version)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((vaultId, folderPath, children) => sortExplorerChildren(vaultId, folderPath, children), [stamp])
}

/** Re-renders everything that shows the explorer, so it sorts again (`view.sort()` of a plugin). */
export function resortExplorer(): void {
  notify()
}

/**
 * Sets the order and stores it in the vault. Rejects with the server's error (typically: no write
 * access) after putting the old order back.
 */
export async function setExplorerSortOrder(order: ExplorerSortOrder): Promise<void> {
  const vaultId = activeVaultId
  if (vaultId === null || apiClient === null) throw new Error('Kein Vault aktiv')

  const before = current
  const mine = ++generation
  apply(order)

  try {
    const saved = await apiClient.patchExplorerSortConfig(vaultId, { sortOrder: order })
    if (activeVaultId === vaultId && mine === generation) apply(fromConfig(saved))
  } catch (error) {
    // Only undo what is still this change's value; a later change is neither undone nor resurrected.
    if (activeVaultId === vaultId && current === order) apply(before)
    throw error
  }
}

/** Connects the store to the API client. Called on login / app mount. */
export function initialize(client: IApiClient): void {
  apiClient = client
}

/** Re-reads the layout of the active vault. A failed read keeps what is shown (unknown, not "gone"). */
export async function refreshExplorerSort(vaultId: string): Promise<void> {
  if (apiClient === null || vaultId !== activeVaultId) return
  const mine = ++generation
  try {
    const fields = await apiClient.getExplorerSortConfig(vaultId)
    if (activeVaultId === vaultId && mine === generation) apply(fromConfig(fields))
  } catch (err) {
    warnFailure('explorer-sort', err, 'the current order stays')
    // Keep the current order; the next change event or vault switch retries.
  }
}

/** Switches to another vault: the default at once, then the vault's stored order. */
export async function setActiveVault(vaultId: string | null): Promise<void> {
  if (vaultId === activeVaultId) return
  activeVaultId = vaultId
  generation++
  apply(DEFAULT_EXPLORER_SORT_ORDER)
  if (vaultId !== null) await refreshExplorerSort(vaultId)
}

/** Disconnects on logout. */
export function disconnect(): void {
  apiClient = null
  activeVaultId = null
  generation++
  apply(DEFAULT_EXPLORER_SORT_ORDER)
}

/**
 * Resets all module state. Test helper.
 * @internal
 */
export function _reset(): void {
  disconnect()
  sortHooks = null
}
