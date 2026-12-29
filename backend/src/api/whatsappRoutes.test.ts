import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { WhatsAppChatNotFoundError, WhatsAppConfigError, WhatsAppNotConnectedError, WhatsAppVaultNotFoundError } from '../whatsapp/index.js'
import type { WhatsAppService } from '../whatsapp/index.js'
import { createWhatsAppRoutes } from './whatsappRoutes.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const U = 'u1'
const CHAT = '4915112345678@s.whatsapp.net'
const STATUS = { state: 'off', qr: null, linked: false, account: null, lastError: null, historyProgress: null, chats: 0, messages: 0 }

function setup(overrides: Partial<Record<keyof WhatsAppService, unknown>> = {}) {
  const service = {
    getConfig: vi.fn(async () => ({ vaultId: null, folder: 'WhatsApp', timezone: 'Europe/Berlin' })),
    setConfig: vi.fn(async () => ({ vaultId: 'abcdef012345', folder: 'WhatsApp', timezone: 'Europe/Berlin' })),
    getStatus: vi.fn(async () => STATUS),
    connect: vi.fn(async () => ({ ...STATUS, state: 'qr', qr: 'QR' })),
    disconnect: vi.fn(async () => STATUS),
    logout: vi.fn(async () => STATUS),
    listChats: vi.fn(async () => []),
    getMessages: vi.fn(async () => ({ messages: [], hasMore: false })),
    importNow: vi.fn(async () => ({ chats: 1, messages: 2, files: 1 })),
    getMedia: vi.fn(async () => ({ data: Buffer.from('img'), mime: 'image/png', inline: true, name: 'M1.png' })),
    sendText: vi.fn(async () => {}),
    markRead: vi.fn(async () => {}),
    ...overrides,
  } as unknown as WhatsAppService
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => {
    if (c.req.header('x-user') !== 'none') c.set('session', { userId: U })
    await next()
  })
  app.route('/api/v1', createWhatsAppRoutes({ service, logger }))
  return { app, service }
}

describe('whatsapp routes', () => {
  it('answers the user-level routes for the signed-in user', async () => {
    const { app, service } = setup()
    expect((await app.request('/api/v1/whatsapp/config')).status).toBe(200)
    expect(service.getConfig).toHaveBeenCalledWith(U)
    const put = await app.request('/api/v1/whatsapp/config', { method: 'PUT', body: JSON.stringify({ vaultId: 'abcdef012345', folder: 'Chats' }) })
    expect(put.status).toBe(200)
    expect(service.setConfig).toHaveBeenCalledWith(U, { vaultId: 'abcdef012345', folder: 'Chats' })
    const connect = await app.request('/api/v1/whatsapp/connect', { method: 'POST' })
    expect(((await connect.json()) as { qr: string }).qr).toBe('QR')
    expect(connect.headers.get('cache-control')).toBe('no-store')
    expect((await app.request('/api/v1/whatsapp/status')).headers.get('cache-control')).toBe('no-store')
    for (const path of ['disconnect', 'logout']) expect((await app.request(`/api/v1/whatsapp/${path}`, { method: 'POST' })).status).toBe(200)
    expect((await app.request('/api/v1/whatsapp/chats')).status).toBe(200)
  })

  it('answers 401 without a session', async () => {
    const { app } = setup()
    for (const path of ['config', 'status', 'chats']) expect((await app.request(`/api/v1/whatsapp/${path}`, { headers: { 'x-user': 'none' } })).status).toBe(401)
    expect((await app.request('/api/v1/whatsapp/connect', { method: 'POST', headers: { 'x-user': 'none' } })).status).toBe(401)
  })

  it('pages messages with validated query and refuses a bad chat id', async () => {
    const { app, service } = setup()
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages?limit=20&before=1700000000`)).status).toBe(200)
    expect(service.getMessages).toHaveBeenCalledWith(U, CHAT, 20, 1_700_000_000)
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)).status).toBe(200)
    expect(service.getMessages).toHaveBeenLastCalledWith(U, CHAT, 50, undefined)
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/messages')).status).toBe(400)
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages?limit=9999`)).status).toBe(400)
  })

  it('validates settings and the import body', async () => {
    const { app, service } = setup()
    const put = (body: string) => app.request('/api/v1/whatsapp/config', { method: 'PUT', body })
    expect((await put('{"evil":1}')).status).toBe(400)
    expect((await put('{{')).status).toBe(400)
    expect((await put('{"vaultId":"nope"}')).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST' })).status).toBe(200)
    expect(service.importNow).toHaveBeenCalledWith(U, undefined)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ chatId: CHAT }) })).status).toBe(200)
    expect(service.importNow).toHaveBeenLastCalledWith(U, CHAT)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: '{"chatId":"x"}' })).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: '{{' })).status).toBe(400)
  })

  it('serves a medium with the stored type, a strict policy and nosniff', async () => {
    const { app, service } = setup()
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/M1/media`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-disposition')).toBe('inline; filename="M1.png"')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('img')
    expect(service.getMedia).toHaveBeenCalledWith(U, CHAT, 'M1')
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/..%2Fx/media`)).status).toBe(400)
  })

  it('serves what is not safe inline as a download', async () => {
    const { app } = setup({ getMedia: vi.fn(async () => ({ data: Buffer.from('x'), mime: 'application/octet-stream', inline: false, name: 'M2.bin' })) })
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/M2/media`)
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="M2.bin"')
  })

  it('marks a chat read and answers 404 for an unknown chat', async () => {
    const { app, service } = setup()
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/read`, { method: 'POST' })).status).toBe(204)
    expect(service.markRead).toHaveBeenCalledWith(U, CHAT)
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/read', { method: 'POST' })).status).toBe(400)
    const unknown = setup({ markRead: vi.fn(async () => { throw new WhatsAppChatNotFoundError() }) })
    expect((await unknown.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/read`, { method: 'POST' })).status).toBe(404)
  })

  it('saves the automatic import switch', async () => {
    const { app, service } = setup()
    const put = await app.request('/api/v1/whatsapp/config', { method: 'PUT', body: '{"autoImport":true}' })
    expect(put.status).toBe(200)
    expect(service.setConfig).toHaveBeenCalledWith(U, { autoImport: true })
    expect((await app.request('/api/v1/whatsapp/config', { method: 'PUT', body: '{"autoImport":"ja"}' })).status).toBe(400)
  })

  it('sends a text, validates the body, and answers 409 when the phone is not connected', async () => {
    const { app, service } = setup()
    const post = (body: string) => app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { method: 'POST', body })
    expect((await post('{"text":"Hallo"}')).status).toBe(204)
    expect(service.sendText).toHaveBeenCalledWith(U, CHAT, 'Hallo')
    expect((await post('{"text":""}')).status).toBe(400)
    expect((await post('{"text":"x","evil":1}')).status).toBe(400)
    expect((await post('{{')).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/send', { method: 'POST', body: '{"text":"x"}' })).status).toBe(400)
    const off = setup({ sendText: vi.fn(async () => { throw new WhatsAppNotConnectedError() }) })
    const res = await off.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { method: 'POST', body: '{"text":"x"}' })
    expect(res.status).toBe(409)
    expect(((await res.json()) as { code: string }).code).toBe('WHATSAPP_NOT_CONNECTED')
  })

  it('maps errors: 404 for a foreign vault or unknown chat, 400 for a setting, 500 for the rest', async () => {
    expect((await setup({ setConfig: vi.fn(async () => { throw new WhatsAppVaultNotFoundError() }) }).app.request('/api/v1/whatsapp/config', { method: 'PUT', body: '{"vaultId":"abcdef012345"}' })).status).toBe(404)
    expect((await setup({ getMessages: vi.fn(async () => { throw new WhatsAppChatNotFoundError() }) }).app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages`)).status).toBe(404)
    expect((await setup({ importNow: vi.fn(async () => { throw new WhatsAppConfigError('kein Ziel') }) }).app.request('/api/v1/whatsapp/import', { method: 'POST' })).status).toBe(400)
    const boom = await setup({ connect: vi.fn(async () => { throw new Error('socket') }) }).app.request('/api/v1/whatsapp/connect', { method: 'POST' })
    expect(boom.status).toBe(500)
    expect(JSON.stringify(await boom.json())).not.toContain('socket')
  })
})
