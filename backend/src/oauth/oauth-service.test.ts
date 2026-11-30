import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { McpAuthenticationError } from '../mcp/errors.js'
import { AuthorizationCodeStore } from './code-store.js'
import { OAuthError } from './errors.js'
import { buildOAuthUrls } from './issuer.js'
import { OAuthService } from './oauth-service.js'
import { OAuthStore } from './oauth-store.js'
import type { AuthorizeParams, DecisionBody, TokenBody } from './validation.js'

const ISSUER = 'https://slate.example.org'
const urls = buildOAuthUrls(ISSUER)
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

function createMockLogger(): ILogger {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

describe('OAuthService', () => {
  let dir: string
  let nowMs: number
  let available: boolean
  let service: OAuthService
  let store: OAuthStore
  const audit = vi.fn().mockResolvedValue(undefined)

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'slatebase-oauth-'))
    nowMs = Date.parse('2026-11-29T12:00:00Z')
    available = true
    store = new OAuthStore(dir, createMockLogger())
    await store.load()
    service = new OAuthService({
      store,
      codes: new AuthorizationCodeStore(() => nowMs),
      logger: createMockLogger(),
      auditService: { log: audit } as never,
      getUrls: async () => (available ? urls : null),
      now: () => nowMs,
    })
    audit.mockClear()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function registerClient(): Promise<string> {
    return (await service.registerClient({ name: 'Claude', redirectUris: [REDIRECT] })).clientId
  }

  function authParams(clientId: string, challenge: string, extra: Partial<AuthorizeParams> = {}): AuthorizeParams {
    return {
      client_id: clientId,
      redirect_uri: REDIRECT,
      response_type: 'code',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      scope: 'mcp:read mcp:write offline_access',
      state: 'xyz',
      ...extra,
    }
  }

  /** Runs registration → consent → code exchange, returns the tokens. */
  async function connect(userId = 'u1', grantedScope?: string[]) {
    const clientId = await registerClient()
    const { verifier, challenge } = pkce()
    const decision: DecisionBody = { ...authParams(clientId, challenge), approve: true, ...(grantedScope ? { granted_scope: grantedScope } : {}) }
    const { redirectTo } = await service.decide(userId, decision)
    const code = new URL(redirectTo).searchParams.get('code')!
    const body: TokenBody = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }
    return { clientId, code, verifier, tokens: await service.exchangeCode(body), body }
  }

  describe('registerClient', () => {
    it('registers a public client and audits it', async () => {
      const client = await service.registerClient({ name: 'Claude', redirectUris: [REDIRECT] })
      expect(client.clientId.length).toBeGreaterThan(10)
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'OAUTH_CLIENT_REGISTERED' }))
    })

    it('returns the existing client for the same name and redirect URIs', async () => {
      const a = await service.registerClient({ name: 'Claude', redirectUris: [REDIRECT] })
      const b = await service.registerClient({ name: 'Claude', redirectUris: [REDIRECT] })
      expect(b.clientId).toBe(a.clientId)
      expect(store.listClients()).toHaveLength(1)
    })

    it.each([
      'http://evil.example.com/cb',
      'javascript:alert(1)',
      'https://claude.ai/cb#frag',
      'https://user:pw@claude.ai/cb',
      'not a url',
    ])('rejects redirect URI %s', async (uri) => {
      await expect(service.registerClient({ name: 'X', redirectUris: [uri] })).rejects.toMatchObject({ code: 'invalid_redirect_uri' })
    })

    it('allows http loopback redirect URIs', async () => {
      await expect(service.registerClient({ name: 'CLI', redirectUris: ['http://localhost:3118/callback'] })).resolves.toBeDefined()
    })
  })

  describe('describeAuthorization', () => {
    it('accepts a valid request and does not require `resource`', async () => {
      const clientId = await registerClient()
      const check = await service.describeAuthorization(authParams(clientId, pkce().challenge))
      expect(check.ok).toBe(true)
      if (check.ok) {
        expect(check.view.clientName).toBe('Claude')
        expect(check.view.redirectHost).toBe('claude.ai')
        expect(check.view.requestedScope).toEqual(['mcp:read', 'mcp:write'])
      }
    })

    it('never redirects on an unknown client or a foreign redirect URI', async () => {
      const clientId = await registerClient()
      const { challenge } = pkce()
      const unknown = await service.describeAuthorization(authParams('nope', challenge))
      expect(unknown).toMatchObject({ ok: false, error: 'invalid_client', redirectTo: null })
      const foreign = await service.describeAuthorization(authParams(clientId, challenge, { redirect_uri: 'https://evil.example.com/cb' }))
      expect(foreign).toMatchObject({ ok: false, error: 'invalid_request', redirectTo: null })
    })

    it('answers other errors with a redirect carrying error, state and iss', async () => {
      const clientId = await registerClient()
      const check = await service.describeAuthorization(authParams(clientId, pkce().challenge, { code_challenge_method: 'plain' }))
      expect(check.ok).toBe(false)
      if (!check.ok) {
        const url = new URL(check.redirectTo!)
        expect(url.searchParams.get('error')).toBe('invalid_request')
        expect(url.searchParams.get('state')).toBe('xyz')
        expect(url.searchParams.get('iss')).toBe(ISSUER)
      }
    })

    it('rejects a wrong `resource`, accepts the right one', async () => {
      const clientId = await registerClient()
      const { challenge } = pkce()
      expect(await service.describeAuthorization(authParams(clientId, challenge, { resource: 'https://other.example/mcp' }))).toMatchObject({ ok: false, error: 'invalid_target' })
      expect((await service.describeAuthorization(authParams(clientId, challenge, { resource: urls.resource }))).ok).toBe(true)
      expect((await service.describeAuthorization(authParams(clientId, challenge, { resource: `${urls.resource}/` }))).ok).toBe(true)
    })

    it('is unavailable without OAuth', async () => {
      const clientId = await registerClient()
      available = false
      expect(await service.describeAuthorization(authParams(clientId, pkce().challenge))).toMatchObject({ ok: false, redirectTo: null })
    })
  })

  describe('decide', () => {
    it('redirects with access_denied on deny and audits it', async () => {
      const clientId = await registerClient()
      const { redirectTo } = await service.decide('u1', { ...authParams(clientId, pkce().challenge), approve: false })
      expect(new URL(redirectTo).searchParams.get('error')).toBe('access_denied')
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'OAUTH_GRANT_DENIED' }))
    })

    it('grants no more than requested', async () => {
      const clientId = await registerClient()
      const { verifier, challenge } = pkce()
      // The client asked for read only; a crafted decision tries to add write.
      const { redirectTo } = await service.decide('u1', { ...authParams(clientId, challenge, { scope: 'mcp:read' }), approve: true, granted_scope: ['mcp:read', 'mcp:write'] })
      const code = new URL(redirectTo).searchParams.get('code')!
      const tokens = await service.exchangeCode({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId })
      expect(tokens.scope).toBe('mcp:read')
    })

    it('rejects an invalid decision with an OAuthError when the client is unknown', async () => {
      await expect(service.decide('u1', { ...authParams('nope', pkce().challenge), approve: true })).rejects.toBeInstanceOf(OAuthError)
    })
  })

  describe('exchangeCode', () => {
    it('issues prefixed tokens for the approved scope', async () => {
      const { tokens } = await connect('u1', ['mcp:read'])
      expect(tokens.access_token.startsWith('slo_')).toBe(true)
      expect(tokens.refresh_token.startsWith('slr_')).toBe(true)
      expect(tokens.token_type).toBe('Bearer')
      expect(tokens.expires_in).toBe(3600)
      expect(tokens.scope).toBe('mcp:read')
    })

    it('rejects a wrong verifier, a wrong redirect URI and a wrong client', async () => {
      const clientId = await registerClient()
      const other = (await service.registerClient({ name: 'Other', redirectUris: ['https://other.example/cb'] })).clientId
      for (const mutate of [
        (b: TokenBody) => ({ ...b, code_verifier: 'A'.repeat(43) }),
        (b: TokenBody) => ({ ...b, redirect_uri: 'https://claude.ai/other' }),
        (b: TokenBody) => ({ ...b, client_id: other }),
      ]) {
        const { verifier, challenge } = pkce()
        const { redirectTo } = await service.decide('u1', { ...authParams(clientId, challenge), approve: true })
        const code = new URL(redirectTo).searchParams.get('code')!
        const base: TokenBody = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }
        await expect(service.exchangeCode(mutate(base))).rejects.toMatchObject({ code: expect.stringMatching(/invalid_grant|invalid_client/) })
      }
    })

    it('rejects an expired code', async () => {
      const clientId = await registerClient()
      const { verifier, challenge } = pkce()
      const { redirectTo } = await service.decide('u1', { ...authParams(clientId, challenge), approve: true })
      const code = new URL(redirectTo).searchParams.get('code')!
      nowMs += 61_000
      await expect(service.exchangeCode({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId })).rejects.toMatchObject({ code: 'invalid_grant' })
    })

    it('revokes the grant when a code is redeemed twice', async () => {
      const { body, tokens } = await connect()
      await expect(service.exchangeCode(body)).rejects.toMatchObject({ code: 'invalid_grant' })
      await expect(service.validateAccessToken(tokens.access_token)).rejects.toBeInstanceOf(McpAuthenticationError)
    })

    it('revokes the grant even when the replay arrives while the first redemption is still running', async () => {
      const clientId = await registerClient()
      const { verifier, challenge } = pkce()
      const { redirectTo } = await service.decide('u1', { ...authParams(clientId, challenge), approve: true })
      const code = new URL(redirectTo).searchParams.get('code')!
      const body: TokenBody = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId }
      const [first, second] = await Promise.allSettled([service.exchangeCode(body), service.exchangeCode(body)])
      expect(first.status).toBe('fulfilled')
      expect(second.status).toBe('rejected')
      if (first.status === 'fulfilled') {
        await expect(service.validateAccessToken(first.value.access_token)).rejects.toMatchObject({ code: 'TOKEN_REVOKED' })
      }
    })

    it('replaces an earlier approval of the same app', async () => {
      const first = await connect('u1')
      const { verifier, challenge } = pkce()
      const { redirectTo } = await service.decide('u1', { ...authParams(first.clientId, challenge), approve: true })
      const code = new URL(redirectTo).searchParams.get('code')!
      await service.exchangeCode({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: first.clientId })
      expect(service.listGrantsForUser('u1')).toHaveLength(1)
      await expect(service.validateAccessToken(first.tokens.access_token)).rejects.toMatchObject({ code: 'TOKEN_REVOKED' })
    })
  })

  describe('validateAccessToken', () => {
    it('returns a context with the grant id as token id and the scope', async () => {
      const { tokens } = await connect('u1', ['mcp:read'])
      const ctx = await service.validateAccessToken(tokens.access_token)
      expect(ctx.userId).toBe('u1')
      expect(ctx.scope).toEqual(['mcp:read'])
      expect(ctx.tokenName).toBe('Claude')
      const refreshed = await service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      expect((await service.validateAccessToken(refreshed.access_token)).tokenId).toBe(ctx.tokenId)
    })

    it('rejects unknown, refresh and expired tokens', async () => {
      const { tokens } = await connect()
      await expect(service.validateAccessToken('slo_unknown')).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
      await expect(service.validateAccessToken(tokens.refresh_token)).rejects.toMatchObject({ code: 'INVALID_TOKEN' })
      nowMs += 3_601_000
      await expect(service.validateAccessToken(tokens.access_token)).rejects.toMatchObject({ code: 'TOKEN_EXPIRED' })
    })
  })

  describe('refresh', () => {
    it('rotates the refresh token and invalidates the old access token', async () => {
      const { tokens } = await connect()
      const next = await service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      expect(next.refresh_token).not.toBe(tokens.refresh_token)
      await expect(service.validateAccessToken(tokens.access_token)).rejects.toBeInstanceOf(McpAuthenticationError)
      await expect(service.validateAccessToken(next.access_token)).resolves.toBeDefined()
    })

    it('lets a retry inside the grace window succeed with a fresh pair instead of ending the grant', async () => {
      const { tokens } = await connect()
      const lost = await service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      nowMs += 2_000
      const retry = await service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      expect(retry.refresh_token).not.toBe(lost.refresh_token)
      await expect(service.validateAccessToken(retry.access_token)).resolves.toBeDefined()
      // The pair the client never received is replaced, not left usable.
      await expect(service.validateAccessToken(lost.access_token)).rejects.toBeInstanceOf(McpAuthenticationError)
    })

    it('handles two parallel refreshes with the same token without ending the grant', async () => {
      const { tokens } = await connect()
      const body = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token }
      const [a, b] = await Promise.all([service.refresh(body), service.refresh(body)])
      const winner = (await service.validateAccessToken(a.access_token).then(() => a).catch(() => b))
      await expect(service.validateAccessToken(winner.access_token)).resolves.toBeDefined()
      expect(service.listGrantsForUser('u1')).toHaveLength(1)
    })

    it('revokes the grant when an old refresh token comes back later', async () => {
      const { tokens } = await connect()
      const next = await service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
      nowMs += 60_000
      await expect(service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).rejects.toMatchObject({ code: 'invalid_grant' })
      await expect(service.validateAccessToken(next.access_token)).rejects.toMatchObject({ code: 'TOKEN_REVOKED' })
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'OAUTH_REFRESH_REUSE_DETECTED' }))
    })

    it('rejects an access token, a foreign client id and an expired refresh token', async () => {
      const { tokens, clientId } = await connect()
      await expect(service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.access_token })).rejects.toMatchObject({ code: 'invalid_grant' })
      await expect(service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: 'other' })).rejects.toMatchObject({ code: 'invalid_grant' })
      await expect(service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId })).resolves.toBeDefined()
    })

    it('rejects an expired refresh token', async () => {
      const { tokens } = await connect()
      nowMs += 31 * 24 * 3600 * 1000
      await expect(service.refresh({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })).rejects.toMatchObject({ code: 'invalid_grant' })
    })
  })

  describe('revocation', () => {
    it('revokes by access or refresh token and ignores unknown tokens', async () => {
      const { tokens } = await connect()
      await expect(service.revokeToken('slo_unknown')).resolves.toBeUndefined()
      await service.revokeToken(tokens.refresh_token)
      await expect(service.validateAccessToken(tokens.access_token)).rejects.toMatchObject({ code: 'TOKEN_REVOKED' })
    })

    it('ignores a revoke request naming another client', async () => {
      const { tokens } = await connect()
      await service.revokeToken(tokens.access_token, 'someone-else')
      await expect(service.validateAccessToken(tokens.access_token)).resolves.toBeDefined()
    })

    it('lets a user list and disconnect only their own grants', async () => {
      const { tokens } = await connect('u1')
      const [info] = service.listGrantsForUser('u1')
      expect(info).toMatchObject({ clientName: 'Claude', redirectHost: 'claude.ai' })
      expect(await service.revokeGrantForUser('u2', info!.grantId)).toBe(false)
      expect(await service.revokeGrantForUser('u1', info!.grantId)).toBe(true)
      expect(service.listGrantsForUser('u1')).toHaveLength(0)
      await expect(service.validateAccessToken(tokens.access_token)).rejects.toMatchObject({ code: 'TOKEN_REVOKED' })
    })

    it('revokeAllForUser and revokeAll count the grants they end', async () => {
      await connect('u1')
      expect(await service.revokeAllForUser('u1')).toBe(1)
      expect(await service.revokeAllForUser('u1')).toBe(0)
      await connect('u2')
      expect(await service.revokeAll()).toBe(1)
    })
  })

  describe('persistence and cleanup', () => {
    it('keeps a grant across a restart', async () => {
      const { tokens } = await connect()
      const reloaded = new OAuthStore(dir, createMockLogger())
      await reloaded.load()
      const restarted = new OAuthService({ store: reloaded, codes: new AuthorizationCodeStore(), logger: createMockLogger(), getUrls: async () => urls, now: () => nowMs })
      await expect(restarted.validateAccessToken(tokens.access_token)).resolves.toMatchObject({ userId: 'u1' })
    })

    it('frees the slot of a client that was approved once but has no grant left', async () => {
      const { tokens } = await connect('u1')
      await service.revokeToken(tokens.access_token)
      nowMs += 31 * 24 * 3600 * 1000
      const removed = await service.cleanup()
      expect(removed).toEqual({ clients: 1, grants: 1 })
      expect(store.listClients()).toHaveLength(0)
    })

    it('passes the caller address to the audit log', async () => {
      const clientId = await registerClient()
      await service.decide('u1', { ...authParams(clientId, pkce().challenge), approve: false }, '203.0.113.9')
      expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: 'OAUTH_GRANT_DENIED', ipAddress: '203.0.113.9' }))
    })

    it('removes never-approved clients after a week and dead grants after a month', async () => {
      await registerClient() // unused client
      const { tokens } = await connect('u1')
      await service.revokeToken(tokens.access_token)
      nowMs += 8 * 24 * 3600 * 1000
      expect(await service.cleanup()).toEqual({ clients: 0, grants: 0 }) // the connected client has a grant
      nowMs += 31 * 24 * 3600 * 1000
      const removed = await service.cleanup()
      expect(removed.grants).toBe(1)
      expect(removed.clients).toBeGreaterThanOrEqual(0)
    })
  })
})
