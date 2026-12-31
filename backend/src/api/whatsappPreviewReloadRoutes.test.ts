import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { WhatsAppNotConnectedError } from '../whatsapp/index.js'
import type { WhatsAppService } from '../whatsapp/index.js'
import { createWhatsAppRoutes } from './whatsappRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const url = `/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/previews/reload`
const running = { state: 'running', missing: 3, filled: 0, reason: null }

function setup(service: object) {
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => {
    if (c.req.header('x-user') !== 'none') c.set('session', { userId: 'u1' })
    await next()
  })
  app.route('/api/v1', createWhatsAppRoutes({ service: service as WhatsAppService, logger }))
  return app
}

describe('whatsapp preview reload routes', () => {
  it('starts a run and reads its state, for the signed-in owner only', async () => {
    const reloadPreviews = vi.fn(async () => running)
    const previewReloadStatus = vi.fn(async () => ({ ...running, state: 'done', reason: 'no_more_history' }))
    const app = setup({ reloadPreviews, previewReloadStatus })
    const started = await app.request(url, { method: 'POST' })
    expect(started.status).toBe(200)
    expect(await started.json()).toEqual(running)
    expect(reloadPreviews).toHaveBeenCalledWith('u1', CHAT)
    expect(await (await app.request(url)).json()).toMatchObject({ state: 'done', reason: 'no_more_history' })
    expect((await app.request(url, { method: 'POST', headers: { 'x-user': 'none' } })).status).toBeGreaterThanOrEqual(401)
  })

  it('answers with the reason when WhatsApp is not connected', async () => {
    const app = setup({ reloadPreviews: vi.fn(async () => { throw new WhatsAppNotConnectedError() }) })
    const res = await app.request(url, { method: 'POST' })
    expect(res.status).toBeGreaterThanOrEqual(400)
    expect(JSON.stringify(await res.json())).toContain('nicht verbunden')
  })
})
