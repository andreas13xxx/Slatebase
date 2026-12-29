// Moves mail-import data from the old per-vault layout to the per-user layout.
//
// Before: configs, status, import memory, secrets and OAuth apps were keyed by the vault id
// (owner only). Now they are keyed by the owner's user id and each account names its target
// vault (`config.vaultId`, which the old layout already stored). Runs at startup; a vault
// is only cleaned up after everything of it was copied, so a failure leaves the old data in
// place and the next start tries again.

import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import type { IMailImportConfigStore } from './config-store.js'
import type { IMailImportStatusStore } from './status-store.js'
import type { IImportedMessageStore } from './imported-message-store.js'
import type { IMailOAuthProviderStore } from './oauth/provider-settings-store.js'
import { MAIL_OAUTH_PROVIDERS } from './oauth/providers.js'
import { MAIL_IMPORT_SECRET_MODULE_ID } from './import-engine.js'

export interface MailImportMigrationDeps {
  dataDir: string
  vaultRegistry: Pick<IVaultRegistry, 'findById'>
  configStore: IMailImportConfigStore
  statusStore: IMailImportStatusStore
  importedStore: IImportedMessageStore
  oauthProviders: IMailOAuthProviderStore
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
 * Migrates every vault-keyed mail-import file to its vault owner. Returns the number of vaults
 * that were moved. Vaults without a known owner are left alone and reported.
 */
export async function migrateMailImportToOwners(deps: MailImportMigrationDeps): Promise<number> {
  const { dataDir, vaultRegistry, configStore, statusStore, importedStore, oauthProviders, secretStore, logger } = deps
  const root = join(dataDir, 'mail-import')
  const keys = new Set([
    ...(await listJsonKeys(join(root, 'config'))),
    ...(await listJsonKeys(join(root, 'oauth-apps'))),
  ])

  let moved = 0
  for (const key of keys) {
    // User ids are UUIDs, vault ids are 12 hex characters: only a registered vault id is old data.
    const vault = vaultRegistry.findById(key)
    if (!vault) continue
    const ownerId = vault.ownerId
    if (!ownerId) {
      logger.warn('Mail-import data of a vault without owner was not migrated', { vaultId: key })
      continue
    }
    try {
      const configs = await configStore.listByOwner(key)
      await configStore.importConfigs(ownerId, configs.map((c) => ({ ...c, vaultId: key })))
      for (const config of configs) {
        const secret = await secretStore.getSecret(key, MAIL_IMPORT_SECRET_MODULE_ID, config.id)
        if (secret !== null) await secretStore.setSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, config.id, secret)
        const status = await statusStore.getStatus(key, config.id)
        if (status) await statusStore.setStatus(ownerId, status)
        const imported = await importedStore.getAll(key, config.id)
        if (imported.size > 0) await importedStore.addMany(ownerId, config.id, [...imported])
      }
      for (const provider of MAIL_OAUTH_PROVIDERS) {
        const credentials = await oauthProviders.getCredentials(key, provider)
        if (!credentials) continue
        const existing = await oauthProviders.getCredentials(ownerId, provider)
        if (!existing) {
          await oauthProviders.set(ownerId, provider, credentials.clientId, credentials.clientSecret)
        } else if (existing.clientId !== credentials.clientId) {
          // Accounts signed in through the dropped app cannot refresh any more: say so, never hide it.
          logger.warn('Two vaults of one user used different mail OAuth apps; kept the first, accounts of the other need to sign in again', { ownerId, vaultId: key, provider })
        }
      }

      // Everything is copied: drop the old keys.
      for (const config of configs) await importedStore.clear(key, config.id)
      await secretStore.deleteAll(key, MAIL_IMPORT_SECRET_MODULE_ID)
      await oauthProviders.deleteAllForOwner(key)
      for (const sub of ['config', 'status', 'oauth-apps']) await rm(join(root, sub, `${key}.json`), { force: true })
      moved++
      logger.info('Mail-import data moved to its owner', { vaultId: key, ownerId, accounts: configs.length })
    } catch (error) {
      logger.error('Mail-import migration failed for a vault, old data kept', { vaultId: key, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return moved
}
