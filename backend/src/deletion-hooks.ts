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
  moduleSecretStore: { deleteAll(vaultId: string, moduleId: string): Promise<unknown> }
  keychainService: { deleteAllForVault(vaultId: string): Promise<unknown> }
  calendarAccountStore: { deleteAllForVault(vaultId: string): Promise<unknown> }
  calendarOAuthProviders: { deleteAllForVault(vaultId: string): Promise<unknown> }
  /** Accounts that write into the vault are switched off; their owner keeps the rest. */
  mailImportOwnerData: { onVaultDeleted(vaultId: string): Promise<void> }
  publicShareService: { onVaultDeleted(vaultId: string): Promise<void> }
  linkIndexCache: { delete(vaultId: string): void }
  timelineSecretModuleId: string
  calendarSecretModuleId: string
  logger: ILogger
}

/**
 * Resource cleanup after a vault was deleted (plugin data, secrets, calendar, OAuth apps, public
 * links, link index). Snippets live in the vault itself and go with it. Every step is
 * fire-and-forget and independent: one failing step is logged and does not stop the others.
 */
export function createVaultDeletionHook(deps: VaultDeletionCleanupDeps): VaultDeletionHook {
  const { logger } = deps
  const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
  return {
    onVaultDeleted(vaultId: string): void {
      deps.pluginStore.deleteAllForVault(vaultId).catch((error: unknown) => {
        logger.error('Plugin cleanup failed after vault deletion', { vaultId, error: message(error) })
      })

      // The timeline's Google key lives outside the keychain; drop it too
      deps.moduleSecretStore.deleteAll(vaultId, deps.timelineSecretModuleId).catch((error: unknown) => {
        logger.error('Timeline secret cleanup failed after vault deletion', { vaultId, error: String(error) })
      })

      deps.keychainService.deleteAllForVault(vaultId).catch((error: unknown) => {
        logger.error('Keychain cleanup failed after vault deletion', { vaultId, error: message(error) })
      })

      // Calendar accounts and their stored sign-ins go with the vault
      deps.calendarAccountStore.deleteAllForVault(vaultId)
        .then(() => deps.moduleSecretStore.deleteAll(vaultId, deps.calendarSecretModuleId))
        .catch((error: unknown) => {
          logger.error('Calendar cleanup failed after vault deletion', { vaultId, error: message(error) })
        })

      // The vault's own calendar OAuth apps (client ids and encrypted client secrets) go with it
      deps.calendarOAuthProviders.deleteAllForVault(vaultId).catch((error: unknown) => {
        logger.error('OAuth app cleanup failed after vault deletion', { vaultId, error: String(error) })
      })

      // Mail accounts belong to their user: only the ones writing into this vault are switched off
      deps.mailImportOwnerData.onVaultDeleted(vaultId).catch((error: unknown) => {
        logger.error('Mail-import cleanup failed after vault deletion', { vaultId, error: message(error) })
      })

      // Public links of the deleted vault must not linger in public-shares.json
      deps.publicShareService.onVaultDeleted(vaultId).catch((error: unknown) => {
        logger.error('Public share cleanup failed after vault deletion', { vaultId, error: message(error) })
      })

      deps.linkIndexCache.delete(vaultId)
    },
  }
}

/** What {@link createUserDeletionHook} cleans up. */
export interface UserDeletionCleanupDeps {
  /** Lazy: the service is built after the user service that calls this hook. */
  getPublicShareService(): { onUserDeleted(userId: string): Promise<void> }
  /** Lazy for the same reason: the mail-import stores are built later in the composition root. */
  getMailImportOwnerData(): { onUserDeleted(userId: string): Promise<void> }
}

/**
 * Cleanup after a user account was deleted: the public share links it created. They are already
 * dead (a link is only served while its creator exists), this removes the stored records.
 * Errors propagate to `UserService.deleteUser`, which logs them.
 */
export function createUserDeletionHook(deps: UserDeletionCleanupDeps): OnUserDeletedFn {
  return async (userId) => {
    await deps.getPublicShareService().onUserDeleted(userId)
    await deps.getMailImportOwnerData().onUserDeleted(userId)
  }
}
