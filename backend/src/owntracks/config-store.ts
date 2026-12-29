/**
 * OwnTracksConfigStore — settings of one user, stored as `data/owntracks/config/<ownerId>.json`
 * (atomic writes, serialized per user). The settings name the user's own target vault.
 *
 * The engine asks by vault. A vault answers with its owner's settings only while it is that owner's
 * target; otherwise the defaults come back, and {@link OwnTracksService} refuses to write.
 */

import path from 'node:path'
import { readdir, rm } from 'node:fs/promises'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import { isKnownZone } from './render.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IOwnTracksConfigStore, OwnTracksConfig } from './types.js'
import { ACCURACY_RANGE, MIN_STAY_RANGE, checkFolder } from './validation.js'

function inRange(value: unknown, range: { min: number; max: number }): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max
}

/** Keeps only valid fields; anything else falls back to the default at read time. */
export function sanitizeOwnTracksConfig(raw: unknown): Partial<OwnTracksConfig> {
  const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const out: Partial<OwnTracksConfig> = {}
  if (parsed['vaultId'] === null) out.vaultId = null
  else if (typeof parsed['vaultId'] === 'string' && /^[0-9a-f]{12}$/.test(parsed['vaultId'])) out.vaultId = parsed['vaultId']
  if (typeof parsed['folder'] === 'string') {
    const checked = checkFolder(parsed['folder'])
    if (checked.ok) out.folder = checked.folder
  }
  if (typeof parsed['dailyNote'] === 'boolean') out.dailyNote = parsed['dailyNote']
  if (inRange(parsed['minStayMinutes'], MIN_STAY_RANGE)) out.minStayMinutes = parsed['minStayMinutes']
  if (inRange(parsed['maxAccuracyM'], ACCURACY_RANGE)) out.maxAccuracyM = parsed['maxAccuracyM']
  if (typeof parsed['placeNames'] === 'boolean') out.placeNames = parsed['placeNames']
  if (typeof parsed['routes'] === 'boolean') out.routes = parsed['routes']
  if (typeof parsed['timezone'] === 'string' && isKnownZone(parsed['timezone'])) out.timezone = parsed['timezone']
  return out
}

export class OwnTracksConfigStore implements IOwnTracksConfigStore {
  private readonly store: KeyedJsonFileStore<Partial<OwnTracksConfig>>
  private readonly dir: string

  /**
   * @param dataDir Server data directory.
   * @param ownerOfVault Owner of a vault, or `null` when it is unknown or has none.
   */
  constructor(
    dataDir: string,
    private readonly ownerOfVault: (vaultId: string) => string | null,
    private readonly logger: ILogger,
  ) {
    this.dir = path.join(dataDir, 'owntracks', 'config')
    this.store = new KeyedJsonFileStore<Partial<OwnTracksConfig>>(
      (ownerId) => path.join(this.dir, `${ownerId}.json`),
      {},
      sanitizeOwnTracksConfig,
      (error) => this.logger.error('Failed to load OwnTracks config', { error: String(error) }),
    )
  }

  async get(vaultId: string): Promise<OwnTracksConfig> {
    const ownerId = this.ownerOfVault(vaultId)
    if (ownerId === null) return { ...DEFAULT_OWNTRACKS_CONFIG }
    const config = await this.getByOwner(ownerId)
    return config.vaultId === vaultId ? config : { ...DEFAULT_OWNTRACKS_CONFIG }
  }

  async patch(vaultId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfig> {
    const ownerId = this.ownerOfVault(vaultId)
    if (ownerId === null) throw new Error(`Vault has no owner: ${vaultId}`)
    return this.patchByOwner(ownerId, patch)
  }

  async getByOwner(ownerId: string): Promise<OwnTracksConfig> {
    return { ...DEFAULT_OWNTRACKS_CONFIG, ...(await this.store.read(ownerId)) }
  }

  async patchByOwner(ownerId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfig> {
    const next = await this.store.mutate(ownerId, (current) => ({ ...current, ...patch }))
    return { ...DEFAULT_OWNTRACKS_CONFIG, ...next }
  }

  /** Ids of the users that have settings. */
  async listOwnerIds(): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(this.dir)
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
        return { ...current, vaultId: null }
      })
    }
    return cleared
  }

  async removeOwner(ownerId: string): Promise<void> {
    await rm(path.join(this.dir, `${ownerId}.json`), { force: true })
  }

  async importIfAbsent(ownerId: string, config: OwnTracksConfig): Promise<boolean> {
    let stored = false
    await this.store.mutate(ownerId, (current) => {
      if (Object.keys(current).length > 0) return current
      stored = true
      return { ...config }
    })
    return stored
  }
}
