/**
 * commandPaletteConfigStore — the open vault's `.obsidian/command-palette.json`, the settings of
 * Obsidian's core "Command palette" plugin. Only `pinned` is used: the IDs of the commands shown at
 * the top of the palette, in their order (Obsidian 1.16 pins and unpins them from the palette).
 *
 * The file lives in the vault, so the list is the same for everyone who opens it. Writes are
 * optimistic and roll back (rejecting) when refused, like `pagePreviewConfigStore`.
 *
 * @module state/commandPaletteConfigStore
 */

import { useSyncExternalStore } from 'react'
import type { IApiClient } from '../api'
import { warnFailure } from '../utils/reportFailure'

/** Path of the file, as reported by `vault:change` events. */
export const COMMAND_PALETTE_CONFIG_PATH = '.obsidian/command-palette.json'

const EMPTY: readonly string[] = Object.freeze([])

let activeVaultId: string | null = null
let apiClient: IApiClient | null = null
let pinned: readonly string[] = EMPTY
/** Bumped on every switch and every applied response, so a slow older response cannot win. */
let generation = 0

const subscribers = new Set<() => void>()

/** Reads `pinned` out of the file; anything that is not a list of strings counts as no pins. */
function pinnedFrom(fields: Record<string, unknown>): readonly string[] {
  const value = fields['pinned']
  if (!Array.isArray(value)) return EMPTY
  return Object.freeze(value.filter((id): id is string => typeof id === 'string'))
}

function apply(next: readonly string[]): void {
  pinned = next
  for (const cb of subscribers) cb()
}

function subscribe(cb: () => void): () => void {
  subscribers.add(cb)
  return () => { subscribers.delete(cb) }
}

/** The pinned command IDs of the open vault, in their order. */
export function getPinnedCommands(): readonly string[] {
  return pinned
}

/** Subscribes a component to the pinned list. */
export function usePinnedCommands(): readonly string[] {
  return useSyncExternalStore(subscribe, () => pinned, () => pinned)
}

/**
 * Replaces the pinned list. Rejects with the server's error (typically: no write access) after
 * putting the old list back.
 */
export async function setPinnedCommands(ids: readonly string[]): Promise<void> {
  const vaultId = activeVaultId
  if (vaultId === null || apiClient === null) throw new Error('Kein Vault aktiv')
  const before = pinned
  const optimistic = Object.freeze([...ids])
  const mine = ++generation
  apply(optimistic)
  try {
    const saved = await apiClient.patchCommandPaletteConfig(vaultId, { pinned: [...ids] })
    if (activeVaultId === vaultId && mine === generation) apply(pinnedFrom(saved))
  } catch (error) {
    // Only undo what is still this change's list; a later change is neither undone nor resurrected.
    if (activeVaultId === vaultId && pinned === optimistic) apply(before)
    throw error
  }
}

/** Pins a command at the end of the list, or unpins it. */
export function togglePinnedCommand(id: string): Promise<void> {
  return setPinnedCommands(pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id])
}

/** Connects the store to the API client. Called on login / app mount. */
export function initialize(client: IApiClient): void {
  apiClient = client
}

/** Re-reads the file of the active vault. A failed read keeps what is shown (unknown, not "gone"). */
export async function refreshCommandPaletteConfig(vaultId: string): Promise<void> {
  if (apiClient === null || vaultId !== activeVaultId) return
  const mine = ++generation
  try {
    const fields = await apiClient.getCommandPaletteConfig(vaultId)
    if (activeVaultId === vaultId && mine === generation) apply(pinnedFrom(fields))
  } catch (err) {
    warnFailure('command-palette', err, 'the pinned commands stay as shown')
  }
}

/** Switches to another vault: no pins at once, then the vault's file. */
export async function setActiveVault(vaultId: string | null): Promise<void> {
  if (vaultId === activeVaultId) return
  activeVaultId = vaultId
  generation++
  apply(EMPTY)
  if (vaultId !== null) await refreshCommandPaletteConfig(vaultId)
}

/** Disconnects on logout. */
export function disconnect(): void {
  apiClient = null
  activeVaultId = null
  generation++
  apply(EMPTY)
}
