/**
 * OAuth authorization-server routes for the MCP endpoint (mounted under `/api/v1`).
 *
 * Called by the MCP client (no session; see `isPublicAuthPath`):
 * - POST /oauth/register   Dynamic Client Registration (RFC 7591, JSON)
 * - POST /oauth/token      authorization_code and refresh_token grants (form-encoded)
 * - POST /oauth/revoke     token revocation (RFC 7009, form-encoded)
 *
 * Called by the consent page (session + CSRF):
 * - GET  /oauth/authorize/request    validate the request, return what the page shows
 * - POST /oauth/authorize/decision   approve or deny, returns the URL to redirect to
 * - GET  /oauth/grants               the user's connected apps
 * - DELETE /oauth/grants/:grantId    disconnect one
 *
 * The `authorization_endpoint` itself is the SPA page `/connect`, not a backend route.
 */

import type { Context } from 'hono'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { isAllowedOrigin } from '../account/origin.js'
import type { SessionContext } from '../auth/index.js'
import type { ILogger } from '../logger/index.js'
import { OAuthError } from '../oauth/errors.js'
import type { IOAuthService } from '../oauth/oauth-service.js'
import {
  authorizeParamsSchema,
  decisionBodySchema,
  registerBodySchema,
  revokeBodySchema,
  tokenBodySchema,
} from '../oauth/validation.js'
import { SlidingWindowRateLimiter } from '../shared/sliding-window-rate-limiter.js'

const MAX_BODY_BYTES = 16 * 1024

export interface OAuthRoutesDeps {
  service: IOAuthService
  logger: ILogger
  /** Whether OAuth is currently usable (feature on, issuer set). */
  isAvailable: () => Promise<boolean>
  /** Origins allowed for the consent POST; a present `Origin` header must be one of them. */
  getAllowedOrigins: () => readonly string[]
  /** Overridable for tests. */
  registerLimiter?: SlidingWindowRateLimiter
  tokenLimiter?: SlidingWindowRateLimiter
  revokeLimiter?: SlidingWindowRateLimiter
}

function apiError(code: string, message: string): { code: string; message: string; timestamp: string } {
  return { code, message, timestamp: new Date().toISOString() }
}

export function createOAuthRoutes(deps: OAuthRoutesDeps): Hono {
  const { service, logger, isAvailable, getAllowedOrigins } = deps
  const registerLimiter = deps.registerLimiter ?? new SlidingWindowRateLimiter(10, 60 * 60_000)
  const tokenLimiter = deps.tokenLimiter ?? new SlidingWindowRateLimiter(300, 60_000)
  const revokeLimiter = deps.revokeLimiter ?? new SlidingWindowRateLimiter(60, 60_000)
  const app = new Hono()

  const clientIp = (c: Context): string => (c.get('clientIp') as string | undefined) ?? '0.0.0.0'

  /** RFC 6749 §5.2 error body. Token and registration answers must never be cached. */
  function oauthError(c: Context, err: OAuthError): Response {
    c.header('Cache-Control', 'no-store')
    c.header('Pragma', 'no-cache')
    return c.json({ error: err.code, error_description: err.message }, err.status as 400 | 401 | 503)
  }

  const tooLarge = (c: Context): Response => oauthError(c, new OAuthError('invalid_request', 'Request body too large', 413 as 400))
  const limitBody = bodyLimit({ maxSize: MAX_BODY_BYTES, onError: tooLarge })

  /** Answers 429 when over the limit. `record: false` only checks; the caller records what really counts. */
  function limited(c: Context, limiter: SlidingWindowRateLimiter, key: string, record = true): Response | null {
    const { allowed, retryAfter } = limiter.checkLimit(key)
    if (!allowed) {
      c.header('Retry-After', String(retryAfter))
      c.header('Cache-Control', 'no-store')
      return c.json({ error: 'temporarily_unavailable', error_description: 'Rate limit exceeded' }, 429)
    }
    if (record) limiter.recordRequest(key)
    return null
  }

  /** Parses a form-urlencoded (or JSON) body into a flat string record. */
  async function readForm(c: Context): Promise<Record<string, string>> {
    const type = c.req.header('Content-Type') ?? ''
    if (type.includes('application/json')) {
      let body: unknown
      try {
        body = await c.req.json()
      } catch {
        throw new OAuthError('invalid_request', 'Body is not valid JSON')
      }
      const out: Record<string, string> = {}
      if (typeof body === 'object' && body !== null) {
        for (const [k, v] of Object.entries(body)) if (typeof v === 'string') out[k] = v
      }
      return out
    }
    if (!type.includes('application/x-www-form-urlencoded')) {
      throw new OAuthError('invalid_request', 'Content-Type must be application/x-www-form-urlencoded')
    }
    const parsed = await c.req.parseBody()
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'string') out[k] = v
    return out
  }

  // ─── Registration ──────────────────────────────────────────────────────────

  app.post('/oauth/register', limitBody, async (c) => {
    if (!(await isAvailable())) return c.json(apiError('NOT_FOUND', 'Not found'), 404)
    // Only a registration that stores something counts: Claude registers anew on every connection and
    // gets the existing client back, which must not use up the hourly allowance of shared egress IPs.
    const blocked = limited(c, registerLimiter, clientIp(c), false)
    if (blocked !== null) return blocked
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return oauthError(c, new OAuthError('invalid_request', 'Body must be JSON'))
    }
    const parsed = registerBodySchema.safeParse(body)
    if (!parsed.success) {
      return oauthError(c, new OAuthError('invalid_request', 'client_name and 1-5 redirect_uris are required'))
    }
    try {
      const client = await service.registerClient(
        { name: parsed.data.client_name, redirectUris: parsed.data.redirect_uris },
        clientIp(c),
      )
      if (client.created) registerLimiter.recordRequest(clientIp(c))
      c.header('Cache-Control', 'no-store')
      return c.json(
        {
          client_id: client.clientId,
          client_name: client.name,
          redirect_uris: client.redirectUris,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          client_id_issued_at: Math.floor(Date.parse(client.createdAt) / 1000),
        },
        201,
      )
    } catch (err) {
      if (err instanceof OAuthError) return oauthError(c, err)
      throw err
    }
  })

  // ─── Token ─────────────────────────────────────────────────────────────────

  app.post('/oauth/token', limitBody, async (c) => {
    if (!(await isAvailable())) return c.json(apiError('NOT_FOUND', 'Not found'), 404)
    try {
      const form = await readForm(c)
      // Keyed by IP only: a key that includes the caller-supplied client_id lets one address dodge the
      // limit by inventing ids, and grows the limiter's map without bound.
      const blocked = limited(c, tokenLimiter, clientIp(c))
      if (blocked !== null) return blocked
      const parsed = tokenBodySchema.safeParse(form)
      if (!parsed.success) throw new OAuthError('invalid_request', 'Malformed token request')
      const body = parsed.data
      let tokens
      if (body.grant_type === 'authorization_code') tokens = await service.exchangeCode(body, clientIp(c))
      else if (body.grant_type === 'refresh_token') tokens = await service.refresh(body, clientIp(c))
      else throw new OAuthError('unsupported_grant_type', 'Only authorization_code and refresh_token are supported')
      c.header('Cache-Control', 'no-store')
      c.header('Pragma', 'no-cache')
      return c.json(tokens, 200)
    } catch (err) {
      if (err instanceof OAuthError) return oauthError(c, err)
      logger.error('OAuth token endpoint error', { error: err instanceof Error ? err.message : String(err) })
      return c.json({ error: 'temporarily_unavailable', error_description: 'Internal error' }, 503)
    }
  })

  // ─── Revocation ────────────────────────────────────────────────────────────

  app.post('/oauth/revoke', limitBody, async (c) => {
    if (!(await isAvailable())) return c.json(apiError('NOT_FOUND', 'Not found'), 404)
    const blocked = limited(c, revokeLimiter, clientIp(c))
    if (blocked !== null) return blocked
    try {
      const parsed = revokeBodySchema.safeParse(await readForm(c))
      if (parsed.success) await service.revokeToken(parsed.data.token, parsed.data.client_id)
    } catch (err) {
      // RFC 7009: a malformed request is answered the same way; nothing is revealed.
      if (!(err instanceof OAuthError)) logger.warn('OAuth revoke error', { error: err instanceof Error ? err.message : String(err) })
    }
    c.header('Cache-Control', 'no-store')
    return c.body(null, 200)
  })

  // ─── Consent page (session) ────────────────────────────────────────────────

  function requireSession(c: Context): SessionContext | Response {
    const session = c.get('session') as SessionContext | undefined
    if (session === undefined) return c.json(apiError('UNAUTHORIZED', 'Not authenticated'), 401)
    return session
  }

  app.get('/oauth/authorize/request', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    if (!(await isAvailable())) return c.json(apiError('NOT_FOUND', 'Not found'), 404)
    const parsed = authorizeParamsSchema.safeParse(c.req.query())
    if (!parsed.success) return c.json({ error: 'invalid_request', error_description: 'Missing or malformed parameters', redirectTo: null }, 400)
    const check = await service.describeAuthorization(parsed.data)
    if (!check.ok) {
      return c.json({ error: check.error, error_description: check.description, redirectTo: check.redirectTo }, 400)
    }
    return c.json({ ...check.view }, 200)
  })

  app.post('/oauth/authorize/decision', limitBody, async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    if (!(await isAvailable())) return c.json(apiError('NOT_FOUND', 'Not found'), 404)
    const origin = c.req.header('Origin')
    if (origin !== undefined && !isAllowedOrigin(origin, getAllowedOrigins())) {
      return c.json(apiError('FORBIDDEN', 'Origin not allowed'), 403)
    }
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json(apiError('VALIDATION_ERROR', 'Invalid JSON body'), 400)
    }
    const parsed = decisionBodySchema.safeParse(body)
    if (!parsed.success) return c.json(apiError('VALIDATION_ERROR', 'Missing or malformed parameters'), 400)
    try {
      return c.json(await service.decide(session.userId, parsed.data, clientIp(c)), 200)
    } catch (err) {
      if (err instanceof OAuthError) {
        return c.json({ error: err.code, error_description: err.message, redirectTo: null }, err.status as 400 | 401 | 503)
      }
      throw err
    }
  })

  // ─── Connected apps (session) ──────────────────────────────────────────────

  app.get('/oauth/grants', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    // `available` lets the settings page show the section only while OAuth is usable
    // (or while there still are grants to disconnect).
    return c.json({ grants: service.listGrantsForUser(session.userId), available: await isAvailable() }, 200)
  })

  app.delete('/oauth/grants/:grantId', async (c) => {
    const session = requireSession(c)
    if (session instanceof Response) return session
    const revoked = await service.revokeGrantForUser(session.userId, c.req.param('grantId'), clientIp(c))
    if (!revoked) return c.json(apiError('NOT_FOUND', 'Grant not found'), 404)
    return c.body(null, 204)
  })

  return app
}
