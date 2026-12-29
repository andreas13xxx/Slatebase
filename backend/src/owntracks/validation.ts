import { z } from 'zod'
import { isKnownZone } from './render.js'
import { MAX_PLACE_NAME_LENGTH, PLACE_RADIUS_RANGE } from './types.js'

const MAX_FOLDER_LENGTH = 200

/** Allowed ranges of the numeric settings. */
export const MIN_STAY_RANGE = { min: 5, max: 120 } as const
export const ACCURACY_RANGE = { min: 10, max: 1000 } as const

/**
 * Checks and cleans a target folder. Returns the folder without surrounding slashes, or the reason
 * it is not allowed. A folder with a dot-prefixed segment would vanish from the file tree, so it is refused.
 */
export function checkFolder(input: string): { ok: true; folder: string } | { ok: false; reason: string } {
  const folder = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (folder === '') return { ok: false, reason: 'Der Ordner darf nicht leer sein' }
  if (folder.length > MAX_FOLDER_LENGTH) return { ok: false, reason: `Der Ordner ist länger als ${MAX_FOLDER_LENGTH} Zeichen` }
  if (/[\0<>:"|?*]/.test(folder)) return { ok: false, reason: 'Der Ordner enthält ein nicht erlaubtes Zeichen' }
  for (const segment of folder.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return { ok: false, reason: 'Der Ordner enthält einen ungültigen Teil' }
    if (segment.startsWith('.')) return { ok: false, reason: 'Ein Teil des Ordners beginnt mit einem Punkt und wäre versteckt' }
  }
  return { ok: true, folder }
}

/** Address of the phone feed: a user id, or (old addresses) the id of one of the user's vaults. */
export const feedIdParamSchema = z.object({
  id: z.string().regex(/^(?:[0-9a-f]{12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/, 'Ungültige Adresse'),
})

export const vaultIdParamSchema = z.object({
  vaultId: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Vault-ID'),
})

/** Partial settings update. Unknown keys are refused. */
export const updateOwnTracksConfigSchema = z.strictObject({
  vaultId: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Vault-ID').nullable().optional(),
  folder: z.string().max(MAX_FOLDER_LENGTH + 20).optional(),
  dailyNote: z.boolean().optional(),
  minStayMinutes: z.number().int().min(MIN_STAY_RANGE.min).max(MIN_STAY_RANGE.max).optional(),
  maxAccuracyM: z.number().int().min(ACCURACY_RANGE.min).max(ACCURACY_RANGE.max).optional(),
  timezone: z.string().min(1).max(64).refine(isKnownZone, 'Diese Zeitzone ist nicht bekannt').optional(),
  placeNames: z.boolean().optional(),
  routes: z.boolean().optional(),
})

export type UpdateOwnTracksConfigInput = z.infer<typeof updateOwnTracksConfigSchema>

/** Body of a known place (add and change). */
export const knownPlaceSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  radius: z.number().int().min(PLACE_RADIUS_RANGE.min).max(PLACE_RADIUS_RANGE.max),
  name: z.string().trim().min(1, 'Die Bezeichnung darf nicht leer sein').max(MAX_PLACE_NAME_LENGTH),
  confirmed: z.boolean().optional(),
})

export const placeIdParamSchema = z.object({ id: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Orts-ID') })

/** Body of a name lookup near a spot. */
export const lookupSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  query: z.string().trim().max(120).optional(),
})
