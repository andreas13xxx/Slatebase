import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { WhatsAppChatNotFoundError } from '../whatsapp/index.js'
import type { WhatsAppService } from '../whatsapp/index.js'
import { createWhatsAppRoutes } from './whatsappRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const url = (id: string): string => `/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/${id}/thumb`

function setup(getThumb: unknown) {
  const service = { getThumb } as unknown as WhatsAppService
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => {
    if (c.req.header('x-user') !== 'none') c.set('session', { userId: 'u1' })
    await next()
  })
  app.route('/api/v1', createWhatsAppRoutes({ service, logger }))
  return { app, getThumb }
}

describe('whatsapp preview route', () => {
  it('serves the preview as image/jpeg with nosniff, for the signed-in owner only', async () => {
    const { app, getThumb } = setup(vi.fn(async () => Buffer.from([0xff, 0xd8, 1])))
    const res = await app.request(url('M1'))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(getThumb).toHaveBeenCalledWith('u1', CHAT, 'M1')
    expect((await app.request(url('M1'), { headers: { 'x-user': 'none' } })).status).toBeGreaterThanOrEqual(401)
  })

  it('answers 404 without a preview and 400 for a bad message id', async () => {
    const { app } = setup(vi.fn(async () => { throw new WhatsAppChatNotFoundError() }))
    expect((await app.request(url('M1'))).status).toBe(404)
    expect((await app.request(url('..%2Fx'))).status).toBe(400)
  })
})
