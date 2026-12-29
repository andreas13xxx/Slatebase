/**
 * Authentication and authorization middleware for Hono.
 * Provides session validation, CSRF protection, rate limiting, and password-change enforcement.
 */

import type { Context, Next } from 'hono'
import { getCookie } from 'hono/cookie'
import type { IAuthService, SessionContext } from './index.js'
import type { RateLimiter } from './ratelimit.js'
import type { IUserRepository } from '../user/index.js'
import { SESSION_COOKIE_NAME } from './cookies.js'

// ─── Constants ───────────────────────────────────────────────────────────────

/** The login endpoint path that bypasses auth middleware. */
const LOGIN_PATH = '/api/v1/auth/login'

/** The MCP transport endpoint path that uses its own Bearer token auth. */
const MCP_TRANSPORT_PATH = '/api/v1/mcp'

/** The version endpoint path (public, no auth required). */
const VERSION_PATH = '/api/v1/version'

/** The password change endpoint path allowed during mustChangePassword. */
const PASSWORD_CHANGE_PATH = '/api/v1/users/me/password'

/** The session-probe endpoint path allowed during mustChangePassword. */
const SESSION_PATH = '/api/v1/auth/session'

/**
 * Public share reader routes: `/api/v1/public/s/<token>` plus the `unlock` and `asset` sub-routes.
 * Matched strictly (token = base64url characters only, no dot segments), so this bypass cannot be
 * widened by crafting a path such as `/api/v1/public/s/../vaults`.
 */
const PUBLIC_SHARE_PATH = /^\/api\/v1\/public\/s\/[A-Za-z0-9_-]+(?:\/(?:unlock|asset))?$/

/**
 * True for the unauthenticated public share reader routes. Only GET and POST are public, and
 * only `unlock` accepts POST. These requests carry no session, so no CSRF token either: they
 * change no session state and the unlock cookie is scoped to a single link.
 */
export function isPublicSharePath(method: string, path: string): boolean {
  if (!PUBLIC_SHARE_PATH.test(path)) return false
  if (method === 'GET') return true
  return method === 'POST' && path.endsWith('/unlock')
}

/**
 * The OwnTracks phone endpoint: `POST /api/v1/owntracks/<user id>` (old addresses: `<12 hex vault id>`). The phone app has no
 * session; the route checks the user's token itself (Basic or Bearer), locks out an IP after
 * repeated failures and limits each user. Matched strictly, so the bypass cannot be widened.
 */
const PUBLIC_OWNTRACKS_PATH = /^\/api\/v1\/owntracks\/(?:[0-9a-f]{12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/

export function isPublicOwnTracksPath(method: string, path: string): boolean {
  return method === 'POST' && PUBLIC_OWNTRACKS_PATH.test(path)
}

/**
 * Unauthenticated account endpoints: the login-page capability probe, passkey login,
 * mailed-link flows (password reset, address confirmation). They carry no session and
 * therefore no CSRF token; each protects itself (single-use tokens, `Origin` check for
 * passkeys, per-IP rate limits).
 */
const PUBLIC_AUTH_POST_PATHS = new Set([
  '/api/v1/auth/passkey/login/options',
  '/api/v1/auth/passkey/login/verify',
  '/api/v1/auth/password-reset/request',
  '/api/v1/auth/password-reset/confirm',
  '/api/v1/auth/email/verify',
  // MCP OAuth: called by the MCP client itself (Claude), never by a browser session.
  // Each route has its own rate limit; the credentials are the PKCE code, the refresh token
  // or nothing at all (registration).
  '/api/v1/oauth/register',
  '/api/v1/oauth/token',
  '/api/v1/oauth/revoke',
])

export function isPublicAuthPath(method: string, path: string): boolean {
  if (method === 'GET') return path === '/api/v1/auth/capabilities'
  return method === 'POST' && PUBLIC_AUTH_POST_PATHS.has(path)
}

/** HTTP methods that require CSRF validation. */
const CSRF_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Creates a JSON error response in the standard API error format.
 */
function createErrorResponse(c: Context, status: number, code: string, message: string): Response {
  return c.json(
    {
      code,
      message,
      timestamp: new Date().toISOString(),
    },
    status as 401 | 403 | 429,
  )
}

/**
 * Extracts the session token from the Authorization header, falling back to
 * the HttpOnly session cookie. The header path stays for external API
 * clients (and MCP-adjacent tooling) that can't rely on a browser cookie jar;
 * the cookie path is what browser requests (including `<img src="...">`,
 * which can't set an Authorization header) authenticate with.
 * Returns null if no token is found.
 */
export function extractBearerToken(c: Context): string | null {
  const authHeader = c.req.header('Authorization')
  if (authHeader !== undefined && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    if (token.length > 0) {
      return token
    }
  }

  const cookieToken = getCookie(c, SESSION_COOKIE_NAME)
  if (cookieToken !== undefined && cookieToken.length > 0) {
    return cookieToken
  }

  return null
}

// ─── Auth Middleware ─────────────────────────────────────────────────────────

/**
 * Hono middleware that validates the session token from the Authorization header.
 * Sets `c.set('session', sessionContext)` on success.
 * Returns 401 on missing/invalid/expired token.
 * Skips validation for the login endpoint (POST /api/v1/auth/login).
 *
 * @param authService - The authentication service for session validation.
 * @returns A Hono middleware function.
 */
export function createAuthMiddleware(
  authService: IAuthService,
): (c: Context, next: Next) => Promise<Response | void> {
  return async (c: Context, next: Next): Promise<Response | void> => {
    // Skip auth for the login endpoint
    if (c.req.method === 'POST' && c.req.path === LOGIN_PATH) {
      return next()
    }

    // Skip session auth for the MCP transport endpoint (uses its own Bearer token auth)
    // But NOT for /api/v1/mcp/tokens (which needs session auth)
    if (c.req.path === MCP_TRANSPORT_PATH) {
      return next()
    }

    // Skip auth for the public version endpoint
    if (c.req.method === 'GET' && c.req.path === VERSION_PATH) {
      return next()
    }

    // Skip auth for public share links (the link token is the credential; see isPublicSharePath)
    if (isPublicSharePath(c.req.method, c.req.path)) {
      return next()
    }

    // Skip auth for the OwnTracks phone endpoint (the vault token is the credential; see isPublicOwnTracksPath)
    if (isPublicOwnTracksPath(c.req.method, c.req.path)) {
      return next()
    }

    // Skip auth for the unauthenticated account endpoints (see isPublicAuthPath)
    if (isPublicAuthPath(c.req.method, c.req.path)) {
      return next()
    }

    const token = extractBearerToken(c)
    if (token === null) {
      return createErrorResponse(c, 401, 'UNAUTHORIZED', 'Missing or invalid authorization token')
    }

    const sessionContext = await authService.validateSession(token)
    if (sessionContext === null) {
      return createErrorResponse(c, 401, 'SESSION_EXPIRED', 'Session is invalid or expired')
    }

    c.set('session', sessionContext)
    return next()
  }
}

// ─── CSRF Middleware ─────────────────────────────────────────────────────────

/**
 * Hono middleware that validates the CSRF token for state-changing requests.
 * Checks the `X-CSRF-Token` header against the session's CSRF token.
 * Only applies to POST, PUT, PATCH, DELETE methods.
 * Skips for GET, HEAD, OPTIONS methods.
 * Returns 403 on missing/invalid CSRF token.
 *
 * @param authService - The authentication service for CSRF token validation.
 * @returns A Hono middleware function.
 */
export function createCsrfMiddleware(
  authService: IAuthService,
): (c: Context, next: Next) => Promise<Response | void> {
  return async (c: Context, next: Next): Promise<Response | void> => {
    // Skip CSRF check for safe methods
    if (!CSRF_METHODS.has(c.req.method)) {
      return next()
    }

    // Skip CSRF for login endpoint (no session yet)
    if (c.req.method === 'POST' && c.req.path === LOGIN_PATH) {
      return next()
    }

    // Skip CSRF for MCP transport endpoint (uses its own auth)
    if (c.req.path === MCP_TRANSPORT_PATH) {
      return next()
    }

    // Skip CSRF for the public share unlock (no session; see isPublicSharePath)
    if (isPublicSharePath(c.req.method, c.req.path)) {
      return next()
    }

    // Skip CSRF for the OwnTracks phone endpoint (no session; see isPublicOwnTracksPath)
    if (isPublicOwnTracksPath(c.req.method, c.req.path)) {
      return next()
    }

    // Skip CSRF for the unauthenticated account endpoints (no session; see isPublicAuthPath)
    if (isPublicAuthPath(c.req.method, c.req.path)) {
      return next()
    }

    const session = c.get('session') as SessionContext | undefined
    if (session === undefined) {
      return createErrorResponse(c, 403, 'CSRF_INVALID', 'Missing session context')
    }

    const csrfToken = c.req.header('X-CSRF-Token')
    if (csrfToken === undefined) {
      return createErrorResponse(c, 403, 'CSRF_INVALID', 'Missing CSRF token')
    }

    const isValid = authService.validateCsrfToken(session.sessionId, csrfToken)
    if (!isValid) {
      return createErrorResponse(c, 403, 'CSRF_INVALID', 'Invalid CSRF token')
    }

    return next()
  }
}

// ─── Rate-Limit Middleware ───────────────────────────────────────────────────

/**
 * Hono middleware that applies rate limiting to the login endpoint.
 * Uses a composite key of username:ip to prevent account lockout attacks.
 * Checks the rate limit before processing login and records failed attempts afterward.
 * Returns 429 with `Retry-After` header when the key is blocked.
 *
 * @param rateLimiter - The rate limiter instance for tracking login attempts.
 * @returns A Hono middleware function.
 */
export function createRateLimitMiddleware(
  rateLimiter: RateLimiter,
): (c: Context, next: Next) => Promise<Response | void> {
  return async (c: Context, next: Next): Promise<Response | void> => {
    // Only apply to login endpoint
    if (!(c.req.method === 'POST' && c.req.path === LOGIN_PATH)) {
      return next()
    }

    // Clone the request body to read the username without consuming it
    let username: string | undefined
    try {
      const body: unknown = await c.req.json()
      if (body !== null && typeof body === 'object' && 'username' in body) {
        const bodyObj = body as { username: unknown }
        if (typeof bodyObj.username === 'string') {
          username = bodyObj.username
        }
      }
    } catch {
      // If body parsing fails, let the request through — the controller will handle validation
      return next()
    }

    if (username === undefined || username.length === 0) {
      // No username to rate-limit against — let the controller handle validation
      return next()
    }

    // Build composite key: username + client IP to prevent account lockout attacks.
    // An attacker from one IP cannot lock out a legitimate user from a different IP.
    const clientIp = (c.get('clientIp') as string | undefined) ?? '0.0.0.0'
    const rateLimitKey = `${username}:${clientIp}`

    // Check if the key is currently rate-limited
    const result = rateLimiter.checkRateLimit(rateLimitKey)
    if (!result.allowed) {
      const retryAfter = result.retryAfter ?? 900
      c.header('Retry-After', String(retryAfter))
      return createErrorResponse(c, 429, 'RATE_LIMITED', `Too many login attempts. Retry after ${String(retryAfter)} seconds`)
    }

    // Process the request
    await next()

    // After the request, check if login failed and record the attempt.
    // Both 401 (bad credentials) and 403 (suspended account) are counted:
    // authenticate() runs a full argon2 verify BEFORE the suspended check, so an
    // uncounted 403 would let an attacker spend unlimited expensive hashes against
    // a known-suspended username (CPU-exhaustion DoS).
    if (c.res.status === 401 || c.res.status === 403) {
      rateLimiter.recordFailedAttempt(rateLimitKey)
    } else if (c.res.status >= 200 && c.res.status < 300) {
      // Successful login — reset rate limit for this key
      rateLimiter.reset(rateLimitKey)
    }
  }
}

// ─── Must-Change-Password Middleware ─────────────────────────────────────────

/**
 * Hono middleware that enforces password change for users flagged with `mustChangePassword`.
 * If the user must change their password, all requests are rejected with 403 except
 * `PUT /api/v1/users/me/password` (the password change endpoint).
 * Looks up the user record via the user repository to check the `mustChangePassword` flag.
 *
 * @param userRepository - The user repository for looking up user records.
 * @returns A Hono middleware function.
 */
export function createMustChangePasswordMiddleware(
  userRepository: IUserRepository,
): (c: Context, next: Next) => Promise<Response | void> {
  return async (c: Context, next: Next): Promise<Response | void> => {
    const session = c.get('session') as SessionContext | undefined
    if (session === undefined) {
      // No session — let other middleware handle it
      return next()
    }

    // Allow the password change endpoint through
    if (c.req.method === 'PUT' && c.req.path === PASSWORD_CHANGE_PATH) {
      return next()
    }

    // Skip for MCP transport endpoint (uses its own auth)
    if (c.req.path === MCP_TRANSPORT_PATH) {
      return next()
    }

    // Also allow logout so the user can log out if they choose
    if (c.req.method === 'POST' && c.req.path === '/api/v1/auth/logout') {
      return next()
    }

    // Allow the session probe through — otherwise a page reload while
    // mustChangePassword is set gets a 403 instead of session info, and the
    // frontend can't tell "not logged in" apart from "must change password".
    if (c.req.method === 'GET' && c.req.path === SESSION_PATH) {
      return next()
    }

    // Look up the user to check mustChangePassword flag
    const user = await userRepository.findById(session.userId)
    if (user === null) {
      return createErrorResponse(c, 401, 'UNAUTHORIZED', 'User not found')
    }

    if (user.mustChangePassword) {
      return createErrorResponse(
        c,
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'You must change your password before performing other actions',
      )
    }

    return next()
  }
}
