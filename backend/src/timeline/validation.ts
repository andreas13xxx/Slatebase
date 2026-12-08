import { isRealDate } from '@slatebase/shared-contracts'
import { z } from 'zod'

/** Limits of an upload and an import. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024
export const MAX_IMPORT_DAYS = 1000
const MAX_FOLDER_LENGTH = 200

/**
 * Checks and cleans a target folder. Returns the folder without surrounding slashes,
 * or a reason it is not allowed. Mirrors what `validateFilePath()` refuses, and in addition
 * hides nothing: a folder with a dot-prefixed segment would vanish from the file tree.
 */
export function checkTargetFolder(input: string): { ok: true; folder: string } | { ok: false; reason: string } {
  const folder = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (folder === '') return { ok: false, reason: 'Der Zielordner darf nicht leer sein' }
  if (folder.length > MAX_FOLDER_LENGTH) return { ok: false, reason: `Der Zielordner ist länger als ${MAX_FOLDER_LENGTH} Zeichen` }
  if (/[\0<>:"|?*]/.test(folder)) return { ok: false, reason: 'Der Zielordner enthält ein nicht erlaubtes Zeichen' }
  for (const segment of folder.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return { ok: false, reason: 'Der Zielordner enthält einen ungültigen Teil' }
    if (segment.startsWith('.')) return { ok: false, reason: 'Ein Teil des Zielordners beginnt mit einem Punkt und wäre versteckt' }
  }
  return { ok: true, folder }
}

export const timelineVaultIdParamSchema = z.object({
  vaultId: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Vault-ID'),
})

/** Partial settings update. Unknown keys are refused. */
export const updateTimelineConfigSchema = z.strictObject({
  targetFolder: z.string().max(MAX_FOLDER_LENGTH + 20).optional(),
  geocoder: z.enum(['none', 'osm', 'google']).optional(),
  routes: z.boolean().optional(),
})

/** Body of the key upload. The length is checked again by the service. */
export const googleKeyBodySchema = z.strictObject({
  key: z.string().min(1, 'Der Schlüssel fehlt').max(400, 'Der Schlüssel ist zu lang'),
})

export type UpdateTimelineConfigInput = z.infer<typeof updateTimelineConfigSchema>

// ─── Editing a day ──────────────────────────────────────────────────────────

const pointSchema = z.strictObject({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
})

const modeSchema = z.enum(['car', 'walk', 'bike', 'train', 'bus', 'plane', 'metro', 'tram', 'ferry', 'moto', 'other'])
const etagSchema = z.string().min(1, 'Die Version des Tags fehlt').max(64)
const timeSchema = z.string().regex(/^\d{2}:\d{2}$/, 'Die Zeit muss die Form HH:mm haben')

/** `:date` and `:key` of the day routes. The key is kind and start to the minute, e.g. `v,2026-09-01T18:55`. */
export const dayParamsSchema = z.object({
  vaultId: z.string().regex(/^[0-9a-f]{12}$/, 'Ungültige Vault-ID'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Das Datum muss die Form JJJJ-MM-TT haben').refine(isRealDate, 'Dieses Datum gibt es nicht'),
})

export const entryKeySchema = z.string().regex(/^[vt],\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Ungültiger Eintrag')

/** Change of one entry. `name` and `point` belong to stays, `mode` to trips. */
export const patchEntryBodySchema = z.strictObject({
  etag: etagSchema,
  name: z.string().max(200).optional(),
  point: pointSchema.optional(),
  mode: modeSchema.optional(),
}).refine((b) => b.name !== undefined || b.point !== undefined || b.mode !== undefined, 'Es gibt nichts zu ändern')

/** A new entry typed by hand. */
export const addEntryBodySchema = z.strictObject({
  etag: etagSchema,
  kind: z.enum(['visit', 'trip']),
  startTime: timeSchema,
  endTime: timeSchema,
  endNextDay: z.boolean().optional(),
  name: z.string().max(200).optional(),
  point: pointSchema.optional(),
  mode: modeSchema.optional(),
  from: pointSchema.optional(),
  to: pointSchema.optional(),
  distanceM: z.number().min(0).max(40_000_000).optional(),
})

export const deleteEntryQuerySchema = z.object({ etag: etagSchema })

export const nearbyQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  q: z.string().max(100).optional(),
})
