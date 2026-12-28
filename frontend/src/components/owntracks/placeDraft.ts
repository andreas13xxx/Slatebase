/**
 * Checks the text fields of the place editor.
 *
 * @module components/owntracks/placeDraft
 */
import type { OwnTracksPlaceInfo } from '../../api'

export type Draft = { name: string; lat: string; lon: string; radius: string; confirmed: boolean }

/** The values of a draft, or `null` when one is not valid. Mirrors the server's limits. */
export function parseDraft(draft: Draft): Omit<OwnTracksPlaceInfo, 'id'> | null {
  const name = draft.name.trim()
  const lat = Number(draft.lat.replace(',', '.'))
  const lon = Number(draft.lon.replace(',', '.'))
  const radius = Number(draft.radius)
  if (name === '' || name.length > 160 || draft.lat.trim() === '' || draft.lon.trim() === '') return null
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) return null
  if (!Number.isInteger(radius) || radius < 10 || radius > 2000) return null
  return { name, lat, lon, radius, confirmed: draft.confirmed }
}
