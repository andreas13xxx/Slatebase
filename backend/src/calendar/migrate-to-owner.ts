// Moves calendar data from the old per-vault layout to the per-user layout.
//
// Before: accounts, refresh tokens and OAuth apps were keyed by the vault id (owner only). Now they
// are keyed by the owner's user id; a calendar account has no target vault. Runs at startup; a
// vault is only cleaned up after everything of it was copied, so a failure leaves the old data in
// place and the next start tries again.

import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { ICalendarAccountStore } from './account-store.js'
import type { ICalendarOAuthProviderStore } from './oauth/provider-settings-store.js'
import { CALENDAR_OAUTH_PROVIDER_DEFS, CALENDAR_SECRET_MODULE_ID } from './oauth/providers.js'
import type { CalendarProviderId } from './types.js'

export interface CalendarMigrationDeps {
  dataDir: string
  vaultRegistry: Pick<IVaultRegistry, 'findById'>
  accounts: ICalendarAccountStore
  oauthProviders: ICalendarOAuthProviderStore
  secretStore: IListableModuleSecretStore
  logger: ILogger
}

async function listJsonKeys(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
}

/**
 * Migrates every vault-keyed calendar file to its vault owner. Returns the number of vaults moved.
 * Vaults without a known owner are left alone and reported. The same Google address connected in
 * two vaults of one owner ends up as one account.
 */
export async function migrateCalendarToOwners(deps: CalendarMigrationDeps): Promise<number> {
  const { dataDir, vaultRegistry, accounts, oauthProviders, secretStore, logger } = deps
  const root = join(dataDir, 'calendar')
  const keys = new Set([
    ...(await listJsonKeys(join(root, 'accounts'))),
    ...(await listJsonKeys(join(root, 'oauth-apps'))),
  ])

  let moved = 0
  for (const key of keys) {
    // User ids are UUIDs, vault ids are 12 hex characters: only a registered vault id is old data.
    const vault = vaultRegistry.findById(key)
    if (!vault) continue
    const ownerId = vault.ownerId
    if (!ownerId) {
      logger.warn('Calendar data of a vault without owner was not migrated', { vaultId: key })
      continue
    }
    try {
      const old = await accounts.listByOwner(key)
      const present = await accounts.listByOwner(ownerId)
      const fresh = old.filter((a) => !present.some((p) => p.provider === a.provider && p.name === a.name))
      const skipped = old.length - fresh.length
      const added = await accounts.importAccounts(ownerId, fresh)
      // Every old account that now exists for the owner under the same id gets its token, not only the ones
      // added in this run: a run that failed after the accounts but before the tokens must be finished by the next.
      const ownerIds = new Set((await accounts.listByOwner(ownerId)).map((a) => a.id))
      for (const account of old) {
        if (!ownerIds.has(account.id)) continue
        const secret = await secretStore.getSecret(key, CALENDAR_SECRET_MODULE_ID, account.id)
        if (secret !== null && (await secretStore.getSecret(ownerId, CALENDAR_SECRET_MODULE_ID, account.id)) === null) {
          await secretStore.setSecret(ownerId, CALENDAR_SECRET_MODULE_ID, account.id, secret)
        }
      }
      if (skipped > 0) {
        logger.warn('Calendar accounts that were connected twice for one owner were merged', { ownerId, vaultId: key, merged: skipped })
      }
      for (const provider of Object.keys(CALENDAR_OAUTH_PROVIDER_DEFS) as CalendarProviderId[]) {
        const credentials = await oauthProviders.getCredentials(key, provider)
        if (!credentials) continue
        const existing = await oauthProviders.getCredentials(ownerId, provider)
        if (!existing) {
          await oauthProviders.set(ownerId, provider, credentials.clientId, credentials.clientSecret)
        } else if (existing.clientId !== credentials.clientId) {
          // Accounts signed in through the dropped app cannot refresh any more: say so, never hide it.
          logger.warn('Two vaults of one user used different calendar OAuth apps; kept the first, accounts of the other need to sign in again', { ownerId, vaultId: key, provider })
        }
      }

      // Everything is copied: drop the old keys.
      await accounts.deleteAllForOwner(key)
      await secretStore.deleteAll(key, CALENDAR_SECRET_MODULE_ID)
      await oauthProviders.deleteAllForOwner(key)
      for (const sub of ['accounts', 'oauth-apps']) await rm(join(root, sub, `${key}.json`), { force: true })
      moved++
      logger.info('Calendar data moved to its owner', { vaultId: key, ownerId, accounts: added.length })
    } catch (error) {
      logger.error('Calendar migration failed for a vault, old data kept', { vaultId: key, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return moved
}
