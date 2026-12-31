import { describe, it, expect, vi } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CalendarOAuthService } from './calendar-oauth-service.js'
import { CalendarOAuthStateStore } from './state-store.js'
import { CalendarOAuthProviderStore } from './provider-settings-store.js'
import { CalendarAccountStore } from '../account-store.js'
import { CalendarAuthExpiredError, CalendarOAuthError } from '../errors.js'
import { CALENDAR_SECRET_MODULE_ID } from './providers.js'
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
  const dir = await mkdtemp(join(tmpdir(), 'calendar-oauth-'))
  const secrets = memorySecrets()
  const providers = new CalendarOAuthProviderStore(dir, secrets)
  await providers.set('u1', 'google', 'client-id', 'client-secret')
  const accounts = new CalendarAccountStore(dir)
  const states = new CalendarOAuthStateStore()
  const fetchFn = vi.fn<typeof fetch>()
  let now = 1_000_000
  const service = new CalendarOAuthService({
    providers, states, accounts, secretStore: secrets,
    getRedirectBase: async () => (options.redirectBase === undefined ? 'https://slate.example.invalid' : options.redirectBase),
    logger, fetchFn, now: () => now,
  })
  return { service, secrets, providers, accounts, states, fetchFn, advance: (ms: number) => { now += ms } }
}

const TOKENS = { access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600, id_token: idToken({ email: 'Me@Example.invalid' }) }

async function signIn(t: Awaited<ReturnType<typeof setup>>, userId = 'u1') {
  const url = new URL(await t.service.start({ userId, provider: 'google' }))
  t.fetchFn.mockResolvedValueOnce(jsonResponse(200, TOKENS))
  return { state: url.searchParams.get('state') ?? '', url }
}

describe('CalendarOAuthService.start', () => {
  it('builds a read-only PKCE authorization URL', async () => {
    const t = await setup()
    const url = new URL(await t.service.start({ userId: 'u1', provider: 'google' }))
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(url.searchParams.get('scope')).toContain('calendar.readonly')
    expect(url.searchParams.get('scope')).not.toMatch(/calendar(?!\.readonly)(?=\s|$)/)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('redirect_uri')).toBe('https://slate.example.invalid/calendar-oauth/callback')
    expect(url.searchParams.get('client_id')).toBe('client-id')
  })

  it('refuses without a redirect address or credentials', async () => {
    const noBase = await setup({ redirectBase: null })
    await expect(noBase.service.start({ userId: 'u1', provider: 'google' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_NOT_CONFIGURED' })
    const noCreds = await setup()
    await noCreds.providers.set('u1', 'google', '')
    await expect(noCreds.service.start({ userId: 'u1', provider: 'google' })).rejects.toBeInstanceOf(CalendarOAuthError)
    expect(await noCreds.service.availableProviders('u1')).toEqual([{ provider: 'google', configured: false }])
  })

  it('rejects a re-sign-in for an unknown account', async () => {
    const t = await setup()
    await expect(t.service.start({ userId: 'u1', provider: 'google', reauthAccountId: 'aaaaaaaaaaaa' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_ACCOUNT_MISMATCH' })
  })
})

describe('CalendarOAuthService.complete', () => {
  it('creates the account, stores the refresh token and reuses the access token', async () => {
    const t = await setup()
    const { state } = await signIn(t)
    const account = await t.service.complete({ userId: 'u1', state, code: 'code' })
    expect(account.name).toBe('Me@Example.invalid')
    expect(t.secrets.data.get(`u1|${CALENDAR_SECRET_MODULE_ID}|${account.id}`)).toContain('RT1')
    expect(await t.service.getAccessToken('u1', account)).toBe('AT1')
    expect(t.fetchFn).toHaveBeenCalledTimes(1)
  })

  it('rejects another user, a reused state and a duplicate address', async () => {
    const t = await setup()
    const first = await signIn(t)
    await expect(t.service.complete({ userId: 'other', state: first.state, code: 'c' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_STATE_INVALID' })
    const second = await signIn(t)
    await t.service.complete({ userId: 'u1', state: second.state, code: 'c' })
    await expect(t.service.complete({ userId: 'u1', state: second.state, code: 'c' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_STATE_INVALID' })
    const third = await signIn(t)
    await expect(t.service.complete({ userId: 'u1', state: third.state, code: 'c' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_DUPLICATE' })
  })

  it('fails with a reason when the provider grants no refresh token or no address', async () => {
    const t = await setup()
    const a = await signIn(t)
    t.fetchFn.mockReset()
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'x' }))
    await expect(t.service.complete({ userId: 'u1', state: a.state, code: 'c' })).rejects.toThrow(/lasting access/)
    const b = await signIn(t)
    t.fetchFn.mockReset()
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'x', refresh_token: 'y' }))
    await expect(t.service.complete({ userId: 'u1', state: b.state, code: 'c' })).rejects.toThrow(/address/)
  })

  it('treats invalid_grant on the code as an expired sign-in, not a lost account', async () => {
    const t = await setup()
    const { state } = await signIn(t)
    t.fetchFn.mockReset()
    t.fetchFn.mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }))
    await expect(t.service.complete({ userId: 'u1', state, code: 'c' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_STATE_INVALID' })
  })

  it('renews a re-sign-in only for the same address and clears needsReauth', async () => {
    const t = await setup()
    const first = await signIn(t)
    const account = await t.service.complete({ userId: 'u1', state: first.state, code: 'c' })
    await t.accounts.setNeedsReauth('u1', account.id, true)

    const wrong = new URL(await t.service.start({ userId: 'u1', provider: 'google', reauthAccountId: account.id }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { ...TOKENS, id_token: idToken({ email: 'other@example.invalid' }) }))
    await expect(t.service.complete({ userId: 'u1', state: wrong.searchParams.get('state') ?? '', code: 'c' })).rejects.toMatchObject({ code: 'CALENDAR_OAUTH_ACCOUNT_MISMATCH' })

    const right = new URL(await t.service.start({ userId: 'u1', provider: 'google', reauthAccountId: account.id }))
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { ...TOKENS, refresh_token: 'RT2' }))
    const renewed = await t.service.complete({ userId: 'u1', state: right.searchParams.get('state') ?? '', code: 'c' })
    expect(renewed.needsReauth).toBe(false)
    expect(t.secrets.data.get(`u1|${CALENDAR_SECRET_MODULE_ID}|${account.id}`)).toContain('RT2')
  })
})

describe('CalendarOAuthService.getAccessToken', () => {
  async function connected() {
    const t = await setup()
    const { state } = await signIn(t)
    const account = await t.service.complete({ userId: 'u1', state, code: 'c' })
    return { t, account }
  }

  it('refreshes an expired access token and keeps a rotated refresh token', async () => {
    const { t, account } = await connected()
    t.advance(3_600_000)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(200, { access_token: 'AT2', refresh_token: 'RT9', expires_in: 3600 }))
    expect(await t.service.getAccessToken('u1', account)).toBe('AT2')
    expect(t.secrets.data.get(`u1|${CALENDAR_SECRET_MODULE_ID}|${account.id}`)).toContain('RT9')
  })

  it('flags the account only when the provider answers invalid_grant', async () => {
    const { t, account } = await connected()
    t.advance(3_600_000)
    t.fetchFn.mockResolvedValueOnce(jsonResponse(503, { error: 'temporarily_unavailable' }))
    await expect(t.service.getAccessToken('u1', account)).rejects.toBeInstanceOf(CalendarOAuthError)
    expect((await t.accounts.get('u1', account.id))?.needsReauth).toBe(false)

    t.fetchFn.mockResolvedValueOnce(jsonResponse(400, { error: 'invalid_grant' }))
    await expect(t.service.getAccessToken('u1', account)).rejects.toBeInstanceOf(CalendarAuthExpiredError)
    expect((await t.accounts.get('u1', account.id))?.needsReauth).toBe(true)
  })

  it('needs a new sign-in when no refresh token is stored, and forget() removes it', async () => {
    const { t, account } = await connected()
    await t.service.forget('u1', account.id)
    expect(t.secrets.data.size).toBe(1) // only the provider secret is left
    t.advance(3_600_000)
    await expect(t.service.getAccessToken('u1', account)).rejects.toBeInstanceOf(CalendarAuthExpiredError)
  })

  it('names the provider error code and why the provider could not be reached', async () => {
    const t = await setup()
    const a = await signIn(t)
    t.fetchFn.mockReset().mockResolvedValueOnce(jsonResponse(401, { error: 'invalid_client', error_description: 'secret detail' }))
    await expect(t.service.complete({ userId: 'u1', state: a.state, code: 'c' })).rejects.toThrow('The provider rejected the request (HTTP 401, invalid_client)')
    const b = await signIn(t)
    t.fetchFn.mockReset().mockRejectedValueOnce(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }))
    await expect(t.service.complete({ userId: 'u1', state: b.state, code: 'c' })).rejects.toThrow('The provider could not be reached: network error ECONNREFUSED')
  })

  it('does not leave an account without refresh token behind when storing it fails', async () => {
    const t = await setup()
    const a = await signIn(t)
    t.secrets.setSecret = async () => { throw new Error('disk full') }
    await expect(t.service.complete({ userId: 'u1', state: a.state, code: 'c' })).rejects.toThrow(/could not be stored.*disk full/)
    expect(await t.accounts.listByOwner('u1')).toEqual([])
  })
})
