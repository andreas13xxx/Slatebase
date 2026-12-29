import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { OwnTracksConfigError, OwnTracksVaultNotFoundError } from '../owntracks/index.js'
import type { IOwnTracksService } from '../owntracks/index.js'
import { createOwnTracksRoutes, parseCredentials } from './owntracksRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const V = '0123456789ab'
const U = '3f2b1c4e-5a6d-4e7f-8a9b-0c1d2e3f4a5b'
const basic = (user: string, token: string): string => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`

function setup(overrides: Partial<IOwnTracksService> = {}, limits: { failuresPerWindow?: number; requestsPerMinute?: number } = {}) {
  const service = {
    getConfig: vi.fn(async () => ({ tokenSet: true })),
    setConfig: vi.fn(async () => ({ tokenSet: true })),
    createToken: vi.fn(async () => 'tok'),
    removeToken: vi.fn(async () => {}),
    verifyToken: vi.fn(async (_o: string, t: string) => t === 'good'),
    ownerOfFeedId: vi.fn((id: string) => (id === V || id === U ? U : null)),
    targetOf: vi.fn(async () => V),
    ingest: vi.fn(async () => 'stored' as const),
    getStatus: vi.fn(async () => ({})),
    getRecent: vi.fn(() => []),
    listPlaces: vi.fn(async () => []),
    startRewriteAll: vi.fn(async () => ({ total: 0 })),
    ...overrides,
  } as unknown as IOwnTracksService
  const app = new Hono<{ Variables: { clientIp: string; session: unknown } }>()
  app.use('*', async (c, next) => {
    if (c.req.header('x-user') !== 'none') (c as unknown as { set: (k: string, v: unknown) => void }).set('session', { userId: U })
    c.set('clientIp', c.req.header('x-ip') ?? '10.0.0.1')
    await next()
  })
  app.route('/api/v1', createOwnTracksRoutes({ service, logger, ...limits }))
  const post = (auth: string | undefined, body: unknown = { _type: 'location' }, extra: Record<string, string> = {}) =>
    app.request(`/api/v1/owntracks/${V}`, {
      method: 'POST',
      headers: { ...(auth ? { authorization: auth } : {}), 'content-type': 'application/json', ...extra },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  return { app, service, post }
}

describe('parseCredentials', () => {
  it('reads Basic and Bearer', () => {
    expect(parseCredentials(basic('ph', 'tok'))).toEqual({ token: 'tok', user: 'ph' })
    expect(parseCredentials('Bearer tok')).toEqual({ token: 'tok', user: undefined })
    expect(parseCredentials(basic('', 'tok'))).toEqual({ token: 'tok', user: undefined })
  })
  it('refuses the rest', () => {
    for (const h of [undefined, '', 'Basic', 'Basic !!', `Basic ${Buffer.from('nocolon').toString('base64')}`, `Basic ${Buffer.from('u:').toString('base64')}`, 'Digest x', 'Bearer ']) {
      expect(parseCredentials(h)).toBeNull()
    }
  })
})

describe('POST /owntracks/:id', () => {
  it('answers [] and passes the device name', async () => {
    const { post, service } = setup()
    const res = await post(basic('phone', 'good'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([])
    expect(service.verifyToken).toHaveBeenCalledWith(U, 'good')
    expect(service.ingest).toHaveBeenCalledWith(V, { _type: 'location' }, 'phone')
  })

  it('takes the device from X-Limit-D for Bearer', async () => {
    const { post, service } = setup()
    await post('Bearer good', { _type: 'location' }, { 'x-limit-d': 'tab' })
    expect(service.ingest).toHaveBeenCalledWith(V, expect.anything(), 'tab')
  })

  it('answers 401 for no credentials, a wrong token and a bad id alike', async () => {
    const { post, app, service } = setup()
    const a = await post(undefined)
    const b = await post(basic('p', 'bad'))
    const c = await app.request('/api/v1/owntracks/zzzzzzzzzzzz', { method: 'POST', headers: { authorization: basic('p', 'good') }, body: '{}' })
    expect([a.status, b.status, c.status]).toEqual([401, 401, 401])
    expect(((await a.json()) as { message: string }).message).toBe(((await b.json()) as { message: string }).message)
    expect(service.ingest).not.toHaveBeenCalled()
  })

  it('locks an IP out after repeated failures, others stay free', async () => {
    const { post } = setup({}, { failuresPerWindow: 3 })
    for (let i = 0; i < 3; i++) await post(basic('p', 'bad'))
    expect((await post(basic('p', 'good'))).status).toBe(429)
    expect((await post(basic('p', 'good'), undefined, { 'x-ip': '10.0.0.9' })).status).toBe(200)
  })

  it('limits requests per user', async () => {
    const { post } = setup({}, { requestsPerMinute: 2 })
    await post(basic('p', 'good'))
    await post(basic('p', 'good'))
    expect((await post(basic('p', 'good'))).status).toBe(429)
  })

  it('answers [] for a body that is not JSON, and 413 for a big one', async () => {
    const { post, service } = setup()
    const res = await post(basic('p', 'good'), 'not json')
    expect(res.status).toBe(200)
    expect(service.ingest).toHaveBeenCalledWith(V, 'not json', 'p')
    expect((await post(basic('p', 'good'), 'x'.repeat(70 * 1024))).status).toBe(413)
  })

  it('accepts the user id as address and still the id of an old vault address', async () => {
    const { app, service } = setup()
    const res = await app.request(`/api/v1/owntracks/${U}`, { method: 'POST', headers: { authorization: basic('p', 'good') }, body: '{}' })
    expect(res.status).toBe(200)
    expect(service.ownerOfFeedId).toHaveBeenCalledWith(U)
  })

  it('answers 409 when the token is right but no target vault is chosen', async () => {
    const { post, service } = setup({ targetOf: vi.fn(async () => { throw new OwnTracksConfigError('kein Ziel') }) })
    const res = await post(basic('p', 'good'))
    expect(res.status).toBe(409)
    expect(service.ingest).not.toHaveBeenCalled()
  })

  it('answers 500 when storing fails, so the phone retries', async () => {
    const { post } = setup({ ingest: vi.fn(async () => { throw new Error('disk') }) })
    expect((await post(basic('p', 'good'))).status).toBe(500)
  })
})

describe('user routes', () => {
  it('reads and saves settings, makes and removes the token', async () => {
    const { app, service } = setup()
    expect((await app.request('/api/v1/owntracks/config')).status).toBe(200)
    expect(service.getConfig).toHaveBeenCalledWith(U)
    const put = await app.request('/api/v1/owntracks/config', { method: 'PUT', body: JSON.stringify({ minStayMinutes: 20, vaultId: V }) })
    expect(put.status).toBe(200)
    expect(service.setConfig).toHaveBeenCalledWith(U, { minStayMinutes: 20, vaultId: V })
    const tok = await app.request('/api/v1/owntracks/token', { method: 'POST' })
    expect(await tok.json()).toEqual({ token: 'tok' })
    expect(tok.headers.get('cache-control')).toBe('no-store')
    expect((await app.request('/api/v1/owntracks/token', { method: 'DELETE' })).status).toBe(204)
    expect((await app.request('/api/v1/owntracks/status')).status).toBe(200)
    expect(service.getStatus).toHaveBeenCalledWith(V)
    expect((await app.request('/api/v1/owntracks/recent')).status).toBe(200)
    expect((await app.request('/api/v1/owntracks/places')).status).toBe(200)
    expect((await app.request('/api/v1/owntracks/rewrite', { method: 'POST' })).status).toBe(202)
  })

  it('answers 401 without a session', async () => {
    const { app } = setup()
    for (const path of ['config', 'status', 'places']) {
      expect((await app.request(`/api/v1/owntracks/${path}`, { headers: { 'x-user': 'none' } })).status).toBe(401)
    }
  })

  it('refuses unknown keys, bad JSON and a bad vault id', async () => {
    const { app } = setup()
    const put = (body: string) => app.request('/api/v1/owntracks/config', { method: 'PUT', body })
    expect((await put('{"evil":1}')).status).toBe(400)
    expect((await put('{{')).status).toBe(400)
    expect((await put('{"vaultId":"nope"}')).status).toBe(400)
  })

  it('answers 404 for a foreign target vault and 400 for a setting error', async () => {
    const foreign = setup({ setConfig: vi.fn(async () => { throw new OwnTracksVaultNotFoundError() }) })
    expect((await foreign.app.request('/api/v1/owntracks/config', { method: 'PUT', body: `{"vaultId":"${V}"}` })).status).toBe(404)
    const bad = setup({ setConfig: vi.fn(async () => { throw new OwnTracksConfigError('nein') }) })
    const res = await bad.app.request('/api/v1/owntracks/config', { method: 'PUT', body: '{"dailyNote":true}' })
    expect(res.status).toBe(400)
    expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_ERROR')
  })

  it('answers 400 on vault routes while no target vault is chosen', async () => {
    const { app } = setup({ targetOf: vi.fn(async () => { throw new OwnTracksConfigError('Wähle zuerst') }) })
    expect((await app.request('/api/v1/owntracks/status')).status).toBe(400)
  })
})
