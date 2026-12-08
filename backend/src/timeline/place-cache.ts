/**
 * PlaceCache — place names already looked up, per vault, in `.slatebase/timeline-places.json`.
 * A place is never asked for twice. An empty name means "the service knows nothing here" and is
 * kept too, so that place is not asked again either. The key carries the service
 * (`osm:50.1464,8.4936`) because two services name the same spot differently.
 */

import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import type { VaultPathResolver } from '../vault-config/index.js'
import type { IPlaceCache } from './types.js'

const CACHE_PATH = path.join('.slatebase', 'timeline-places.json')

/** Most entries kept per vault. A new entry past this is not stored (the place is asked again next time). */
export const MAX_CACHED_PLACES = 20_000

function sanitize(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof raw !== 'object' || raw === null) return out
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && /^(?:osm|google):-?\d+\.\d+,-?\d+\.\d+$/.test(key)) out[key] = value
  }
  return out
}

export class PlaceCache implements IPlaceCache {
  private readonly store: KeyedJsonFileStore<Record<string, string>>

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {
    this.store = new KeyedJsonFileStore<Record<string, string>>(
      (vaultId) => this.filePath(vaultId),
      {},
      sanitize,
      (error) => this.logger.error('Failed to load timeline place cache', { error: String(error) }),
    )
  }

  load(vaultId: string): Promise<Record<string, string>> {
    return this.store.read(vaultId)
  }

  async merge(vaultId: string, additions: Record<string, string>): Promise<void> {
    if (Object.keys(additions).length === 0) return
    await this.store.mutate(vaultId, (current) => {
      const next = { ...current }
      let size = Object.keys(next).length
      for (const [key, value] of Object.entries(additions)) {
        if (key in next) next[key] = value
        else if (size < MAX_CACHED_PLACES) { next[key] = value; size += 1 }
      }
      return next
    })
  }

  private filePath(vaultId: string): string {
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    return path.join(root, CACHE_PATH)
  }
}
