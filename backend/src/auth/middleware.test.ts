import { describe, it, expect, beforeEach } from 'vitest'
import { Hono } from 'hono'
import type { IAuthService, SessionContext } from './index.js'
import type { IUserRepository } from '../user/index.js'
import type { UserRecord } from '../user/index.js'
import { RateLimiter } from './ratelimit.js'
import {
  createAuthMiddleware,
  createCsrfMiddleware,
  createRateLimitMiddleware,
  createMustChangePasswordMiddleware,
  isPublicSharePath,
  isPublicOwnTracksPath,
} from './middleware.js'

// ─── Mock Factories ──────────────────────────────────────────────────────────

function createMockAuthService(overrides: Partial<IAuthService> = {}): IAuthService {
  return {
    login: async () => ({ token: 'tok', csrfToken: 'csrf', user: {} as never, expiresAt: '' }),
    logout: async () => {},
    validateSession: async () => null,
    getSessions: async () => [],
    invalidateSession: async () => {},
    invalidateOtherSessions: async () => {},
    invalidateAllSessions: async () => {},
    loginVerifiedUser: async () => ({ token: '', csrfToken: '', user: {} as never, expiresAt: '' }),
    generateCsrfToken: () => 'csrf-token',
    validateCsrfToken: () => true,
    ...overrides,
  }
}

function createMockUserRepository(overrides: Partial<IUserRepository> = {}): IUserRepository {
  return {
    findById: async () => null,
    findByUsername: async () => null,
    searchByUsernamePrefix: async () => [],
    findAll: async () => ({ items: [], total: 0, page: 1, pageSize: 100, totalPages: 1 }),
    save: async () => {},
    delete: async () => {},
    count: async () => 0,
    countByRole: async () => 0,
    ...overrides,
  }
}

function createMockUser(overrides: Partial<UserRecord> = {}): UserRecord {
  return {
    userId: 'user-1',
    username: 'testuser',
    passwordHash: 'hash',
    role: 'user',
    displayName: 'Test User',
    email: 'test@example.com',
    avatarUrl: '',
    avatarType: 'initials',
    avatarColor: '',
    avatarData: '',
    avatarDicebear: '',
    preferredLanguage: 'de',
    colorScheme: 'system',
    suspended: false,
    mustChangePassword: false,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  }
}

const validSession: SessionContext = {
  userId: 'user-1',
  username: 'testuser',
  role: 'user',
  sessionId: 'session-1',
}

// ─── Auth Middleware Tests ───────────────────────────────────────────────────

describe('createAuthMiddleware', () => {
  it('should skip validation for POST /api/v1/auth/login', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.post('/api/v1/auth/login', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/login', { method: 'POST' })
    expect(res.status).toBe(200)
  })

  it('should return 401 when Authorization header is missing', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults')
    expect(res.status).toBe(401)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('UNAUTHORIZED')
  })

  it('should return 401 when Authorization header is not Bearer format', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Basic abc123' },
    })
    expect(res.status).toBe(401)
  })

  it('should return 401 when token is empty after Bearer', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer ' },
    })
    expect(res.status).toBe(401)
  })

  it('should return 401 when session is invalid/expired', async () => {
    const authService = createMockAuthService({
      validateSession: async () => null,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer invalid-token' },
    })
    expect(res.status).toBe(401)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('SESSION_EXPIRED')
  })

  it('should set session context and call next on valid token', async () => {
    const authService = createMockAuthService({
      validateSession: async () => validSession,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => {
      const session = c.get('session' as never)
      return c.json({ session })
    })

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer valid-token-123' },
    })
    expect(res.status).toBe(200)
    const body = await res.json() as { session: SessionContext }
    expect(body.session).toEqual(validSession)
  })

  it('should reject a ?token= query param on any route', async () => {
    // Regression test: the query-param fallback (originally scoped to the raw
    // file content endpoint for <img src="...">) is gone now that the same
    // requests authenticate via the HttpOnly session cookie instead.
    const authService = createMockAuthService({
      validateSession: async () => validSession,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults/:vaultId/files', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults/vault-1/files?path=img.png&raw=true&token=valid-token-123')
    expect(res.status).toBe(401)
  })

  it('should accept the session token from the session cookie', async () => {
    const authService = createMockAuthService({
      validateSession: async () => validSession,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults/:vaultId/files', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults/vault-1/files?path=img.png&raw=true', {
      headers: { Cookie: 'slatebase_session=valid-token-123' },
    })
    expect(res.status).toBe(200)
  })

  it('prefers the Authorization header over the session cookie when both are present', async () => {
    let receivedToken: string | undefined
    const authService = createMockAuthService({
      validateSession: async (token) => {
        receivedToken = token
        return validSession
      },
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: {
        Authorization: 'Bearer header-token',
        Cookie: 'slatebase_session=cookie-token',
      },
    })
    expect(res.status).toBe(200)
    expect(receivedToken).toBe('header-token')
  })
})

// ─── CSRF Middleware Tests ───────────────────────────────────────────────────

describe('createCsrfMiddleware', () => {
  it('should skip CSRF check for GET requests', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should skip CSRF check for HEAD requests', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    // Hono automatically handles HEAD for GET routes
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      method: 'HEAD',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should skip CSRF check for OPTIONS requests', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    app.on('OPTIONS', '/api/v1/vaults', (c) => c.body(null, 204))

    const res = await app.request('/api/v1/vaults', {
      method: 'OPTIONS',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(204)
  })

  it('should skip CSRF check for login endpoint', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createCsrfMiddleware(authService))
    app.post('/api/v1/auth/login', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/login', { method: 'POST' })
    expect(res.status).toBe(200)
  })

  it('should return 403 when CSRF token header is missing on POST', async () => {
    const authService = createMockAuthService()
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    app.post('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(403)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('CSRF_INVALID')
  })

  it('should return 403 when CSRF token is invalid', async () => {
    const authService = createMockAuthService({
      validateCsrfToken: () => false,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    app.delete('/api/v1/vaults/abc', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults/abc', {
      method: 'DELETE',
      headers: {
        Authorization: 'Bearer valid-token',
        'X-CSRF-Token': 'wrong-token',
      },
    })
    expect(res.status).toBe(403)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('CSRF_INVALID')
  })

  it('should pass through when CSRF token is valid', async () => {
    const authService = createMockAuthService({
      validateCsrfToken: () => true,
    })
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(authService))
    app.put('/api/v1/users/me', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/users/me', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer valid-token',
        'X-CSRF-Token': 'valid-csrf-token',
      },
    })
    expect(res.status).toBe(200)
  })

  it('should return 403 when CSRF token header is missing on PATCH', async () => {
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(createMockAuthService()))
    app.patch('/api/v1/vaults/abc', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults/abc', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(403)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('CSRF_INVALID')
  })

  it('should return 403 when CSRF token is invalid on PATCH', async () => {
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(createMockAuthService({ validateCsrfToken: () => false })))
    app.patch('/api/v1/users/me/ui-settings', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/users/me/ui-settings', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer valid-token', 'X-CSRF-Token': 'wrong-token' },
    })
    expect(res.status).toBe(403)
  })

  it('should pass PATCH through when CSRF token is valid', async () => {
    const app = new Hono()
    app.use('*', createAuthMiddleware(createMockAuthService({ validateSession: async () => validSession })))
    app.use('*', createCsrfMiddleware(createMockAuthService({ validateCsrfToken: () => true })))
    app.patch('/api/v1/vaults/abc', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults/abc', {
      method: 'PATCH',
      headers: { Authorization: 'Bearer valid-token', 'X-CSRF-Token': 'valid-csrf-token' },
    })
    expect(res.status).toBe(200)
  })
})

// ─── Rate-Limit Middleware Tests ─────────────────────────────────────────────

describe('createRateLimitMiddleware', () => {
  let rateLimiter: RateLimiter

  beforeEach(() => {
    rateLimiter = new RateLimiter()
  })

  it('should skip rate limiting for non-login endpoints', async () => {
    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults')
    expect(res.status).toBe(200)
  })

  it('should allow login when not rate-limited', async () => {
    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'testuser', password: 'password123' }),
    })
    expect(res.status).toBe(200)
  })

  it('should return 429 when username is blocked', async () => {
    // Pre-block the username:ip composite key (tests use default IP '0.0.0.0')
    for (let i = 0; i < 5; i++) {
      rateLimiter.recordFailedAttempt('blocked-user:0.0.0.0')
    }

    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'blocked-user', password: 'password123' }),
    })
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    const body = await res.json() as { code: string }
    expect(body.code).toBe('RATE_LIMITED')
  })

  it('should record failed attempt after 401 response', async () => {
    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => {
      return c.json({ code: 'INVALID_CREDENTIALS', message: 'Invalid', timestamp: new Date().toISOString() }, 401)
    })

    // Make 5 failed attempts
    for (let i = 0; i < 5; i++) {
      await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'fail-user', password: 'wrong' }),
      })
    }

    // 6th attempt should be blocked
    const res = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'fail-user', password: 'wrong' }),
    })
    expect(res.status).toBe(429)
  })

  it('should record failed attempt after 403 (suspended) response', async () => {
    // authenticate() runs a full argon2 verify before the suspended check and
    // then returns 403, so an uncounted 403 would allow unlimited expensive
    // hashes against a known-suspended username.
    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => {
      return c.json({ code: 'ACCOUNT_SUSPENDED', message: 'Account is suspended', timestamp: new Date().toISOString() }, 403)
    })

    for (let i = 0; i < 5; i++) {
      await app.request('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'suspended-user', password: 'wrong' }),
      })
    }

    // 6th attempt is blocked, so the argon2 verify is never reached again.
    const res = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'suspended-user', password: 'wrong' }),
    })
    expect(res.status).toBe(429)
  })

  it('should reset rate limit on successful login', async () => {
    // Record some failed attempts with composite key (username:ip)
    rateLimiter.recordFailedAttempt('reset-user:0.0.0.0')
    rateLimiter.recordFailedAttempt('reset-user:0.0.0.0')

    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => c.json({ token: 'abc' }, 200))

    await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'reset-user', password: 'correct' }),
    })

    // After successful login, rate limit should be reset for the composite key
    const result = rateLimiter.checkRateLimit('reset-user:0.0.0.0')
    expect(result.allowed).toBe(true)
  })

  it('should pass through when body has no username', async () => {
    const app = new Hono()
    app.use('*', createRateLimitMiddleware(rateLimiter))
    app.post('/api/v1/auth/login', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'password123' }),
    })
    expect(res.status).toBe(200)
  })

  it('should not block a user from a different IP (account lockout protection)', async () => {
    // Attacker from IP 10.0.0.1 blocks their own key
    for (let i = 0; i < 5; i++) {
      rateLimiter.recordFailedAttempt('victim-user:10.0.0.1')
    }
    // Verify attacker's key is blocked
    expect(rateLimiter.checkRateLimit('victim-user:10.0.0.1').allowed).toBe(false)

    // Legitimate user from IP 192.168.1.5 should still be allowed
    const result = rateLimiter.checkRateLimit('victim-user:192.168.1.5')
    expect(result.allowed).toBe(true)
  })
})

// ─── Must-Change-Password Middleware Tests ───────────────────────────────────

describe('createMustChangePasswordMiddleware', () => {
  it('should pass through when no session is set', async () => {
    const userRepo = createMockUserRepository()
    const app = new Hono()
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults')
    expect(res.status).toBe(200)
  })

  it('should allow password change endpoint when mustChangePassword is true', async () => {
    const user = createMockUser({ mustChangePassword: true })
    const userRepo = createMockUserRepository({
      findById: async () => user,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.put('/api/v1/users/me/password', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/users/me/password', {
      method: 'PUT',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should allow logout when mustChangePassword is true', async () => {
    const user = createMockUser({ mustChangePassword: true })
    const userRepo = createMockUserRepository({
      findById: async () => user,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.post('/api/v1/auth/logout', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should allow the session probe when mustChangePassword is true', async () => {
    // Otherwise a reload while mustChangePassword is set gets a 403 instead of
    // session info, and the frontend can't tell "not logged in" apart from
    // "must change password".
    const user = createMockUser({ mustChangePassword: true })
    const userRepo = createMockUserRepository({
      findById: async () => user,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.get('/api/v1/auth/session', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/auth/session', {
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should return 403 for other endpoints when mustChangePassword is true', async () => {
    const user = createMockUser({ mustChangePassword: true })
    const userRepo = createMockUserRepository({
      findById: async () => user,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(403)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('PASSWORD_CHANGE_REQUIRED')
  })

  it('should pass through when mustChangePassword is false', async () => {
    const user = createMockUser({ mustChangePassword: false })
    const userRepo = createMockUserRepository({
      findById: async () => user,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(200)
  })

  it('should return 401 when user is not found', async () => {
    const userRepo = createMockUserRepository({
      findById: async () => null,
    })
    const authService = createMockAuthService({ validateSession: async () => validSession })

    const app = new Hono()
    app.use('*', createAuthMiddleware(authService))
    app.use('*', createMustChangePasswordMiddleware(userRepo))
    app.get('/api/v1/vaults', (c) => c.json({ ok: true }))

    const res = await app.request('/api/v1/vaults', {
      headers: { Authorization: 'Bearer valid-token' },
    })
    expect(res.status).toBe(401)
    const body = await res.json() as { code: string }
    expect(body.code).toBe('UNAUTHORIZED')
  })
})

// ─── Public share bypass ─────────────────────────────────────────────────────

describe('isPublicSharePath', () => {
  it.each([
    ['GET', '/api/v1/public/s/abcDEF_-123'],
    ['GET', '/api/v1/public/s/abcDEF_-123/asset'],
    ['POST', '/api/v1/public/s/abcDEF_-123/unlock'],
  ])('allows %s %s', (method, path) => {
    expect(isPublicSharePath(method, path)).toBe(true)
  })

  it.each([
    ['POST', '/api/v1/public/s/abc'],
    ['POST', '/api/v1/public/s/abc/asset'],
    ['PUT', '/api/v1/public/s/abc'],
    ['DELETE', '/api/v1/public/s/abc'],
    ['GET', '/api/v1/public/s/'],
    ['GET', '/api/v1/public/s'],
    ['GET', '/api/v1/public/s/../vaults'],
    ['GET', '/api/v1/public/s/abc/../../vaults'],
    ['GET', '/api/v1/public/s/abc/other'],
    ['GET', '/api/v1/public/s/abc/asset/extra'],
    ['GET', '/api/v1/public/s/abc%2F..%2Fvaults'],
    ['GET', '/api/v1/public/s/ab.c'],
    ['GET', '/api/v1/public-s/abc'],
    ['GET', '/api/v1/public/x/abc'],
    ['GET', '/api/v1/vaults/v1/public-shares'],
    ['GET', '/x/api/v1/public/s/abc'],
  ])('rejects %s %s', (method, path) => {
    expect(isPublicSharePath(method, path)).toBe(false)
  })

  it('lets the auth and CSRF middleware pass public routes without a session, and nothing else', async () => {
    const app = new Hono()
    const authService = createMockAuthService()
    app.use('/api/v1/*', createAuthMiddleware(authService))
    app.use('/api/v1/*', createCsrfMiddleware(authService))
    app.all('/api/v1/*', (c) => c.text('ok'))

    expect((await app.request('/api/v1/public/s/abc')).status).toBe(200)
    expect((await app.request('/api/v1/public/s/abc/asset?ref=x')).status).toBe(200)
    expect((await app.request('/api/v1/public/s/abc/unlock', { method: 'POST' })).status).toBe(200)

    expect((await app.request('/api/v1/vaults')).status).toBe(401)
    expect((await app.request('/api/v1/public/s/abc', { method: 'POST' })).status).toBe(401)
    expect((await app.request('/api/v1/public/s/abc', { method: 'DELETE' })).status).toBe(401)
    expect((await app.request('/api/v1/public/other')).status).toBe(401)
  })
})

describe('isPublicOwnTracksPath', () => {
  it('allows only POST to a 12-hex vault id', () => {
    expect(isPublicOwnTracksPath('POST', '/api/v1/owntracks/0123456789ab')).toBe(true)
    expect(isPublicOwnTracksPath('POST', '/api/v1/owntracks/3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b')).toBe(true)
    for (const [method, path] of [
      ['GET', '/api/v1/owntracks/0123456789ab'],
      ['PUT', '/api/v1/owntracks/0123456789ab'],
      ['POST', '/api/v1/owntracks/0123456789a'],
      ['POST', '/api/v1/owntracks/0123456789ABC'],
      ['POST', '/api/v1/owntracks/0123456789ab/x'],
      ['POST', '/api/v1/owntracks/token'],
      ['POST', '/api/v1/owntracks/places'],
      ['POST', '/api/v1/owntracks/3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b/x'],
      ['POST', '/api/v1/owntracks/../vaults'],
      ['POST', '/api/v1/owntracks/'],
      ['POST', '/api/v1/vaults/0123456789ab/owntracks/token'],
    ] as const) {
      expect(isPublicOwnTracksPath(method, path)).toBe(false)
    }
  })

  it('passes auth and CSRF without a session for the phone endpoint only', async () => {
    const app = new Hono()
    const authService = createMockAuthService()
    app.use('/api/v1/*', createAuthMiddleware(authService))
    app.use('/api/v1/*', createCsrfMiddleware(authService))
    app.all('/api/v1/*', (c) => c.text('ok'))
    expect((await app.request('/api/v1/owntracks/0123456789ab', { method: 'POST' })).status).toBe(200)
    expect((await app.request('/api/v1/vaults/0123456789ab/owntracks/token', { method: 'POST' })).status).toBe(401)
  })
})
