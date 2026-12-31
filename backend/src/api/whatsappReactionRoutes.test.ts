import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { WhatsAppChatNotFoundError, WhatsAppMessageNotFoundError, WhatsAppNotConnectedError, WhatsAppRateLimitedError } from '../whatsapp/index.js'
import type { WhatsAppService } from '../whatsapp/index.js'
import { createWhatsAppRoutes } from './whatsappRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const CHAT = '4915112345678@s.whatsapp.net'
const url = (chat = CHAT, message = 'ABC123') => `/api/v1/whatsapp/chats/${encodeURIComponent(chat)}/messages/${message}/reaction`

function setup(sendReaction = vi.fn(async () => {})) {
  const service = { sendReaction } as unknown as WhatsAppService
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => {
    if (c.req.header('x-user') !== 'none') c.set('session', { userId: 'u1' })
    await next()
  })
  app.route('/api/v1', createWhatsAppRoutes({ service, logger }))
  const put = (body: unknown, path = url(), headers: Record<string, string> = {}) => app.request(path, { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers })
  return { put, sendReaction }
}

describe('PUT /whatsapp/chats/:chatId/messages/:messageId/reaction', () => {
  it('sends the reaction for the signed-in user, and the empty text takes it back', async () => {
    const { put, sendReaction } = setup()
    expect((await put({ emoji: '👍' })).status).toBe(204)
    expect(sendReaction).toHaveBeenCalledWith('u1', CHAT, 'ABC123', '👍')
    expect((await put({ emoji: '' })).status).toBe(204)
    expect(sendReaction).toHaveBeenLastCalledWith('u1', CHAT, 'ABC123', '')
  })

  it('needs a session', async () => {
    const { put, sendReaction } = setup()
    expect((await put({ emoji: '👍' }, url(), { 'x-user': 'none' })).status).toBe(401)
    expect(sendReaction).not.toHaveBeenCalled()
  })

  it('validates ids and body', async () => {
    const { put, sendReaction } = setup()
    for (const body of [{ emoji: 'hallo' }, { emoji: '👍'.repeat(20) }, { emoji: 5 }, {}, { emoji: '👍', extra: 1 }, 'no json']) expect((await put(body)).status).toBe(400)
    expect((await put({ emoji: '👍' }, url('..%2Fx'))).status).toBe(400)
    expect((await put({ emoji: '👍' }, url(CHAT, 'a%20b'))).status).toBe(400)
    expect(sendReaction).not.toHaveBeenCalled()
  })

  it('maps the errors: unknown chat 404, not connected 409, too fast 429', async () => {
    const cases: Array<[Error, number]> = [[new WhatsAppChatNotFoundError(), 404], [new WhatsAppMessageNotFoundError(), 404], [new WhatsAppNotConnectedError(), 409], [new WhatsAppRateLimitedError(), 429]]
    for (const [error, status] of cases) {
      const { put } = setup(vi.fn(async () => { throw error }))
      const res = await put({ emoji: '👍' })
      expect(res.status).toBe(status)
      expect(await res.json()).toMatchObject({ code: error instanceof WhatsAppMessageNotFoundError ? 'MESSAGE_NOT_FOUND' : error instanceof WhatsAppChatNotFoundError ? 'CHAT_NOT_FOUND' : expect.any(String) })
    }
  })
})
