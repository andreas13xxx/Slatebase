/**
 * OwnTracks routes. Feature-gated on `owntracks`.
 *
 * Public (no session; the token is the credential, see `isPublicOwnTracksPath`):
 *   POST /owntracks/:vaultId                 — the phone app's HTTP endpoint. Basic (user = device, password = token)
 *                                              or Bearer. Always answers a JSON array, as the app expects.
 * Vault routes (owner only, set in vault-authorization-middleware.ts):
 *   GET    /vaults/:vaultId/owntracks/config — settings and whether a token exists
 *   PUT    /vaults/:vaultId/owntracks/config — change settings
 *   POST   /vaults/:vaultId/owntracks/token  — make a new token (shown once)
 *   DELETE /vaults/:vaultId/owntracks/token  — remove the token (receiving stops)
 *   GET    /vaults/:vaultId/owntracks/status — last point, points today, refused counts, last error
 *   GET    /vaults/:vaultId/owntracks/recent — the last requests with raw body and result (memory only)
 *   GET/POST /vaults/:vaultId/owntracks/places, PUT/DELETE .../places/:id — the known places (spot, radius, name)
 *   GET    /vaults/:vaultId/owntracks/spots  — spots of all days no known place covers yet
 *   POST   /vaults/:vaultId/owntracks/lookup — names the name service offers near a spot (sends the spot to it)
 *   POST   /vaults/:vaultId/owntracks/rewrite — write every day again from the raw points (background; progress in status)
 */

import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import { SlidingWindowRateLimiter } from '../shared/sliding-window-rate-limiter.js'
import { OwnTracksConfigError, knownPlaceSchema, lookupSchema, placeIdParamSchema, updateOwnTracksConfigSchema, vaultIdParamSchema } from '../owntracks/index.js'
import type { IOwnTracksService, OwnTracksConfig } from '../owntracks/index.js'

/** A request body larger than this is not a location message. */
export const MAX_BODY_BYTES = 64 * 1024

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return { code, message, timestamp: new Date().toISOString() }
}

export interface OwnTracksRoutesDeps {
  service: IOwnTracksService
  logger: ILogger
  /** Wrong tokens allowed per IP and window before the IP is locked out. */
  failuresPerWindow?: number
  /** Accepted requests per vault and minute. */
  requestsPerMinute?: number
}

/** Reads the token and the device name out of the Authorization header. */
export function parseCredentials(header: string | undefined): { token: string; user: string | undefined } | null {
  if (!header) return null
  const space = header.indexOf(' ')
  if (space === -1) return null
  const scheme = header.slice(0, space).toLowerCase()
  const value = header.slice(space + 1).trim()
  if (scheme === 'bearer') return value === '' ? null : { token: value, user: undefined }
  if (scheme === 'basic') {
    let decoded: string
    try {
      decoded = Buffer.from(value, 'base64').toString('utf8')
    } catch {
      return null
    }
    const colon = decoded.indexOf(':')
    if (colon === -1) return null
    const token = decoded.slice(colon + 1)
    if (token === '') return null
    const user = decoded.slice(0, colon)
    return { token, user: user === '' ? undefined : user }
  }
  return null
}

export function createOwnTracksRoutes(deps: OwnTracksRoutesDeps): Hono {
  const { service, logger } = deps
  const app = new Hono()
  const failures = new SlidingWindowRateLimiter(deps.failuresPerWindow ?? 20, 10 * 60_000)
  const requests = new SlidingWindowRateLimiter(deps.requestsPerMinute ?? 120, 60_000)
  const clientIp = (c: Context): string => (c.get('clientIp') as string | undefined) ?? '0.0.0.0'

  // ─── Receiving ─────────────────────────────────────────────────────────────

  app.post(
    '/owntracks/:vaultId',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json(createApiError('PAYLOAD_TOO_LARGE', 'Die Anfrage ist zu groß'), 413),
    }),
    async (c: Context) => {
      const ip = clientIp(c)
      const locked = failures.checkLimit(ip)
      if (!locked.allowed) {
        c.header('Retry-After', String(locked.retryAfter))
        return c.json(createApiError('RATE_LIMITED', 'Zu viele falsche Versuche'), 429)
      }
      // Same answer for a bad id, no token and a wrong token: nothing tells which vaults exist.
      const unauthorized = (): Response => {
        failures.recordRequest(ip)
        c.header('WWW-Authenticate', 'Basic realm="OwnTracks"')
        return c.json(createApiError('UNAUTHORIZED', 'Anmeldung fehlgeschlagen'), 401)
      }
      const id = vaultIdParamSchema.safeParse({ vaultId: c.req.param('vaultId') })
      const credentials = parseCredentials(c.req.header('authorization'))
      if (!id.success || credentials === null) return unauthorized()
      const vaultId = id.data.vaultId
      try {
        if (!(await service.verifyToken(vaultId, credentials.token))) return unauthorized()

        const perVault = requests.checkLimit(vaultId)
        if (!perVault.allowed) {
          c.header('Retry-After', String(perVault.retryAfter))
          return c.json(createApiError('RATE_LIMITED', 'Zu viele Anfragen'), 429)
        }
        requests.recordRequest(vaultId)

        let body: unknown
        const text = await c.req.text()
        try {
          body = JSON.parse(text)
        } catch {
          // Not JSON: nothing to retry, the app wants an array either way. Kept as text, so it shows
          // up in the recent messages as invalid.
          body = text
        }
        const device = credentials.user ?? c.req.header('x-limit-d') ?? undefined
        await service.ingest(vaultId, body, device)
        return c.json([], 200)
      } catch (error) {
        logger.error('Failed to receive OwnTracks message', { vaultId, error: String(error) })
        // The phone keeps the message and tries again later.
        return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
      }
    },
  )

  // ─── Management (owner) ────────────────────────────────────────────────────

  function vaultIdOf(c: Context): { vaultId: string } | { response: Response } {
    const parsed = vaultIdParamSchema.safeParse({ vaultId: c.req.param('vaultId') })
    if (!parsed.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Vault-ID'), 400) }
    }
    return { vaultId: parsed.data.vaultId }
  }

  function handleError(c: Context, error: unknown, action: string, vaultId: string): Response {
    if (error instanceof OwnTracksConfigError) return c.json(createApiError(error.code, error.message), 400)
    const session = c.get('session') as SessionContext | undefined
    logger.error(`Failed to ${action} OwnTracks`, { vaultId, userId: session?.userId, error: String(error) })
    return c.json(createApiError('INTERNAL_ERROR', 'Internal server error'), 500)
  }

  app.get('/vaults/:vaultId/owntracks/config', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.getConfig(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'read config of', id.vaultId)
    }
  })

  app.put('/vaults/:vaultId/owntracks/config', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = updateOwnTracksConfigSchema.safeParse(body)
    if (!parsed.success) {
      return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Einstellungen'), 400)
    }
    // Keys the client left out stay out: `exactOptionalPropertyTypes` forbids `undefined` values here.
    const patch: Partial<OwnTracksConfig> = {}
    if (parsed.data.folder !== undefined) patch.folder = parsed.data.folder
    if (parsed.data.dailyNote !== undefined) patch.dailyNote = parsed.data.dailyNote
    if (parsed.data.minStayMinutes !== undefined) patch.minStayMinutes = parsed.data.minStayMinutes
    if (parsed.data.maxAccuracyM !== undefined) patch.maxAccuracyM = parsed.data.maxAccuracyM
    if (parsed.data.timezone !== undefined) patch.timezone = parsed.data.timezone
    if (parsed.data.placeNames !== undefined) patch.placeNames = parsed.data.placeNames
    if (parsed.data.routes !== undefined) patch.routes = parsed.data.routes
    try {
      return c.json(await service.setConfig(id.vaultId, patch), 200)
    } catch (error) {
      return handleError(c, error, 'save config of', id.vaultId)
    }
  })

  app.post('/vaults/:vaultId/owntracks/token', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      const token = await service.createToken(id.vaultId)
      c.header('Cache-Control', 'no-store')
      return c.json({ token }, 200)
    } catch (error) {
      return handleError(c, error, 'create token of', id.vaultId)
    }
  })

  app.delete('/vaults/:vaultId/owntracks/token', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      await service.removeToken(id.vaultId)
      return c.body(null, 204)
    } catch (error) {
      return handleError(c, error, 'remove token of', id.vaultId)
    }
  })

  app.get('/vaults/:vaultId/owntracks/status', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.getStatus(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'read status of', id.vaultId)
    }
  })

  app.get('/vaults/:vaultId/owntracks/recent', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(service.getRecent(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'read recent messages of', id.vaultId)
    }
  })

  // ─── Known places ──────────────────────────────────────────────────────────

  app.get('/vaults/:vaultId/owntracks/places', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.listPlaces(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'list places of', id.vaultId)
    }
  })

  async function readPlace(c: Context): Promise<{ lat: number; lon: number; radius: number; name: string; confirmed?: boolean | undefined } | { response: Response }> {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return { response: c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400) }
    }
    const parsed = knownPlaceSchema.safeParse(body)
    if (!parsed.success) {
      return { response: c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültiger Ort'), 400) }
    }
    return parsed.data
  }

  app.post('/vaults/:vaultId/owntracks/places', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    const place = await readPlace(c)
    if ('response' in place) return place.response
    try {
      return c.json(await service.addPlace(id.vaultId, place), 201)
    } catch (error) {
      return handleError(c, error, 'add a place to', id.vaultId)
    }
  })

  app.put('/vaults/:vaultId/owntracks/places/:id', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    const placeId = placeIdParamSchema.safeParse({ id: c.req.param('id') })
    if (!placeId.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Orts-ID'), 400)
    const place = await readPlace(c)
    if ('response' in place) return place.response
    try {
      return c.json(await service.updatePlace(id.vaultId, placeId.data.id, place), 200)
    } catch (error) {
      return handleError(c, error, 'change a place of', id.vaultId)
    }
  })

  app.delete('/vaults/:vaultId/owntracks/places/:id', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    const placeId = placeIdParamSchema.safeParse({ id: c.req.param('id') })
    if (!placeId.success) return c.json(createApiError('VALIDATION_ERROR', 'Ungültige Orts-ID'), 400)
    try {
      await service.removePlace(id.vaultId, placeId.data.id)
      return c.body(null, 204)
    } catch (error) {
      return handleError(c, error, 'remove a place of', id.vaultId)
    }
  })

  app.get('/vaults/:vaultId/owntracks/spots', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.listSpots(id.vaultId), 200)
    } catch (error) {
      return handleError(c, error, 'list spots of', id.vaultId)
    }
  })

  app.post('/vaults/:vaultId/owntracks/lookup', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(createApiError('VALIDATION_ERROR', 'Der Body ist kein gültiges JSON'), 400)
    }
    const parsed = lookupSchema.safeParse(body)
    if (!parsed.success) return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Ungültige Anfrage'), 400)
    try {
      return c.json(await service.lookupPlaces(id.vaultId, parsed.data.lat, parsed.data.lon, parsed.data.query), 200)
    } catch (error) {
      return handleError(c, error, 'look up places for', id.vaultId)
    }
  })

  app.post('/vaults/:vaultId/owntracks/rewrite', async (c: Context) => {
    const id = vaultIdOf(c)
    if ('response' in id) return id.response
    try {
      return c.json(await service.startRewriteAll(id.vaultId), 202)
    } catch (error) {
      return handleError(c, error, 'rewrite the days of', id.vaultId)
    }
  })

  return app
}
