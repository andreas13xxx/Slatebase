// Moves the timeline settings from the old per-vault layout to the per-user layout.
//
// Before: `<vault>/.slatebase/timeline.json` held the settings and the Google Places key sat in
// `module-secrets/<vaultId>/timeline/`. Now both belong to the vault's owner, and the settings name the
// vault the day files go to. Runs at startup; a vault's old data is only removed after it was copied,
// so a failure leaves it in place and the next start tries again.

import { readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { sanitizeTimelineConfig } from './config-store.js'
import { createTimelineSecrets, TIMELINE_SECRET_MODULE_ID } from './secrets.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { ITimelineConfigStore } from './types.js'

export interface TimelineMigrationDeps {
  vaultRegistry: Pick<IVaultRegistry, 'load'>
  config: ITimelineConfigStore
  secretStore: IListableModuleSecretStore
  logger: ILogger
}

/**
 * Migrates the settings and the Google key of every vault that has them to the vault's owner and makes
 * that vault the user's target. A user whose vaults had different settings keeps the first vault's (by
 * id); the others are named in a warning. Returns the number of vaults moved.
 */
export async function migrateTimelineToOwners(deps: TimelineMigrationDeps): Promise<number> {
  const { vaultRegistry, config, secretStore, logger } = deps
  const secrets = createTimelineSecrets(secretStore)
  const entries = [...(await vaultRegistry.load())].sort((a, b) => (a.id < b.id ? -1 : 1))

  let moved = 0
  for (const entry of entries) {
    const file = join(entry.storagePath, '.slatebase', 'timeline.json')
    let text: string | null = null
    try {
      text = await readFile(file, 'utf-8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.error('Timeline settings of a vault could not be read for the migration', { vaultId: entry.id, error: String(error) })
        continue
      }
    }
    const oldKey = await secretStore.getSecret(entry.id, TIMELINE_SECRET_MODULE_ID, 'google-places-key')
    if (text === null && oldKey === null) continue

    const ownerId = entry.ownerId
    if (!ownerId) {
      logger.warn('Timeline data of a vault without owner was not migrated', { vaultId: entry.id })
      continue
    }
    try {
      let raw: unknown = {}
      if (text !== null) {
        try {
          raw = JSON.parse(text)
        } catch (error) {
          logger.warn('Timeline settings of a vault are not valid JSON and were not migrated', { vaultId: entry.id, error: String(error) })
          continue
        }
      }
      const cfg = { ...DEFAULT_TIMELINE_CONFIG, ...sanitizeTimelineConfig(raw), vaultId: entry.id }
      const stored = await config.importIfAbsent(ownerId, cfg)
      let setAside = false
      if (!stored && text !== null) {
        // Not copied, so not deleted: the file is kept aside (not read by anything) and can be recovered by hand.
        await rename(file, `${file}.not-migrated`)
        setAside = true
        logger.warn('A user had timeline settings in several vaults; kept the first, set these aside', {
          ownerId, vaultId: entry.id, targetFolder: cfg.targetFolder, geocoder: cfg.geocoder, routes: cfg.routes, keptAs: `${file}.not-migrated`,
        })
      }
      if (oldKey !== null) {
        if ((await secrets.getGoogleKey(ownerId)) === null) {
          await secrets.setGoogleKey(ownerId, oldKey)
        } else {
          await secretStore.setSecret(entry.id, `${TIMELINE_SECRET_MODULE_ID}-not-migrated`, 'google-places-key', oldKey)
          logger.warn('A user had a Google Places key in several vaults; kept the first, the other is set aside', { ownerId, vaultId: entry.id })
        }
      }

      // What was copied or set aside is gone from its old place.
      await secretStore.deleteAll(entry.id, TIMELINE_SECRET_MODULE_ID)
      if (!setAside) await rm(file, { force: true })
      moved++
      logger.info('Timeline settings moved to their owner', { vaultId: entry.id, ownerId })
    } catch (error) {
      logger.error('Timeline migration failed for a vault, old data kept', { vaultId: entry.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return moved
}
