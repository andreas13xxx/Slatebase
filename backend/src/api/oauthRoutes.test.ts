import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthorizationCodeStore } from '../oauth/code-store.js'
import { buildOAuthUrls, createOAuthAvailability, resolveOAuthIssuer } from '../oauth/issuer.js'
import { OAuthService } from '../oauth/oauth-service.js'
import { OAuthStore } from '../oauth/oauth-store.js'
import { SlidingWindowRateLimiter } from '../shared/sliding-window-rate-limiter.js'
import { isPublicAuthPath } from '../auth/middleware.js'
import { createOAuthMetadataRoutes } from './oauthMetadataRoutes.js'
import { createOAuthRoutes } from './oauthRoutes.js'

const ISSUER = 'https://slate.example.org'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

function form(values: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values).toString(),
  }
}

function json(body: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
}

describe('issuer resolution', () => {
  const allowed = ['https://slate.example.org', 'http://localhost:5173']

  it('accepts an allowed secure origin and normalizes it', () => {
    expect(resolveOAuthIssuer('https://slate.example.org/', allowed)).toBe(ISSUER)
    expect(resolveOAuthIssuer('http://localhost:5173', allowed)).toBe('http://localhost:5173')
  })

  it('rejects empty, foreign, insecure and malformed values', () => {
    expect(resolveOAuthIssuer('', allowed)).toBeNull()
    expect(resolveOAuthIssuer('https://evil.example.com', allowed)).toBeNull()
    expect(resolveOAuthIssuer('http://slate.example.org', ['http://slate.example.org'])).toBeNull()
    expect(resolveOAuthIssuer('nonsense', allowed)).toBeNull()
  })

  it('is only available with both features on and a valid issuer', async () => {
    const make = (mcp: boolean, oauth: boolean, issuer: string) =>
      createOAuthAvailability({
        featureToggleService: { isEnabled: (n: string) => (n === 'mcp' ? mcp : n === 'mcp-oauth' ? oauth : false) },
        settings: { get: async () => ({ oauthIssuerUrl: issuer }) as never },
        getAllowedOrigins: () => allowed,
      })
    expect(await make(true, true, ISSUER)()).not.toBeNull()
    expect(await make(false, true, ISSUER)()).toBeNull()
    expect(await make(true, false, ISSUER)()).toBeNull()
    expect(await make(true, true, '')()).toBeNull()
  })
})

describe('OAuth metadata routes', () => {
  const urls = buildOAuthUrls(ISSUER)
  const app = (available: boolean) => createOAuthMetadataRoutes({ getUrls: async () => (available ? urls : null) })

  it('serves protected-resource metadata at both paths', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/api/v1/mcp']) {
      const res = await app(true).request(path)
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({
        resource: `${ISSUER}/api/v1/mcp`,
        authorization_servers: [ISSUER],
        scopes_supported: expect.arrayContaining(['mcp:read', 'mcp:write', 'offline_access']),
      })
    }
  })

  it('serves authorization-server metadata with PKCE and public-client settings', async () => {
    const res = await app(true).request('/.well-known/oauth-authorization-server')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/connect`,
      token_endpoint: `${ISSUER}/api/v1/oauth/token`,
      registration_endpoint: `${ISSUER}/api/v1/oauth/register`,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
    })
  })

  it('answers 404 while OAuth is unavailable', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server']) {
      expect((await app(false).request(path)).status).toBe(404)
    }
  })
})

describe('public OAuth paths', () => {
  it('bypasses session auth only for register, token and revoke (POST)', () => {
    for (const p of ['register', 'token', 'revoke']) expect(isPublicAuthPath('POST', `/api/v1/oauth/${p}`)).toBe(true)
    expect(isPublicAuthPath('GET', '/api/v1/oauth/token')).toBe(false)
    expect(isPublicAuthPath('POST', '/api/v1/oauth/authorize/decision')).toBe(false)
    expect(isPublicAuthPath('GET', '/api/v1/oauth/grants')).toBe(false)
    expect(isPublicAuthPath('DELETE', '/api/v1/oauth/grants/x')).toBe(false)
  })
})

type TestEnv = { Variables: { session: unknown; clientIp: string } }

describe('OAuth routes', () => {
  let dir: string
  let available: boolean
  let app: Hono<TestEnv>
  let userId: string | null

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'slatebase-oauth-routes-'))
    available = true
    userId = 'u1'
    const store = new OAuthStore(dir, logger)
    await store.load()
    const service = new OAuthService({
      store,
      codes: new AuthorizationCodeStore(),
      logger,
      getUrls: async () => (available ? buildOAuthUrls(ISSUER) : null),
    })
    const routes = createOAuthRoutes({
      service,
      logger,
      isAvailable: async () => available,
      // Configured with a trailing slash on purpose: the browser's Origin header never has one.
      getAllowedOrigins: () => [`${ISSUER}/`],
      registerLimiter: new SlidingWindowRateLimiter(3, 60_000),
      tokenLimiter: new SlidingWindowRateLimiter(5, 60_000),
      revokeLimiter: new SlidingWindowRateLimiter(60, 60_000),
    })
    app = new Hono<TestEnv>()
    app.use('*', async (c, next) => {
      if (userId !== null) c.set('session', { userId, role: 'user', sessionId: 's1' })
      c.set('clientIp', '10.0.0.1')
      await next()
    })
    app.route('/api/v1', routes)
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function register(): Promise<string> {
    const res = await app.request('/api/v1/oauth/register', json({ client_name: 'Claude', redirect_uris: [REDIRECT] }))
    return ((await res.json()) as { client_id: string }).client_id
  }

  it('registers a public client (201, no secret) and returns the same client again', async () => {
    const res = await app.request('/api/v1/oauth/register', json({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }))
    expect(res.status).toBe(201)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    const body = (await res.json()) as Record<string, unknown>
    expect(body).toMatchObject({ client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' })
    expect(body['client_secret']).toBeUndefined()
    expect(await register()).toBe(body['client_id'])
  })

  it('registers an app that sends no client_name under a neutral name', async () => {
    const res = await app.request('/api/v1/oauth/register', json({ redirect_uris: [REDIRECT] }))
    expect(res.status).toBe(201)
    expect(await res.json()).toMatchObject({ client_name: 'MCP client' })
  })

  it('rejects bad registrations with an OAuth error body', async () => {
    const bad = await app.request('/api/v1/oauth/register', json({ client_name: 'X', redirect_uris: ['http://evil.example.com/cb'] }))
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ error: 'invalid_redirect_uri' })
    const missing = await app.request('/api/v1/oauth/register', json({ client_name: 'X' }))
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ error: 'invalid_request' })
  })

  it('rate-limits registration per IP, counting only registrations that store a new client', async () => {
    // The same registration over and over returns the existing client and never uses up the allowance.
    for (let i = 0; i < 6; i++) expect((await app.request('/api/v1/oauth/register', json({ client_name: 'Claude', redirect_uris: [REDIRECT] }))).status).toBe(201)
    for (const name of ['A', 'B']) await app.request('/api/v1/oauth/register', json({ client_name: name, redirect_uris: [REDIRECT] }))
    const res = await app.request('/api/v1/oauth/register', json({ client_name: 'C', redirect_uris: [REDIRECT] }))
    expect(res.status).toBe(429) // 'Claude', 'A', 'B' = 3 stored
    expect(res.headers.get('Retry-After')).toBeTruthy()
  })

  it('answers 400 invalid_request, not 503, for a malformed JSON body at the token endpoint', async () => {
    const res = await app.request('/api/v1/oauth/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' })
    expect(res.status).toBe(400)
    expect(await res.json()).toMatchObject({ error: 'invalid_request' })
  })

  it('limits the token endpoint per IP, whatever client_id is claimed', async () => {
    for (let i = 0; i < 5; i++) await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: 'slr_x', client_id: `c${i}` }))
    expect((await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: 'slr_x', client_id: 'brand-new' }))).status).toBe(429)
  })

  it('rejects an oversized body', async () => {
    const res = await app.request('/api/v1/oauth/register', json({ client_name: 'x'.repeat(20_000), redirect_uris: [REDIRECT] }))
    expect(res.status).toBe(413)
  })

  it('is 404 while OAuth is unavailable', async () => {
    available = false
    expect((await app.request('/api/v1/oauth/register', json({ client_name: 'Claude', redirect_uris: [REDIRECT] }))).status).toBe(404)
    expect((await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token' }))).status).toBe(404)
  })

  it('runs the full flow: consent request → decision → token (form) → refresh → revoke', async () => {
    const clientId = await register()
    const { verifier, challenge } = pkce()
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp:read mcp:write',
      state: 's1',
    })

    const view = await app.request(`/api/v1/oauth/authorize/request?${query}`)
    expect(view.status).toBe(200)
    expect(await view.json()).toMatchObject({ clientName: 'Claude', redirectHost: 'claude.ai', requestedScope: ['mcp:read', 'mcp:write'] })

    const decision = await app.request('/api/v1/oauth/authorize/decision', {
      ...json({ ...Object.fromEntries(query), approve: true, granted_scope: ['mcp:read'] }),
      headers: { 'Content-Type': 'application/json', Origin: ISSUER },
    })
    expect(decision.status).toBe(200)
    const { redirectTo } = (await decision.json()) as { redirectTo: string }
    const redirect = new URL(redirectTo)
    expect(redirect.origin + redirect.pathname).toBe(REDIRECT)
    expect(redirect.searchParams.get('state')).toBe('s1')
    const code = redirect.searchParams.get('code')!

    const token = await app.request('/api/v1/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }))
    expect(token.status).toBe(200)
    expect(token.headers.get('Cache-Control')).toBe('no-store')
    const tokens = (await token.json()) as { access_token: string; refresh_token: string; scope: string }
    expect(tokens.scope).toBe('mcp:read')

    const again = await app.request('/api/v1/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }))
    expect(again.status).toBe(400)
    expect(await again.json()).toMatchObject({ error: 'invalid_grant' })

    const grants = await app.request('/api/v1/oauth/grants')
    expect(grants.status).toBe(200)
    expect(await grants.json()).toMatchObject({ grants: [], available: true }) // the replayed code revoked the grant
  })

  it('refreshes and revokes through the form endpoints', async () => {
    const clientId = await register()
    const { verifier, challenge } = pkce()
    const params = { client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }
    const decision = await app.request('/api/v1/oauth/authorize/decision', json({ ...params, approve: true }))
    const code = new URL(((await decision.json()) as { redirectTo: string }).redirectTo).searchParams.get('code')!
    const first = (await (await app.request('/api/v1/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }))).json()) as { refresh_token: string; access_token: string }

    const refreshed = await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId }))
    expect(refreshed.status).toBe(200)
    const second = (await refreshed.json()) as { refresh_token: string }
    expect(second.refresh_token).not.toBe(first.refresh_token)

    expect((await app.request('/api/v1/oauth/revoke', form({ token: second.refresh_token }))).status).toBe(200)
    const dead = await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: second.refresh_token }))
    expect(dead.status).toBe(400)
    expect(await dead.json()).toMatchObject({ error: 'invalid_grant' })
    expect((await app.request('/api/v1/oauth/revoke', form({ token: 'garbage' }))).status).toBe(200)
  })

  it('rejects unsupported grant types and non-form content types', async () => {
    const grant = await app.request('/api/v1/oauth/token', form({ grant_type: 'client_credentials' }))
    expect(grant.status).toBe(400)
    expect(await grant.json()).toMatchObject({ error: 'unsupported_grant_type' })
    const wrong = await app.request('/api/v1/oauth/token', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'grant_type=refresh_token' })
    expect(wrong.status).toBe(400)
  })

  it('rate-limits the token endpoint', async () => {
    for (let i = 0; i < 5; i++) await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: 'slr_x', client_id: 'c' }))
    expect((await app.request('/api/v1/oauth/token', form({ grant_type: 'refresh_token', refresh_token: 'slr_x', client_id: 'c' }))).status).toBe(429)
  })

  it('needs a session for the consent routes and the grants list', async () => {
    userId = null
    expect((await app.request('/api/v1/oauth/authorize/request?client_id=x')).status).toBe(401)
    expect((await app.request('/api/v1/oauth/authorize/decision', json({}))).status).toBe(401)
    expect((await app.request('/api/v1/oauth/grants')).status).toBe(401)
    expect((await app.request('/api/v1/oauth/grants/x', { method: 'DELETE' })).status).toBe(401)
  })

  it('shows a fatal error without a redirect for an unknown client or foreign redirect URI', async () => {
    const clientId = await register()
    const { challenge } = pkce()
    const base = { response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }
    const unknown = await app.request(`/api/v1/oauth/authorize/request?${new URLSearchParams({ ...base, client_id: 'nope', redirect_uri: REDIRECT })}`)
    expect(unknown.status).toBe(400)
    expect(await unknown.json()).toMatchObject({ error: 'invalid_client', redirectTo: null })
    const foreign = await app.request(`/api/v1/oauth/authorize/request?${new URLSearchParams({ ...base, client_id: clientId, redirect_uri: 'https://evil.example.com/cb' })}`)
    expect(await foreign.json()).toMatchObject({ error: 'invalid_request', redirectTo: null })
  })

  it('refuses a decision from a foreign Origin', async () => {
    const clientId = await register()
    const res = await app.request('/api/v1/oauth/authorize/decision', {
      ...json({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: pkce().challenge, code_challenge_method: 'S256', approve: true }),
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
    })
    expect(res.status).toBe(403)
  })

  it('lets a user disconnect their own app and 404s for a foreign grant', async () => {
    const clientId = await register()
    const { verifier, challenge } = pkce()
    const params = { client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256' }
    const decision = await app.request('/api/v1/oauth/authorize/decision', json({ ...params, approve: true }))
    const code = new URL(((await decision.json()) as { redirectTo: string }).redirectTo).searchParams.get('code')!
    await app.request('/api/v1/oauth/token', form({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }))
    const { grants } = (await (await app.request('/api/v1/oauth/grants')).json()) as { grants: { grantId: string }[] }
    expect(grants).toHaveLength(1)

    userId = 'u2'
    expect((await app.request(`/api/v1/oauth/grants/${grants[0]!.grantId}`, { method: 'DELETE' })).status).toBe(404)
    userId = 'u1'
    expect((await app.request(`/api/v1/oauth/grants/${grants[0]!.grantId}`, { method: 'DELETE' })).status).toBe(204)
    expect(((await (await app.request('/api/v1/oauth/grants')).json()) as { grants: unknown[] }).grants).toHaveLength(0)
  })
})
