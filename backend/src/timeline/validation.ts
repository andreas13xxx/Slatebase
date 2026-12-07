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
