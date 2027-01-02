import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { ILogger } from '../logger/index.js'
import { WhatsAppChatNotFoundError, WhatsAppConfigError, WhatsAppMediaUnavailableError, WhatsAppNotConnectedError, WhatsAppVaultNotFoundError } from '../whatsapp/index.js'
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
    reset: vi.fn(async () => STATUS),
    deleteMessage: vi.fn(async () => {}),
    getAvatar: vi.fn(async () => null),
    getPresence: vi.fn(async () => ({ online: false, lastSeen: 1_700_000_000 })),
    getContact: vi.fn(async () => ({ id: CHAT, name: 'Anna', nameKind: 'book', isGroup: false, phone: '4915112345678', about: 'Hi' })),
    listChats: vi.fn(async () => []),
    getMessages: vi.fn(async () => ({ messages: [], hasMore: false })),
    importNow: vi.fn(async () => ({ chats: 1, messages: 2, files: 1 })),
    getMedia: vi.fn(async () => ({ data: Buffer.from('img'), mime: 'image/png', inline: true, name: 'M1.png' })),
    sendText: vi.fn(async () => {}),
    markRead: vi.fn(async () => {}),
    sendFile: vi.fn(async () => {}),
    loadMedia: vi.fn(async () => ({ file: 'M1.jpg', mime: 'image/jpeg', size: 4 })),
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
    expect(service.importNow).toHaveBeenCalledWith(U, undefined, undefined)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ chatId: CHAT }) })).status).toBe(200)
    expect(service.importNow).toHaveBeenLastCalledWith(U, CHAT, undefined)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: '{"chatId":"x"}' })).status).toBe(400)
    // Chosen messages need a chat, and each id must look like a WhatsApp id.
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ messageIds: ['A1'] }) })).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ chatId: CHAT, messageIds: ['../x'] }) })).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ chatId: CHAT, messageIds: [] }) })).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/import', { method: 'POST', body: JSON.stringify({ chatId: CHAT, messageIds: ['A1', 'B-2'] }) })).status).toBe(200)
    expect(service.importNow).toHaveBeenLastCalledWith(U, CHAT, ['A1', 'B-2'])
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

  it('sends a text as an answer to a message', async () => {
    const { app, service } = setup()
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { method: 'POST', body: '{"text":"Ja","replyTo":"Q1"}' })
    expect(res.status).toBe(204)
    expect(service.sendText).toHaveBeenCalledWith(U, CHAT, 'Ja', 'Q1')
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send`, { method: 'POST', body: '{"text":"Ja","replyTo":"../x"}' })).status).toBe(400)
  })

  it('sends a file from a form with caption and reply, and refuses a form without a file', async () => {
    const { app, service } = setup()
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send-file`
    const form = new FormData()
    form.set('file', new File([new Uint8Array([1, 2, 3])], 'Foto.png', { type: 'image/png' }))
    form.set('caption', 'Urlaub')
    form.set('replyTo', 'Q1')
    expect((await app.request(url, { method: 'POST', body: form })).status).toBe(204)
    expect(service.sendFile).toHaveBeenCalledWith(U, CHAT, { data: Buffer.from([1, 2, 3]), name: 'Foto.png', mime: 'image/png' }, 'Urlaub', 'Q1')
    const noFile = new FormData()
    noFile.set('caption', 'x')
    expect((await app.request(url, { method: 'POST', body: noFile })).status).toBe(400)
    const badReply = new FormData()
    badReply.set('file', new File(['x'], 'a.txt'))
    badReply.set('replyTo', '../x')
    expect((await app.request(url, { method: 'POST', body: badReply })).status).toBe(400)
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/send-file', { method: 'POST', body: form })).status).toBe(400)
  })

  it('refuses a file that is far over the limit before it is read', async () => {
    const { app, service } = setup()
    const form = new FormData()
    form.set('file', new File([new Uint8Array(26 * 1024 * 1024 + 200_000)], 'gross.bin'))
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/send-file`, { method: 'POST', body: form })
    expect(res.status).toBe(413)
    expect(service.sendFile).not.toHaveBeenCalled()
  })

  it('fetches an old medium and answers 502 when WhatsApp cannot deliver it, 409 when not connected', async () => {
    const { app, service } = setup()
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/M1/media`
    const res = await app.request(url, { method: 'POST' })
    expect(await res.json()).toEqual({ mime: 'image/jpeg', size: 4 })
    expect(service.loadMedia).toHaveBeenCalledWith(U, CHAT, 'M1')
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/..%2Fx/media`, { method: 'POST' })).status).toBe(400)
    const gone = setup({ loadMedia: vi.fn(async () => { throw new WhatsAppMediaUnavailableError() }) })
    expect((await gone.app.request(url, { method: 'POST' })).status).toBe(502)
    const off = setup({ loadMedia: vi.fn(async () => { throw new WhatsAppNotConnectedError() }) })
    expect((await off.app.request(url, { method: 'POST' })).status).toBe(409)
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
    expect(service.sendText).toHaveBeenCalledWith(U, CHAT, 'Hallo', undefined)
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

  it('answers 204, not 404, when a chat has no picture or is not stored', async () => {
    const { app } = setup()
    expect((await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/avatar`)).status).toBe(204)
    const gone = setup({ getAvatar: vi.fn(async () => { throw new WhatsAppChatNotFoundError() }) })
    expect((await gone.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/avatar`)).status).toBe(204)
    const some = setup({ getAvatar: vi.fn(async () => Buffer.from([0xff, 0xd8, 0xff])) })
    const ok = await some.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/avatar`)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/jpeg')
  })

  it('deletes a message with a scope and refuses a missing or unknown one', async () => {
    const { app, service } = setup()
    const url = `/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/messages/M1`
    expect((await app.request(`${url}?scope=me`, { method: 'DELETE' })).status).toBe(204)
    expect(service.deleteMessage).toHaveBeenCalledWith(U, CHAT, 'M1', 'me')
    expect((await app.request(`${url}?scope=everyone`, { method: 'DELETE' })).status).toBe(204)
    expect((await app.request(url, { method: 'DELETE' })).status).toBe(400)
    expect((await app.request(`${url}?scope=all`, { method: 'DELETE' })).status).toBe(400)
    expect((await app.request(`${url}?scope=me`, { method: 'DELETE', headers: { 'x-user': 'none' } })).status).toBe(401)
  })

  it('resets the link and its data', async () => {
    const { app, service } = setup()
    expect((await app.request('/api/v1/whatsapp/reset', { method: 'POST' })).status).toBe(200)
    expect(service.reset).toHaveBeenCalledWith(U)
    expect((await app.request('/api/v1/whatsapp/reset', { method: 'POST', headers: { 'x-user': 'none' } })).status).toBe(401)
  })

  it('reads the presence, and answers "nothing known" without a connection', async () => {
    const { app, service } = setup()
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/presence`)
    expect(await res.json()).toEqual({ presence: { online: false, lastSeen: 1_700_000_000 } })
    expect(service.getPresence).toHaveBeenCalledWith(U, CHAT)
    const off = setup({ getPresence: vi.fn(async () => { throw new WhatsAppNotConnectedError() }) })
    const none = await off.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/presence`)
    expect(none.status).toBe(200)
    expect(await none.json()).toEqual({ presence: null })
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/presence')).status).toBe(400)
  })

  it('reads the contact of a chat', async () => {
    const { app } = setup()
    const res = await app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/contact`)
    expect(await res.json()).toMatchObject({ name: 'Anna', phone: '4915112345678', about: 'Hi' })
    expect((await app.request('/api/v1/whatsapp/chats/..%2Fx/contact')).status).toBe(400)
    const missing = setup({ getContact: vi.fn(async () => { throw new WhatsAppChatNotFoundError() }) })
    expect((await missing.app.request(`/api/v1/whatsapp/chats/${encodeURIComponent(CHAT)}/contact`)).status).toBe(404)
  })
})
