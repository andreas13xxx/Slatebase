/**
 * OwnTracksConfigStore — per-vault settings, stored as `.slatebase/owntracks.json` in the vault's
 * data directory (atomic writes, serialized per vault).
 */

import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import type { VaultPathResolver } from '../vault-config/index.js'
import { isKnownZone } from './render.js'
import { DEFAULT_OWNTRACKS_CONFIG } from './types.js'
import type { IOwnTracksConfigStore, OwnTracksConfig } from './types.js'
import { ACCURACY_RANGE, MIN_STAY_RANGE, checkFolder } from './validation.js'

const CONFIG_PATH = path.join('.slatebase', 'owntracks.json')

function inRange(value: unknown, range: { min: number; max: number }): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max
}

/** Keeps only valid fields; anything else falls back to the default at read time. */
function sanitize(raw: unknown): Partial<OwnTracksConfig> {
  const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const out: Partial<OwnTracksConfig> = {}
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

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {
    this.store = new KeyedJsonFileStore<Partial<OwnTracksConfig>>(
      (vaultId) => this.filePath(vaultId),
      {},
      sanitize,
      (error) => this.logger.error('Failed to load OwnTracks config', { error: String(error) }),
    )
  }

  async get(vaultId: string): Promise<OwnTracksConfig> {
    return { ...DEFAULT_OWNTRACKS_CONFIG, ...(await this.store.read(vaultId)) }
  }

  async patch(vaultId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfig> {
    const next = await this.store.mutate(vaultId, (current) => ({ ...current, ...patch }))
    return { ...DEFAULT_OWNTRACKS_CONFIG, ...next }
  }

  private filePath(vaultId: string): string {
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    return path.join(root, CONFIG_PATH)
  }
}
