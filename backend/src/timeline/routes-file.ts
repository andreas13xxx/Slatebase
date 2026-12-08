/**
 * The `.geojson` route file next to a day file. Import, editing and naming all write it the same way,
 * so the file always matches what the day's map block links to.
 *
 * @module timeline/routes-file
 */

import { buildGeoJson } from '@slatebase/shared-contracts'
import type { TimelineEntry } from '@slatebase/shared-contracts'
import type { ITimelineVaultAccess } from './types.js'

/** Path of the route file that belongs to a day file. */
export function routesPathFor(dayFile: string): string {
  return dayFile.replace(/\.md$/, '.geojson')
}

const EMPTY_COLLECTION = JSON.stringify({ type: 'FeatureCollection', features: [] })

/**
 * Writes the day's routes when `routes` is on. A day without trips gets no file; an old file that is
 * still there is emptied, so a deleted trip is not drawn again.
 */
export async function writeRoutesFile(
  vault: ITimelineVaultAccess,
  vaultId: string,
  dayFile: string,
  entries: TimelineEntry[],
  routes: boolean,
): Promise<void> {
  if (!routes) return
  const target = routesPathFor(dayFile)
  const geo = buildGeoJson(entries)
  if (geo) {
    await vault.writeText(vaultId, target, JSON.stringify(geo))
    return
  }
  let existing: string | null
  try {
    existing = await vault.readText(vaultId, target)
  } catch {
    return // Cannot be read: leave it alone rather than guess.
  }
  if (existing !== null && existing !== EMPTY_COLLECTION) await vault.writeText(vaultId, target, EMPTY_COLLECTION)
}
