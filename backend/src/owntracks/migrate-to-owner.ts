// Moves the OwnTracks settings and token from the old per-vault layout to the per-user layout.
//
// Before: `<vault>/.slatebase/owntracks.json` held the settings and the token hash sat in
// `module-secrets/<vaultId>/owntracks/`. Now both belong to the vault's owner, and the settings name the
// vault the places go to. The raw points and the known places stay in their vault. The old feed address
// (`/owntracks/<vaultId>`) keeps working: it resolves to the vault's owner, whose token it checks.
// Runs at startup; old data is only removed after it was copied, so a failure leaves it in place.

import { readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { sanitizeOwnTracksConfig } from './config-store.js'
import { createOwnTracksSecrets, OWNTRACKS_SECRET_MODULE_ID } from './secrets.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IOwnTracksConfigStore } from './types.js'

export interface OwnTracksMigrationDeps {
  vaultRegistry: Pick<IVaultRegistry, 'load'>
  config: IOwnTracksConfigStore
  secretStore: IListableModuleSecretStore
  logger: ILogger
}

/**
 * Migrates the settings and the token of every vault that has them to the vault's owner and makes that
 * vault the user's target. A user who had OwnTracks in several vaults keeps the first vault's (by id);
 * the others are named in a warning, and their token no longer works. Returns the number of vaults moved.
 */
export async function migrateOwnTracksToOwners(deps: OwnTracksMigrationDeps): Promise<number> {
  const { vaultRegistry, config, secretStore, logger } = deps
  const secrets = createOwnTracksSecrets(secretStore)
  const entries = [...(await vaultRegistry.load())].sort((a, b) => (a.id < b.id ? -1 : 1))

  let moved = 0
  for (const entry of entries) {
    const file = join(entry.storagePath, '.slatebase', 'owntracks.json')
    let text: string | null = null
    try {
      text = await readFile(file, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.error('OwnTracks settings of a vault could not be read for the migration', { vaultId: entry.id, error: String(error) })
        continue
      }
    }
    const oldHash = await secretStore.getSecret(entry.id, OWNTRACKS_SECRET_MODULE_ID, 'token-hash')
    if (text === null && oldHash === null) continue

    const ownerId = entry.ownerId
    if (!ownerId) {
      logger.warn('OwnTracks data of a vault without owner was not migrated', { vaultId: entry.id })
      continue
    }
    try {
      let raw: unknown = {}
      if (text !== null) {
        try {
          raw = JSON.parse(text)
        } catch (error) {
          logger.warn('OwnTracks settings of a vault are not valid JSON and were not migrated', { vaultId: entry.id, error: String(error) })
          continue
        }
      }
      const cfg = { ...DEFAULT_OWNTRACKS_CONFIG, ...sanitizeOwnTracksConfig(raw), vaultId: entry.id }
      const stored = await config.importIfAbsent(ownerId, cfg)
      let setAside = false
      if (!stored && text !== null) {
        // Not copied, so not deleted: the file is kept aside (not read by anything) and can be recovered by hand.
        await rename(file, `${file}.not-migrated`)
        setAside = true
        logger.warn('A user had OwnTracks settings in several vaults; kept the first, set these aside', { ownerId, vaultId: entry.id, folder: cfg.folder, keptAs: `${file}.not-migrated` })
      }
      if (oldHash !== null) {
        if ((await secrets.getTokenHash(ownerId)) === null) {
          await secrets.setTokenHash(ownerId, oldHash)
        } else {
          // The hash cannot be used any more, but it is kept under a name nothing reads.
          await secretStore.setSecret(entry.id, `${OWNTRACKS_SECRET_MODULE_ID}-not-migrated`, 'token-hash', oldHash)
          logger.warn('A user had an OwnTracks token in several vaults; kept the first, the token of this vault no longer works', { ownerId, vaultId: entry.id })
        }
      }

      // What was copied or set aside is gone from its old place.
      await secretStore.deleteAll(entry.id, OWNTRACKS_SECRET_MODULE_ID)
      if (!setAside) await rm(file, { force: true })
      moved++
      logger.info('OwnTracks settings moved to their owner', { vaultId: entry.id, ownerId })
    } catch (error) {
      logger.error('OwnTracks migration failed for a vault, old data kept', { vaultId: entry.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return moved
}
