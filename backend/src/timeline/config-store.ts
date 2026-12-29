/**
 * TimelineConfigStore — timeline settings of one user, stored as `data/timeline/config/<userId>.json`
 * (atomic writes, serialized per user). The vault the day files go to is part of the settings.
 */

import { readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { ITimelineConfigStore, TimelineConfig } from './types.js'
import { checkTargetFolder } from './validation.js'

/** Keeps only valid fields; anything else falls back to the default at read time. */
export function sanitizeTimelineConfig(raw: unknown): Partial<TimelineConfig> {
  const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const out: Partial<TimelineConfig> = {}
  if (typeof parsed['vaultId'] === 'string' && /^[0-9a-f]{12}$/.test(parsed['vaultId'])) out.vaultId = parsed['vaultId']
  if (typeof parsed['targetFolder'] === 'string') {
    const checked = checkTargetFolder(parsed['targetFolder'])
    if (checked.ok) out.targetFolder = checked.folder
  }
  if (parsed['geocoder'] === 'none' || parsed['geocoder'] === 'osm' || parsed['geocoder'] === 'google') {
    out.geocoder = parsed['geocoder']
  }
  if (typeof parsed['routes'] === 'boolean') out.routes = parsed['routes']
  return out
}

export class TimelineConfigStore implements ITimelineConfigStore {
  private readonly store: KeyedJsonFileStore<Partial<TimelineConfig>>
  private readonly baseDir: string

  constructor(dataDir: string, private readonly logger: ILogger) {
    this.baseDir = join(dataDir, 'timeline', 'config')
    this.store = new KeyedJsonFileStore<Partial<TimelineConfig>>(
      (ownerId) => join(this.baseDir, `${ownerId}.json`),
      {},
      sanitizeTimelineConfig,
      (error) => this.logger.error('Failed to load timeline config', { error: String(error) }),
    )
  }

  async get(ownerId: string): Promise<TimelineConfig> {
    return { ...DEFAULT_TIMELINE_CONFIG, ...(await this.store.read(ownerId)) }
  }

  async patch(ownerId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig> {
    const next = await this.store.mutate(ownerId, (current) => ({ ...current, ...patch }))
    return { ...DEFAULT_TIMELINE_CONFIG, ...next }
  }

  async listOwnerIds(): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(this.baseDir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
  }

  async clearVault(vaultId: string): Promise<number> {
    let cleared = 0
    for (const ownerId of await this.listOwnerIds()) {
      await this.store.mutate(ownerId, (current) => {
        if (current.vaultId !== vaultId) return current
        cleared++
        const rest = { ...current }
        delete rest.vaultId
        return rest
      })
    }
    return cleared
  }

  async removeOwner(ownerId: string): Promise<void> {
    await rm(join(this.baseDir, `${ownerId}.json`), { force: true })
  }

  async importIfAbsent(ownerId: string, config: TimelineConfig): Promise<boolean> {
    let stored = false
    await this.store.mutate(ownerId, (current) => {
      if (Object.keys(current).length > 0) return current
      stored = true
      return { ...config }
    })
    return stored
  }
}
