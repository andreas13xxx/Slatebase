/**
 * TimelineConfigStore — per-vault timeline settings, stored as `.slatebase/timeline.json`
 * in the vault's data directory (atomic writes, serialized per vault).
 */

import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import type { VaultPathResolver } from '../vault-config/index.js'
import { DEFAULT_TIMELINE_CONFIG } from './types.js'
import type { ITimelineConfigStore, TimelineConfig } from './types.js'
import { checkTargetFolder } from './validation.js'

const CONFIG_PATH = path.join('.slatebase', 'timeline.json')

/** Keeps only valid fields; anything else falls back to the default at read time. */
function sanitize(raw: unknown): Partial<TimelineConfig> {
  const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const out: Partial<TimelineConfig> = {}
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

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {
    this.store = new KeyedJsonFileStore<Partial<TimelineConfig>>(
      (vaultId) => this.filePath(vaultId),
      {},
      sanitize,
      (error) => this.logger.error('Failed to load timeline config', { error: String(error) }),
    )
  }

  async get(vaultId: string): Promise<TimelineConfig> {
    return { ...DEFAULT_TIMELINE_CONFIG, ...(await this.store.read(vaultId)) }
  }

  async patch(vaultId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig> {
    const next = await this.store.mutate(vaultId, (current) => ({ ...current, ...patch }))
    return { ...DEFAULT_TIMELINE_CONFIG, ...next }
  }

  private filePath(vaultId: string): string {
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    return path.join(root, CONFIG_PATH)
  }
}
