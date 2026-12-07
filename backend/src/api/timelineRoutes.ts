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
  MAX_IMPORT_BYTES,
  TimelineConfigError,
  TimelineTooManyDaysError,
  googleKeyBodySchema,
  timelineVaultIdParamSchema,
  updateTimelineConfigSchema,
} from '../timeline/index.js'
import type { ITimelineService, TimelineConfig } from '../timeline/index.js'

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

export interface TimelineRoutesDeps {
  service: ITimelineService
  logger: ILogger
}

/** Room for the multipart envelope around the file. */
const ENVELOPE_BYTES = 64 * 1024

export function createTimelineRoutes(deps: TimelineRoutesDeps): Hono {
  const { service, logger } = deps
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
