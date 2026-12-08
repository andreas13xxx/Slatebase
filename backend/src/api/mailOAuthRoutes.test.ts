import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Hono } from 'hono'
import { createMailOAuthRoutes } from './mailOAuthRoutes.js'
import { MailOAuthError } from '../mail-import/index.js'
import type { ILogger } from '../logger/index.js'

function build() {
  const service = {
    availableProviders: vi.fn().mockResolvedValue([{ provider: 'google', configured: true }]),
    start: vi.fn().mockResolvedValue('https://accounts.example.invalid/auth?x=1'),
    complete: vi.fn().mockResolvedValue({ id: 'c1', username: 'me@example.invalid' }),
    redirectUri: vi.fn().mockResolvedValue('https://slate.example.invalid/mail-oauth/callback'),
  }
  const providers = {
    view: vi.fn(async (_vaultId: string, provider: string) => ({ provider, clientId: 'id', secretSet: true })),
    set: vi.fn().mockResolvedValue(undefined),
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const routes = createMailOAuthRoutes({
    service: service as never, providers: providers as never,
    vaultRegistry: { findById: (id: string) => (id === 'v1' ? { id } : undefined) } as never, logger,
  })
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => { c.set('session', { userId: 'u1', role: 'user' }); await next() })
  app.route('/api/v1', routes)
  const post = (path: string, body: unknown, method = 'POST') => app.request(`/api/v1${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return { app, service, providers, post }
}

describe('mail OAuth routes', () => {
  let t: ReturnType<typeof build>
  beforeEach(() => { t = build() })

  it('returns the vault apps without the secret, with the redirect URI to register', async () => {
    const res = await t.app.request('/api/v1/vaults/v1/mail-oauth/providers')
    const body = await res.json()
    expect(body).toEqual({ providers: [{ provider: 'google', clientId: 'id', secretSet: true, configured: true }], redirectUri: 'https://slate.example.invalid/mail-oauth/callback' })
    expect(JSON.stringify(body)).not.toMatch(/clientSecret/)
    expect(t.service.availableProviders).toHaveBeenCalledWith('v1')
    expect((await t.app.request('/api/v1/vaults/nope/mail-oauth/providers')).status).toBe(404)
  })
  it('starts a sign-in for the session user and vault', async () => {
    const res = await t.post('/vaults/v1/mail-oauth/start', { provider: 'google' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ authUrl: 'https://accounts.example.invalid/auth?x=1' })
    expect(t.service.start).toHaveBeenCalledWith({ userId: 'u1', vaultId: 'v1', provider: 'google', reauthConfigId: undefined })
  })

  it('rejects an unknown provider, an unknown vault and a malformed body', async () => {
    expect((await t.post('/vaults/v1/mail-oauth/start', { provider: 'yahoo' })).status).toBe(400)
    expect((await t.post('/vaults/nope/mail-oauth/start', { provider: 'google' })).status).toBe(404)
    expect((await t.app.request('/api/v1/vaults/v1/mail-oauth/start', { method: 'POST', body: 'x' })).status).toBe(400)
    expect(t.service.start).not.toHaveBeenCalled()
  })

  it('maps service errors to statuses without leaking internals', async () => {
    t.service.start.mockRejectedValueOnce(new MailOAuthError('MAIL_OAUTH_NOT_CONFIGURED', 'not set up'))
    expect((await t.post('/vaults/v1/mail-oauth/start', { provider: 'google' })).status).toBe(409)
    t.service.complete.mockRejectedValueOnce(new MailOAuthError('MAIL_OAUTH_STATE_INVALID', 'expired'))
    expect((await t.post('/mail-oauth/complete', { state: 'x'.repeat(40), code: 'c' })).status).toBe(400)
    t.service.complete.mockRejectedValueOnce(new Error('db password is hunter2'))
    const res = await t.post('/mail-oauth/complete', { state: 'x'.repeat(40), code: 'c' })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('hunter2')
  })

  it('completes with the session user', async () => {
    const res = await t.post('/mail-oauth/complete', { state: 'x'.repeat(40), code: 'c' })
    expect(res.status).toBe(200)
    expect(t.service.complete).toHaveBeenCalledWith({ userId: 'u1', state: 'x'.repeat(40), code: 'c' })
  })

  it('sets the vault app per vault, validates input and never echoes the secret', async () => {
    const res = await t.post('/vaults/v1/mail-oauth/providers/google', { clientId: 'id', clientSecret: 'topsecret' }, 'PUT')
    expect(res.status).toBe(200)
    expect(t.providers.set).toHaveBeenCalledWith('v1', 'google', 'id', 'topsecret')
    expect(JSON.stringify(await res.json())).not.toContain('topsecret')
    expect((await t.post('/vaults/v1/mail-oauth/providers/evil', { clientId: 'id' }, 'PUT')).status).toBe(400)
    expect((await t.post('/vaults/v1/mail-oauth/providers/google', { clientId: 'x'.repeat(513) }, 'PUT')).status).toBe(400)
    expect((await t.post('/vaults/nope/mail-oauth/providers/google', { clientId: 'id' }, 'PUT')).status).toBe(404)
    expect(t.providers.set).toHaveBeenCalledTimes(1)
  })

  it('no longer has the admin routes', async () => {
    expect((await t.app.request('/api/v1/admin/mail-oauth/providers')).status).toBe(404)
    expect((await t.app.request('/api/v1/mail-oauth/providers')).status).toBe(404)
  })
})
