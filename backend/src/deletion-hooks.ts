// ─── Deletion hooks ──────────────────────────────────────────────────────────
// What has to go when a vault or a user account is deleted. Built here rather than inline in
// index.ts so the wiring can be tested: a cleanup that is silently dropped leaves data behind
// (for public share links: a public URL that should be dead).

import type { VaultDeletionHook } from './api/index.js'
import type { ILogger } from './logger/index.js'
import type { OnUserDeletedFn } from './user/index.js'

/** Everything the vault deletion hook cleans up, reduced to the one call it makes on each. */
export interface VaultDeletionCleanupDeps {
  pluginStore: { deleteAllForVault(vaultId: string): Promise<unknown> }
  keychainService: { deleteAllForVault(vaultId: string): Promise<unknown> }
  /** Accounts that write into the vault are switched off; their owner keeps the rest. */
  mailImportOwnerData: { onVaultDeleted(vaultId: string): Promise<void> }
  publicShareService: { onVaultDeleted(vaultId: string): Promise<void> }
  linkIndexCache: { delete(vaultId: string): void }
  /** A user who chose the deleted vault as timeline target loses that choice. */
  timelineOwnerData: { onVaultDeleted(vaultId: string): Promise<void> }
  /** A user who chose the deleted vault as OwnTracks target loses that choice. */
  ownTracksOwnerData: { onVaultDeleted(vaultId: string): Promise<void> }
  /** A user who chose the deleted vault as WhatsApp target loses that choice. */
  whatsAppOwnerData: { onVaultDeleted(vaultId: string): Promise<void> }
  /** Every user's per-vault settings (zoom, panels, companion, ...) for the deleted vault are removed. */
  preferences: { deleteVaultSettingsEverywhere(vaultId: string): Promise<void> }
  /** Git remotes, their credentials and status of the vault are removed. */
  gitSyncVaultData: { onVaultDeleted(vaultId: string): Promise<void> }
  logger: ILogger
}

/**
 * Resource cleanup after a vault was deleted (plugin data, secrets, mail accounts that wrote into it,
 * every user's per-vault settings, public links, link index). Snippets live in the vault itself and go with it. Every step is
 * fire-and-forget and independent: one failing step is logged and does not stop the others.
 */
export function createVaultDeletionHook(deps: VaultDeletionCleanupDeps): VaultDeletionHook {
  const { logger } = deps
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
  /** Runs one step; a synchronous throw counts like a rejection, so no step can stop the others or fail the delete response. */
  const step = (vaultId: string, text: string, run: () => Promise<unknown> | void): void => {
    Promise.resolve()
      .then(run)
      .catch((error: unknown) => {
        logger.error(`${text} failed after vault deletion`, { vaultId, error: message(error) })
      })
  }
  return {
    onVaultDeleted(vaultId: string): void {
      step(vaultId, 'Plugin cleanup', () => deps.pluginStore.deleteAllForVault(vaultId))
      // The timeline belongs to a user: only the ones writing into this vault lose their target
      step(vaultId, 'Timeline cleanup', () => deps.timelineOwnerData.onVaultDeleted(vaultId))
      step(vaultId, 'OwnTracks cleanup', () => deps.ownTracksOwnerData.onVaultDeleted(vaultId))
      step(vaultId, 'WhatsApp cleanup', () => deps.whatsAppOwnerData.onVaultDeleted(vaultId))
      step(vaultId, 'Keychain cleanup', () => deps.keychainService.deleteAllForVault(vaultId))
      // Git remotes, their encrypted credentials (token / SSH key) and sync status
      step(vaultId, 'Git-sync cleanup', () => deps.gitSyncVaultData.onVaultDeleted(vaultId))
      // Mail accounts belong to their user: only the ones writing into this vault are switched off
      step(vaultId, 'Mail-import cleanup', () => deps.mailImportOwnerData.onVaultDeleted(vaultId))
      // Per-user settings of the deleted vault (zoom, panels, companion, ...)
      step(vaultId, 'Preferences cleanup', () => deps.preferences.deleteVaultSettingsEverywhere(vaultId))
      // Public links of the deleted vault must not linger in public-shares.json
      step(vaultId, 'Public share cleanup', () => deps.publicShareService.onVaultDeleted(vaultId))
      step(vaultId, 'Link index cache cleanup', () => { deps.linkIndexCache.delete(vaultId) })
    },
  }
}

/** The stores {@link createGitSyncVaultCleanup} empties, reduced to the calls it makes. */
export interface GitSyncVaultCleanupDeps {
  configStore: { removeVault(vaultId: string): Promise<void> }
  statusStore: { removeVault(vaultId: string): Promise<void> }
  secretStore: { deleteAll(vaultId: string, moduleId: string): Promise<void> }
  /** Module id the remote credentials are stored under. */
  secretModuleId: string
}

/**
 * Removes everything git-sync keeps about a deleted vault outside the vault: the credentials of
 * all its remotes (HTTPS tokens, SSH private keys), the config file and the status file. Driven by
 * the vault, not by the remote list, so a secret whose remote is already gone (a failed earlier
 * delete, a half-created remote, a corrupt config) is removed too. The credentials go first; the
 * config and status files are removed even if that failed, and the failure is thrown afterwards.
 */
export function createGitSyncVaultCleanup(deps: GitSyncVaultCleanupDeps): { onVaultDeleted(vaultId: string): Promise<void> } {
  return {
    async onVaultDeleted(vaultId) {
      const failures: string[] = []
      const steps: Array<[string, () => Promise<void>]> = [
        ['credentials', () => deps.secretStore.deleteAll(vaultId, deps.secretModuleId)],
        ['status', () => deps.statusStore.removeVault(vaultId)],
        ['config', () => deps.configStore.removeVault(vaultId)],
      ]
      for (const [name, run] of steps) {
        try {
          await run()
        } catch (error) {
          failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      if (failures.length > 0) throw new Error(failures.join('; '))
    },
  }
}

/** What {@link createUserDeletionHook} cleans up. */
export interface UserDeletionCleanupDeps {
  /** Lazy: the service is built after the user service that calls this hook. */
  getPublicShareService(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy for the same reason: the mail-import stores are built later in the composition root. */
  getMailImportOwnerData(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy as well: calendar accounts belong to the user. */
  getCalendarOwnerData(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy as well: the timeline settings and Google key belong to the user. */
  getTimelineOwnerData(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy as well: the OwnTracks settings and token belong to the user. */
  getOwnTracksOwnerData(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy as well: the WhatsApp link, keys and chats belong to the user. */
  getWhatsAppOwnerData(): { onUserDeleted(userId: string): Promise<void> }
}

/**
 * Cleanup after a user account was deleted: the public share links it created. They are already
 * dead (a link is only served while its creator exists), this removes the stored records.
 * Every step runs even when an earlier one failed (a failing mail cleanup must not leave the WhatsApp keys
 * of a deleted user on disk); the failures are then thrown together to `UserService.deleteUser`, which logs them.
 */
export function createUserDeletionHook(deps: UserDeletionCleanupDeps): OnUserDeletedFn {
  return async (userId) => {
    const steps: Array<[string, () => Promise<void>]> = [
      ['public shares', () => deps.getPublicShareService().onUserDeleted(userId)],
      ['mail import', () => deps.getMailImportOwnerData().onUserDeleted(userId)],
      ['calendar', () => deps.getCalendarOwnerData().onUserDeleted(userId)],
      ['timeline', () => deps.getTimelineOwnerData().onUserDeleted(userId)],
      ['OwnTracks', () => deps.getOwnTracksOwnerData().onUserDeleted(userId)],
      ['WhatsApp', () => deps.getWhatsAppOwnerData().onUserDeleted(userId)],
    ]
    const failures: string[] = []
    for (const [name, run] of steps) {
      try {
        await run()
      } catch (error) {
        failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (failures.length > 0) throw new Error(`Cleanup after user deletion failed in ${failures.length} step(s): ${failures.join('; ')}`)
  }
}
