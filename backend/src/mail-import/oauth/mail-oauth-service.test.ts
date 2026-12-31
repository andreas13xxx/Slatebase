import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MailOAuthService, readIdTokenEmail } from './mail-oauth-service.js'
import { MailOAuthStateStore } from './oauth-state-store.js'
import { MailOAuthProviderStore } from './provider-settings-store.js'
import { MailImportConfigStore } from '../config-store.js'
import { MailCredentialResolver } from '../credential-resolver.js'
import { MailAuthExpiredError, MailOAuthError } from '../errors.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import type { ILogger } from '../../logger/index.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

function idToken(claims: Record<string, unknown>): string {
  return `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
}

function memorySecrets(): IModuleSecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  const k = (v: string, m: string, e: string) => `${v}|${m}|${e}`
  return {
    data,
    getSecret: async (v, m, e) => data.get(k(v, m, e)) ?? null,
    setSecret: async (v, m, e, value) => { data.set(k(v, m, e), value) },
    deleteSecret: async (v, m, e) => { data.delete(k(v, m, e)) },
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function setup(options: { redirectBase?: string | null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'mail-oauth-'))
  const secrets = memorySecrets()
  const providers = new MailOAuthProviderStore(dir, secrets)
  await providers.set('u1', 'google', 'client-id', 'client-secret')
  const configStore = new MailImportConfigStore(dir)
  const states = new MailOAuthStateStore()
  const fetchFn = vi.fn<typeof fetch>()
  let now = 1_000_000
  const service = new MailOAuthService({
    providers, states, configStore, secretStore: secrets,
    getRedirectBase: async () => (options.redirectBase === undefined ? 'https://slate.example.invalid' : options.redirectBase),
    logger, fetchFn, now: () => now,
  })
  return { service, secrets, providers, configStore, states, fetchFn, advance: (ms: number) => { now += ms } }
}

const TOKENS = { access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600, id_token: idToken({ email: 'Me@Example.invalid' }) }

async function signIn(t: Awaited<ReturnType<typeof setup>>, userId = 'u1') {
  const url = new URL(await t.service.start({ userId, vaultId: 'v1', provider: 'google' }))
  t.fetchFn.mockResolvedValueOnce(jsonResponse(200, TOKENS))
  return { state: url.searchParams.get('state')!, url }
}

describe('MailOAuthService.start', () => {
  it('builds a PKCE S256 authorization URL from the configured redirect base', async () => {
    const t = await setup()
    const url = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google' }))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('client_id')).toBe('client-id')
    expect(url.searchParams.get('redirect_uri')).toBe('https://slate.example.invalid/mail-oauth/callback')
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/)
    expect(url.searchParams.get('scope')).toContain('https://mail.google.com/')
    expect(url.searchParams.get('access_type')).toBe('offline')
    expect(url.toString()).not.toContain('client-secret')
  })

  it('refuses without a public address or without provider credentials', async () => {
    const noBase = await setup({ redirectBase: null })
    await expect(noBase.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_NOT_CONFIGURED' })
    const t = await setup()
    await expect(t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'microsoft' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_NOT_CONFIGURED' })
  })

  it('reports which providers are usable', async () => {
    const t = await setup()
    expect(await t.service.availableProviders('u1')).toEqual([{ provider: 'google', configured: true }, { provider: 'microsoft', configured: false }])
    expect((await (await setup({ redirectBase: null })).service.availableProviders('u1')).every((p) => !p.configured)).toBe(true)
  })
})

describe('MailOAuthService.complete', () => {
  let t: Awaited<ReturnType<typeof setup>>
  beforeEach(async () => { t = await setup() })

  it('creates the account with the provider IMAP server and stores the refresh token encrypted-side only', async () => {
    const { state } = await signIn(t)
    const config = await t.service.complete({ userId: 'u1', state, code: 'CODE' })

    expect(config).toMatchObject({ authKind: 'oauth', provider: 'google', username: 'Me@Example.invalid', host: 'imap.gmail.com', port: 993, secure: true, enabled: true })
    expect(JSON.stringify(config)).not.toMatch(/RT1|AT1/)
    expect(JSON.parse(t.secrets.data.get(`u1|mail-import|${config.id}`)!)).toEqual({ kind: 'oauth', refreshToken: 'RT1' })

    const body = new URLSearchParams(String(t.fetchFn.mock.calls[0]?.[1]?.body))
    expect(body.get('grant_type')).toBe('authorization_code')
    expect(body.get('code')).toBe('CODE')
    expect(body.get('code_verifier')).toMatch(/^[\w-]{40,}$/)
  })

  it('accepts a state only once and only for the user who started it', async () => {
    const { state } = await signIn(t)
    await expect(t.service.complete({ userId: 'someone-else', state, code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_STATE_INVALID' })
    // Consumed even by the failed attempt: a guessed state cannot be retried.
    await expect(t.service.complete({ userId: 'u1', state, code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_STATE_INVALID' })
    await expect(t.service.complete({ userId: 'u1', state: 'x'.repeat(43), code: 'C' })).rejects.toBeInstanceOf(MailOAuthError)
  })

  it('rejects a second account with the same address', async () => {
    await t.service.complete({ userId: 'u1', ...(await signIn(t)), code: 'C' })
    await expect(t.service.complete({ userId: 'u1', ...(await signIn(t)), code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_DUPLICATE' })
  })

  it('fails when the provider grants no refresh token or reports no address', async () => {
    const a = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google' }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT', id_token: TOKENS.id_token }))
    await expect(t.service.complete({ userId: 'u1', state: a.searchParams.get('state')!, code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_FAILED' })
    const b = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google' }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT', refresh_token: 'RT' }))
    await expect(t.service.complete({ userId: 'u1', state: b.searchParams.get('state')!, code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_FAILED' })
  })

  it('does not leak provider error details to the caller', async () => {
    const { url } = await signIn(t)
    t.fetchFn.mockReset().mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_client', error_description: 'secret detail' }))
    const error = await t.service.complete({ userId: 'u1', state: url.searchParams.get('state')!, code: 'C' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(MailOAuthError)
    expect((error as Error).message).not.toContain('secret detail')
  })
})

describe('failure reasons', () => {
  it('names the provider error code and HTTP status when the token request is rejected', async () => {
    const t = await setup()
    const { url } = await signIn(t)
    t.fetchFn.mockReset().mockResolvedValueOnce(jsonResponse(401, { error: 'invalid_client', error_description: 'secret detail' }))
    const error = await t.service.complete({ userId: 'u1', state: url.searchParams.get('state')!, code: 'C' }).catch((e: unknown) => e)
    expect((error as Error).message).toBe('The provider rejected the request (HTTP 401, invalid_client)')
  })

  it('names why the provider could not be reached', async () => {
    const t = await setup()
    const { url } = await signIn(t)
    t.fetchFn.mockReset().mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))
    const error = await t.service.complete({ userId: 'u1', state: url.searchParams.get('state')!, code: 'C' }).catch((e: unknown) => e)
    expect((error as Error).message).toBe('The provider could not be reached: network error ENOTFOUND')
  })
})

describe('storing the sign-in fails', () => {
  it('does not leave an account without refresh token behind', async () => {
    const t = await setup()
    const { state } = await signIn(t)
    t.secrets.setSecret = async () => { throw new Error('disk full') }
    await expect(t.service.complete({ userId: 'u1', state, code: 'C' })).rejects.toThrow(/could not be stored.*disk full/)
    expect(await t.configStore.listByOwner('u1')).toEqual([])
  })
})

describe('access tokens and re-sign-in', () => {
  let t: Awaited<ReturnType<typeof setup>>
  beforeEach(async () => { t = await setup() })

  async function account() {
    return t.service.complete({ userId: 'u1', ...(await signIn(t)), code: 'C' })
  }

  it('serves the cached token, then renews it shortly before expiry', async () => {
    const config = await account()
    expect(await t.service.getAccessToken('u1', config)).toBe('AT1')
    expect(t.fetchFn).toHaveBeenCalledTimes(1)

    t.advance(3600_000 - 30_000)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT2', expires_in: 3600 }))
    expect(await t.service.getAccessToken('u1', config)).toBe('AT2')
    const body = new URLSearchParams(String(t.fetchFn.mock.calls[1]?.[1]?.body))
    expect(body.get('grant_type')).toBe('refresh_token')
    expect(body.get('refresh_token')).toBe('RT1')
  })

  it('shares one refresh between concurrent callers', async () => {
    const config = await account()
    t.advance(3600_000)
    let resolve!: (r: Response) => void
    t.fetchFn.mockReturnValueOnce(new Promise<Response>((r) => { resolve = r }))
    const calls = [t.service.getAccessToken('u1', config), t.service.getAccessToken('u1', config), t.service.getAccessToken('u1', config)]
    await new Promise((r) => setTimeout(r, 5))
    resolve(jsonResponse(200, { access_token: 'AT2', expires_in: 3600 }))
    expect(await Promise.all(calls)).toEqual(['AT2', 'AT2', 'AT2'])
    expect(t.fetchFn).toHaveBeenCalledTimes(2)
  })

  it('keeps a rotated refresh token', async () => {
    const config = await account()
    t.advance(3600_000)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT2', refresh_token: 'RT2', expires_in: 3600 }))
    await t.service.getAccessToken('u1', config)
    expect(JSON.parse(t.secrets.data.get(`u1|mail-import|${config.id}`)!).refreshToken).toBe('RT2')
  })

  it('flags the account only on invalid_grant, never on other failures', async () => {
    const config = await account()
    t.advance(3600_000)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(503, { error: 'temporarily_unavailable' }))
    await expect(t.service.getAccessToken('u1', config)).rejects.toBeInstanceOf(MailOAuthError)
    expect((await t.configStore.get('u1', config.id))?.needsReauth).toBeUndefined()

    t.fetchFn.mockRejectedValueOnce(new Error('network down'))
    await expect(t.service.getAccessToken('u1', config)).rejects.toBeInstanceOf(MailOAuthError)
    expect((await t.configStore.get('u1', config.id))?.needsReauth).toBeUndefined()

    t.fetchFn.mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }))
    await expect(t.service.getAccessToken('u1', config)).rejects.toBeInstanceOf(MailAuthExpiredError)
    expect((await t.configStore.get('u1', config.id))?.needsReauth).toBe(true)
  })

  it('re-sign-in replaces the token, clears the flag and insists on the same address', async () => {
    const config = await account()
    await t.configStore.setNeedsReauth('u1', config.id, true)

    const url = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google', reauthConfigId: config.id }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { ...TOKENS, refresh_token: 'RT9', id_token: idToken({ email: 'other@example.invalid' }) }))
    await expect(t.service.complete({ userId: 'u1', state: url.searchParams.get('state')!, code: 'C' })).rejects.toMatchObject({ code: 'MAIL_OAUTH_ACCOUNT_MISMATCH' })

    const again = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google', reauthConfigId: config.id }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { ...TOKENS, refresh_token: 'RT9' }))
    const renewed = await t.service.complete({ userId: 'u1', state: again.searchParams.get('state')!, code: 'C' })
    expect(renewed.id).toBe(config.id)
    expect(renewed.needsReauth).toBeUndefined()
    expect(JSON.parse(t.secrets.data.get(`u1|mail-import|${config.id}`)!).refreshToken).toBe('RT9')
  })

  it('the credential resolver hands an OAuth account an access token instead of a password', async () => {
    const config = await account()
    const resolver = new MailCredentialResolver(t.secrets, t.service)
    expect(await resolver.resolve('u1', config)).toEqual({ host: 'imap.gmail.com', port: 993, secure: true, username: 'Me@Example.invalid', accessToken: 'AT1' })
  })
})

describe('review fixes', () => {
  it('an expired one-time code is a state problem, not a lost account', async () => {
    const t = await setup()
    const url = new URL(await t.service.start({ userId: 'u1', vaultId: 'v1', provider: 'google' }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }))
    await expect(t.service.complete({ userId: 'u1', state: url.searchParams.get('state')!, code: 'USED' }))
      .rejects.toMatchObject({ code: 'MAIL_OAUTH_STATE_INVALID' })
  })

  it('does not ask the provider again for an account already flagged as needing a new sign-in', async () => {
    const t = await setup()
    const config = await t.service.complete({ userId: 'u1', ...(await signIn(t)), code: 'C' })
    const flagged = await t.configStore.setNeedsReauth('u1', config.id, true)
    t.fetchFn.mockClear()
    await expect(new MailCredentialResolver(t.secrets, t.service).resolve('u1', flagged)).rejects.toBeInstanceOf(MailAuthExpiredError)
    expect(t.fetchFn).not.toHaveBeenCalled()
  })

  it('forget drops the cached access token', async () => {
    const t = await setup()
    const config = await t.service.complete({ userId: 'u1', ...(await signIn(t)), code: 'C' })
    t.service.forget('u1', config.id)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT-NEW', expires_in: 3600 }))
    expect(await t.service.getAccessToken('u1', config)).toBe('AT-NEW')
  })
})

describe('readIdTokenEmail', () => {
  it('reads email, falls back to preferred_username and rejects junk', () => {
    expect(readIdTokenEmail(idToken({ email: 'a@b.invalid' }))).toBe('a@b.invalid')
    expect(readIdTokenEmail(idToken({ preferred_username: 'c@d.invalid' }))).toBe('c@d.invalid')
    expect(readIdTokenEmail(idToken({ email: 'no-at-sign' }))).toBeNull()
    expect(readIdTokenEmail('garbage')).toBeNull()
    expect(readIdTokenEmail(undefined)).toBeNull()
  })
})
