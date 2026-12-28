/**
 * KnownPlaceStore — the places the module knows by name, per vault, in `.slatebase/owntracks-places.json`.
 *
 * A place is a spot with a radius and a name. A stay inside the radius gets the name without any lookup.
 * Places come from the geocoder (added when a new spot was named) or from the owner, who can correct the
 * name, the spot and the radius, e.g. when the lookup found a neighbour of the place that was really visited.
 */

import crypto from 'node:crypto'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import type { VaultPathResolver } from '../vault-config/index.js'
import { haversineM } from './analyze.js'
import type { IKnownPlaceStore, KnownPlace, KnownPlaceInput } from './types.js'
import { MAX_KNOWN_PLACES, MAX_PLACE_NAME_LENGTH, PLACE_RADIUS_RANGE } from './types.js'

const PLACES_PATH = path.join('.slatebase', 'owntracks-places.json')

function sanitizePlace(raw: unknown): KnownPlace | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  const { id, lat, lon, radius, name, confirmed } = r
  if (typeof id !== 'string' || id === '' || typeof name !== 'string') return null
  if (typeof lat !== 'number' || typeof lon !== 'number' || typeof radius !== 'number') return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, MAX_PLACE_NAME_LENGTH)
  if (clean === '') return null
  const rad = Math.min(PLACE_RADIUS_RANGE.max, Math.max(PLACE_RADIUS_RANGE.min, Math.round(radius)))
  return { id, lat, lon, radius: rad, name: clean, confirmed: confirmed === true }
}

function sanitize(raw: unknown): KnownPlace[] {
  if (!Array.isArray(raw)) return []
  const out: KnownPlace[] = []
  for (const item of raw) {
    const place = sanitizePlace(item)
    if (place) out.push(place)
  }
  return out.slice(0, MAX_KNOWN_PLACES)
}

/** The place that covers a spot; when several do, the one the spot is deepest inside. */
export function findKnownPlace(places: KnownPlace[], lat: number, lon: number): KnownPlace | undefined {
  let best: KnownPlace | undefined
  let bestRatio = Infinity
  for (const place of places) {
    const ratio = haversineM(place.lat, place.lon, lat, lon) / place.radius
    if (ratio <= 1 && ratio < bestRatio) {
      best = place
      bestRatio = ratio
    }
  }
  return best
}

export class KnownPlaceStore implements IKnownPlaceStore {
  private readonly store: KeyedJsonFileStore<KnownPlace[]>

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {
    this.store = new KeyedJsonFileStore<KnownPlace[]>(
      (vaultId) => this.filePath(vaultId),
      [],
      sanitize,
      (error) => this.logger.error('Failed to load OwnTracks places', { error: String(error) }),
    )
  }

  list(vaultId: string): Promise<KnownPlace[]> {
    return this.store.read(vaultId)
  }

  async add(vaultId: string, input: KnownPlaceInput): Promise<KnownPlace | null> {
    const place = sanitizePlace({ ...input, id: crypto.randomBytes(6).toString('hex') })
    if (!place) return null
    let added = false as boolean
    await this.store.mutate(vaultId, (current) => {
      if (current.length >= MAX_KNOWN_PLACES) return current
      added = true
      return [...current, place]
    })
    return added ? place : null
  }

  async addMany(vaultId: string, inputs: KnownPlaceInput[]): Promise<void> {
    if (inputs.length === 0) return
    await this.store.mutate(vaultId, (current) => {
      const next = [...current]
      for (const input of inputs) {
        if (next.length >= MAX_KNOWN_PLACES) break
        // A spot a place already covers is not added again.
        if (findKnownPlace(next, input.lat, input.lon)) continue
        const place = sanitizePlace({ ...input, id: crypto.randomBytes(6).toString('hex') })
        if (place) next.push(place)
      }
      return next
    })
  }

  async update(vaultId: string, id: string, input: KnownPlaceInput): Promise<KnownPlace | null> {
    let updated = null as KnownPlace | null
    await this.store.mutate(vaultId, (current) =>
      current.map((p) => {
        if (p.id !== id) return p
        updated = sanitizePlace({ ...input, id })
        return updated ?? p
      }),
    )
    return updated
  }

  async remove(vaultId: string, id: string): Promise<boolean> {
    let found = false as boolean
    await this.store.mutate(vaultId, (current) => {
      const next = current.filter((p) => p.id !== id)
      found = next.length !== current.length
      return next
    })
    return found
  }

  private filePath(vaultId: string): string {
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    return path.join(root, PLACES_PATH)
  }
}
