/**
 * Timeline routes — import of a Google Maps timeline export as markdown, and its settings.
 * Feature-gated on `timeline`. Access levels come from the vault authorization middleware
 * (GET read, writes write, `PUT /timeline/config` owner).
 *
 * Routes:
 *   GET  /vaults/:vaultId/timeline/config  — Settings of the vault
 *   PUT  /vaults/:vaultId/timeline/config  — Change settings (owner)
 *   POST /vaults/:vaultId/timeline/import  — Upload `Timeline.json` (multipart field `file`), write/merge day files
 */

import { TimelineDayUnreadableError, TimelineFormatError } from '@slatebase/shared-contracts'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import {
  GeocoderAuthError,
  GeocoderQuotaError,
  GeocoderTransientError,
  MAX_IMPORT_BYTES,
  TimelineConfigError,
  TimelineConflictError,
  TimelineNotFoundError,
  TimelineTooManyDaysError,
  addEntryBodySchema,
  dayParamsSchema,
  deleteEntryQuerySchema,
  entryKeySchema,
  googleKeyBodySchema,
  nearbyQuerySchema,
  patchEntryBodySchema,
  timelineVaultIdParamSchema,
  updateTimelineConfigSchema,
} from '../timeline/index.js'
import type { ITimelineEditor, ITimelineService, TimelineConfig } from '../timeline/index.js'

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

/** Drops keys whose value is `undefined`: `exactOptionalPropertyTypes` does not accept them as optional fields. */
function stripUndefined<T extends object>(value: T): { [K in keyof T]: Exclude<T[K], undefined> } {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as { [K in keyof T]: Exclude<T[K], undefined> }
}

export interface TimelineRoutesDeps {
  service: ITimelineService
  editor: ITimelineEditor
  logger: ILogger
}

/** Room for the multipart envelope around the file. */
const ENVELOPE_BYTES = 64 * 1024

export function createTimelineRoutes(deps: TimelineRoutesDeps): Hono {
  const { service, editor, logger } = deps
  const app = new Hono()

  function vaultIdOf(c: Context): { vaultId: string } | { response: Response } {
    const parsed = timelineVaultIdParamSchema.safeParse({ vaultId: c.req.param('vaultId') })
    if (!parsed.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Vault-ID'), 400) }
    }
    return { vaultId: parsed.data.vaultId }
  }

  function handleError(c: Context, error: unknown, action: string, vaultId: string): Response {
    if (error instanceof TimelineFormatError) return c.json(createApiError('TIMELINE_FORMAT', error.message), 400)
    if (error instanceof TimelineConfigError) return c.json(createApiError('VALIDATION_ERROR', error.message), 400)
    if (error instanceof TimelineTooManyDaysError) return c.json(createApiError(error.code, error.message), 413)
    if (error instanceof TimelineConflictError) return c.json(createApiError(error.code, error.message), 409)
    if (error instanceof TimelineNotFoundError) return c.json(createApiError(error.code, error.message), 404)
    if (error instanceof GeocoderAuthError) return c.json(createApiError('VALIDATION_ERROR', error.message), 400)
    if (error instanceof GeocoderQuotaError) return c.json(createApiError('RATE_LIMITED', error.message), 429)
    if (error instanceof GeocoderTransientError) return c.json(createApiError('UPSTREAM_ERROR', error.message), 502)
    if (error instanceof TimelineDayUnreadableError) return c.json(createApiError(error.code, error.message), 409)
    const session = c.get('session') as SessionContext | undefined
    logger.error(`Failed to ${action} timeline`, { vaultId, userId: session?.userId, error: String(error) })
    return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
  }

  app.get('/vaults/:vaultId/timeline/config', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.getConfig(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'read config of', id.vaultId)
    }
  })

  app.put('/vaults/:vaultId/timeline/config', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = updateTimelineConfigSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Einstellungen'), 400)
    }
    // Keys the client left out stay out: `exactOptionalPropertyTypes` forbids `undefined` values here.
    const patch: Partial<TimelineConfig> = {}
    if (parsed.data.targetFolder !== undefined) patch.targetFolder = parsed.data.targetFolder
    if (parsed.data.geocoder !== undefined) patch.geocoder = parsed.data.geocoder
    if (parsed.data.routes !== undefined) patch.routes = parsed.data.routes
    try {
      return c.json(await service.setConfig(id.vaultId, patch), 200)
    } catch (error) {
      return handleError(c, error, 'save config of', id.vaultId)
    }
  })

  app.put('/vaults/:vaultId/timeline/google-key', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = googleKeyBodySchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültiger Schlüssel'), 400)
    }
    try {
      await service.setGoogleKey(id.vaultId, parsed.data.key)
      return c.json(await service.getConfig(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'save key of', id.vaultId)
    }
  })

  app.delete('/vaults/:vaultId/timeline/google-key', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      await service.removeGoogleKey(id.vaultId)
      return c.json(await service.getConfig(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'remove key of', id.vaultId)
    }
  })

  app.get('/vaults/:vaultId/timeline/names', (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    return c.json(service.getNamingStatus(id.vaultId), 200)
  })

  app.post('/vaults/:vaultId/timeline/names', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.startNaming(id.vaultId), 202)
    } catch (error) {
      return handleError(c, error, 'start naming of', id.vaultId)
    }
  })

  // ─── Editing a day ─────────────────────────────────────────────────────────

  /** Reads `:vaultId` and `:date` (and optionally `:key`) of a day route, or the ready 400. */
  function dayOf(c: Context, withKey: boolean): { vaultId: string; date: string; key: string } | { response: Response } {
    const params = dayParamsSchema.safeParse({ vaultId: c.req.param('vaultId'), date: c.req.param('date') })
    if (!params.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', params.error.issues[0]?.message ?? 'Ungültige Anfrage'), 400) }
    }
    let key = ''
    if (withKey) {
      const parsedKey = entryKeySchema.safeParse(c.req.param('key'))
      if (!parsedKey.success) {
        return { response: c.json(createApiError('VALIDATION_ERROR', parsedKey.error.issues[0]?.message ?? 'Ungültiger Eintrag'), 400) }
      }
      key = parsedKey.data
    }
    return { vaultId: params.data.vaultId, date: params.data.date, key }
  }

  async function bodyOf(c: Context): Promise<unknown | undefined> {
    try {
      return await c.req.json()
    } catch {
      return undefined
    }
  }

  const invalid = (c: Context, message: string): Response => c.json(createApiError('VALIDATION_ERROR', message), 400)

  app.get('/vaults/:vaultId/timeline/days', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json({ days: await editor.listDays(id.vaultId) }, 200)
    } catch (error) {
      return handleError(c, error, 'list days of', id.vaultId)
    }
  })

  app.get('/vaults/:vaultId/timeline/days/:date', async (c: Context) => {
    const p = dayOf(c, false)
    if ('response' in p) return p.response
    try {
      return c.json(await editor.getDay(p.vaultId, p.date), 200)
    } catch (error) {
      return handleError(c, error, 'read day of', p.vaultId)
    }
  })

  app.post('/vaults/:vaultId/timeline/days/:date/entries', async (c: Context) => {
    const p = dayOf(c, false)
    if ('response' in p) return p.response
    const session = c.get('session') as SessionContext | undefined
    if (!session) return c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401)
    const body = addEntryBodySchema.safeParse(await bodyOf(c))
    if (!body.success) return invalid(c, body.error.issues[0]?.message ?? 'Ungültiger Eintrag')
    const { etag, ...data } = body.data
    try {
      return c.json(await editor.add(p.vaultId, p.date, stripUndefined(data), etag, { userId: session.userId, username: session.username }), 200)
    } catch (error) {
      return handleError(c, error, 'add entry to', p.vaultId)
    }
  })

  app.patch('/vaults/:vaultId/timeline/days/:date/entries/:key', async (c: Context) => {
    const p = dayOf(c, true)
    if ('response' in p) return p.response
    const session = c.get('session') as SessionContext | undefined
    if (!session) return c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401)
    const body = patchEntryBodySchema.safeParse(await bodyOf(c))
    if (!body.success) return invalid(c, body.error.issues[0]?.message ?? 'Ungültige Änderung')
    const { etag, ...patch } = body.data
    try {
      return c.json(await editor.patch(p.vaultId, p.date, p.key, stripUndefined(patch), etag, { userId: session.userId, username: session.username }), 200)
    } catch (error) {
      return handleError(c, error, 'change entry of', p.vaultId)
    }
  })

  app.delete('/vaults/:vaultId/timeline/days/:date/entries/:key', async (c: Context) => {
    const p = dayOf(c, true)
    if ('response' in p) return p.response
    const session = c.get('session') as SessionContext | undefined
    if (!session) return c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401)
    const query = deleteEntryQuerySchema.safeParse({ etag: c.req.query('etag') })
    if (!query.success) return invalid(c, query.error.issues[0]?.message ?? 'Die Version des Tags fehlt')
    try {
      return c.json(await editor.remove(p.vaultId, p.date, p.key, query.data.etag, { userId: session.userId, username: session.username }), 200)
    } catch (error) {
      return handleError(c, error, 'delete entry of', p.vaultId)
    }
  })

  app.get('/vaults/:vaultId/timeline/nearby', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    const q = nearbyQuerySchema.safeParse({ lat: c.req.query('lat'), lon: c.req.query('lon'), q: c.req.query('q') })
    if (!q.success) return invalid(c, q.error.issues[0]?.message ?? 'Ungültige Anfrage')
    try {
      const places = await editor.nearby(id.vaultId, { lat: q.data.lat, lon: q.data.lon }, q.data.q)
      return c.json({ places }, 200)
    } catch (error) {
      return handleError(c, error, 'search near a point of', id.vaultId)
    }
  })

  app.post(
    '/vaults/:vaultId/timeline/import',
    bodyLimit({
      maxSize: MAX_IMPORT_BYTES + ENVELOPE_BYTES,
      onError: (c) => c.json(createApiError('TIMELINE_TOO_LARGE', `Die Datei ist größer als ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB`), 413),
    }),
    async (c: Context) => {
      const id = vaultIdOf(c)
      if ('response' in id) return id.response

      let form: FormData
      try {
        form = await c.req.formData()
      } catch {
        return c.json(createApiError('VALIDATION_ERROR', 'Die Anfrage ist kein gültiges Formular (multipart)'), 400)
      }
      const file = form.get('file')
      if (!(file instanceof File)) {
        return c.json(createApiError('VALIDATION_ERROR', 'Es fehlt die Datei im Feld "file"'), 400)
      }
      if (file.size > MAX_IMPORT_BYTES) {
        return c.json(createApiError('TIMELINE_TOO_LARGE', `Die Datei ist größer als ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB`), 413)
      }

      let json: unknown
      try {
        json = JSON.parse(await file.text())
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'unbekannter Fehler'
        return c.json(createApiError('TIMELINE_FORMAT', `Die Datei ist kein gültiges JSON: ${reason}`), 400)
      }

      const session = c.get('session') as SessionContext | undefined
      if (!session) return c.json(createApiError('UNAUTHORIZED', 'Missing session context'), 401)
      try {
        return c.json(await service.importExport(id.vaultId, json, { userId: session.userId, username: session.username }), 200)
      } catch (error) {
        return handleError(c, error, 'import', id.vaultId)
      }
    },
  )

  return app
}
