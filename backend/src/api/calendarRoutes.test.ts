import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Hono } from 'hono'
import { createCalendarRoutes } from './calendarRoutes.js'
import { CalendarAccountNotFoundError, CalendarOAuthError, CalendarRangeError } from '../calendar/index.js'
import { resolveRequiredLevel } from './vault-authorization-middleware.js'
import type { ILogger } from '../logger/index.js'

function build(role: 'admin' | 'user' = 'user') {
  const service = {
    listAccounts: vi.fn().mockResolvedValue([{ id: 'aaaaaaaaaaaa', name: 'me@example.invalid' }]),
    listCalendars: vi.fn().mockResolvedValue({ calendars: [], errors: [] }),
    listEvents: vi.fn().mockResolvedValue({ events: [], errors: [] }),
    removeAccount: vi.fn().mockResolvedValue(undefined),
  }
  const oauth = {
    availableProviders: vi.fn().mockResolvedValue([{ provider: 'google', configured: true }]),
    start: vi.fn().mockResolvedValue('https://accounts.example.invalid/auth?x=1'),
    complete: vi.fn().mockResolvedValue({ id: 'aaaaaaaaaaaa' }),
    redirectUri: vi.fn().mockResolvedValue('https://slate.example.invalid/calendar-oauth/callback'),
  }
  const providers = {
    view: vi.fn(async (_vaultId: string, provider: string) => ({ provider, clientId: 'id', secretSet: true })),
    set: vi.fn().mockResolvedValue(undefined),
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const routes = createCalendarRoutes({
    service: service as never, oauth: oauth as never, providers: providers as never,
    vaultRegistry: { findById: (id: string) => (id === 'v1' ? { id } : undefined) } as never, logger,
  })
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => { c.set('session', { userId: 'u1', role }); await next() })
  app.route('/api/v1', routes)
  const send = (path: string, method: string, body?: unknown) => app.request(`/api/v1${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { app, service, oauth, providers, send }
}

describe('calendar routes', () => {
  let t: ReturnType<typeof build>
  beforeEach(() => { t = build() })

  it('lists accounts and calendars, 404 for an unknown vault', async () => {
    expect(await (await t.send('/vaults/v1/calendar/accounts', 'GET')).json()).toEqual({ accounts: [{ id: 'aaaaaaaaaaaa', name: 'me@example.invalid' }] })
    expect((await t.send('/vaults/v1/calendar/calendars', 'GET')).status).toBe(200)
    expect((await t.send('/vaults/nope/calendar/accounts', 'GET')).status).toBe(404)
  })

  it('parses events queries and rejects malformed ones before calling the service', async () => {
    const ok = await t.send('/vaults/v1/calendar/events?from=2026-12-01T00:00:00Z&to=2026-12-08T00:00:00Z&calendar=aaaaaaaaaaaa:me%40example.invalid&calendar=bbbbbbbbbbbb:x', 'GET')
    expect(ok.status).toBe(200)
    expect(t.service.listEvents).toHaveBeenCalledWith('v1', {
      from: '2026-12-01T00:00:00Z', to: '2026-12-08T00:00:00Z',
      calendars: [{ accountId: 'aaaaaaaaaaaa', calendarId: 'me@example.invalid' }, { accountId: 'bbbbbbbbbbbb', calendarId: 'x' }],
    })
    t.service.listEvents.mockClear()
    for (const query of ['to=2026-12-08', 'from=2026-12-01&to=2026-12-08&calendar=nocolon', 'from=2026-12-01&to=2026-12-08&calendar=zz:x', 'from=2026-12-01&to=2026-12-08&calendar=aaaaaaaaaaaa:']) {
      expect((await t.send(`/vaults/v1/calendar/events?${query}`, 'GET')).status).toBe(400)
    }
    expect(t.service.listEvents).not.toHaveBeenCalled()
  })

  it('maps service errors to statuses without leaking internals', async () => {
    t.service.listEvents.mockRejectedValueOnce(new CalendarRangeError('too long'))
    expect((await t.send('/vaults/v1/calendar/events?from=a&to=b', 'GET')).status).toBe(400)
    t.service.removeAccount.mockRejectedValueOnce(new CalendarAccountNotFoundError('v1', 'aaaaaaaaaaaa'))
    expect((await t.send('/vaults/v1/calendar/accounts/aaaaaaaaaaaa', 'DELETE')).status).toBe(404)
    t.service.listCalendars.mockRejectedValueOnce(new Error('token is hunter2'))
    const res = await t.send('/vaults/v1/calendar/calendars', 'GET')
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('hunter2')
  })

  it('validates account ids and removes an account', async () => {
    expect((await t.send('/vaults/v1/calendar/accounts/..%2Fx', 'DELETE')).status).toBe(400)
    expect((await t.send('/vaults/v1/calendar/accounts/aaaaaaaaaaaa', 'DELETE')).status).toBe(200)
    expect(t.service.removeAccount).toHaveBeenCalledWith('v1', 'aaaaaaaaaaaa')
  })

  it('starts and completes a sign-in for the session user', async () => {
    const start = await t.send('/vaults/v1/calendar-oauth/start', 'POST', { provider: 'google' })
    expect(await start.json()).toEqual({ authUrl: 'https://accounts.example.invalid/auth?x=1' })
    expect(t.oauth.start).toHaveBeenCalledWith({ userId: 'u1', vaultId: 'v1', provider: 'google', reauthAccountId: undefined })
    expect((await t.send('/vaults/v1/calendar-oauth/start', 'POST', { provider: 'yahoo' })).status).toBe(400)
    expect((await t.app.request('/api/v1/vaults/v1/calendar-oauth/start', { method: 'POST', body: 'x' })).status).toBe(400)
    expect((await t.send('/calendar-oauth/complete', 'POST', { state: 'x'.repeat(40), code: 'c' })).status).toBe(200)
    expect(t.oauth.complete).toHaveBeenCalledWith({ userId: 'u1', state: 'x'.repeat(40), code: 'c' })
    t.oauth.complete.mockRejectedValueOnce(new CalendarOAuthError('CALENDAR_OAUTH_STATE_INVALID', 'expired'))
    expect((await t.send('/calendar-oauth/complete', 'POST', { state: 'x'.repeat(40), code: 'c' })).status).toBe(400)
    t.oauth.start.mockRejectedValueOnce(new CalendarOAuthError('CALENDAR_OAUTH_NOT_CONFIGURED', 'not set up'))
    expect((await t.send('/vaults/v1/calendar-oauth/start', 'POST', { provider: 'google' })).status).toBe(409)
    expect((await t.send('/calendar-oauth/complete', 'POST', { state: 'short', code: 'c' })).status).toBe(400)
  })

  it('returns the vault app without the secret, with the redirect URI to register', async () => {
    const res = await t.send('/vaults/v1/calendar-oauth/providers', 'GET')
    const body = await res.json()
    expect(body).toEqual({ providers: [{ provider: 'google', clientId: 'id', secretSet: true, configured: true }], redirectUri: 'https://slate.example.invalid/calendar-oauth/callback' })
    expect(JSON.stringify(body)).not.toMatch(/clientSecret/)
    expect(t.providers.view).toHaveBeenCalledWith('v1', 'google')
    expect((await t.send('/vaults/nope/calendar-oauth/providers', 'GET')).status).toBe(404)
  })

  it('sets the vault app per vault, validates input and never echoes the secret', async () => {
    const res = await t.send('/vaults/v1/calendar-oauth/providers/google', 'PUT', { clientId: ' x ', clientSecret: 'topsecret' })
    expect(res.status).toBe(200)
    expect(t.providers.set).toHaveBeenCalledWith('v1', 'google', 'x', 'topsecret')
    expect(JSON.stringify(await res.json())).not.toContain('topsecret')
    expect((await t.send('/vaults/v1/calendar-oauth/providers/yahoo', 'PUT', { clientId: 'x' })).status).toBe(400)
    expect((await t.send('/vaults/v1/calendar-oauth/providers/google', 'PUT', { clientId: 'x'.repeat(513) })).status).toBe(400)
    expect((await t.send('/vaults/v1/calendar-oauth/providers/google', 'PUT', { clientId: 'x', clientSecret: 's'.repeat(2049) })).status).toBe(400)
    expect((await t.send('/vaults/nope/calendar-oauth/providers/google', 'PUT', { clientId: 'x' })).status).toBe(404)
    expect(t.providers.set).toHaveBeenCalledTimes(1)
  })

  it('no longer has the admin routes', async () => {
    const admin = build('admin')
    expect((await admin.send('/admin/calendar-oauth/providers', 'GET')).status).toBe(404)
    expect((await admin.send('/calendar-oauth/providers', 'GET')).status).toBe(404)
  })
})
describe('calendar route access levels', () => {
  it('are owner-only', () => {
    expect(resolveRequiredLevel('GET', '/calendar/accounts')).toBe('owner')
    expect(resolveRequiredLevel('DELETE', '/calendar/accounts/aaaaaaaaaaaa')).toBe('owner')
    expect(resolveRequiredLevel('GET', '/calendar/calendars')).toBe('owner')
    expect(resolveRequiredLevel('GET', '/calendar/events')).toBe('owner')
    expect(resolveRequiredLevel('POST', '/calendar-oauth/start')).toBe('owner')
    expect(resolveRequiredLevel('GET', '/calendar-oauth/providers')).toBe('owner')
    expect(resolveRequiredLevel('PUT', '/calendar-oauth/providers/google')).toBe('owner')
  })
})
