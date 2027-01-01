import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { ChatStore } from './chat-store.js'
import { WhatsAppConfigStore } from './config-store.js'
import { WhatsAppChatNotFoundError, WhatsAppMessageNotFoundError } from './errors.js'
import { MediaStore } from './media-store.js'
import { WhatsAppService } from './service.js'
import { thumbFileName } from './media.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const keyManager: IModuleSecretKeyManager = { loadOrCreate: async () => {}, encrypt: (p) => ({ iv: '', ciphertext: p }), decrypt: (_i, c) => c }
const U = 'u1'
const CHAT = '4915112345678@s.whatsapp.net'
const msg = (id: string, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts: 1_700_000_000, fromMe: false, sender: CHAT, kind: 'text', text: id, ...extra })

describe('WhatsAppService with a message deleted for everyone (audit 1: follow-up B)', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-service-del-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function setup() {
    const service = new WhatsAppService({
      config: new WhatsAppConfigStore(dir, logger),
      ownsVault: () => true,
      vault: { readText: async () => null, writeText: async () => {}, writeBinaryIfAbsent: async () => true },
      keyManager,
      dataDir: dir,
      logger,
      hooks: { fileWritten: vi.fn(), changed: vi.fn() },
      publish: vi.fn(),
      autoImportDelayMs: 20,
    })
    const store = (service as unknown as { chatsOf: (u: string) => ChatStore }).chatsOf(U)
    await store.upsertChat(CHAT, { name: 'Anna' })
    await store.addMessages(CHAT, [msg('IMG', { kind: 'image', media: { file: 'IMG.jpg', mime: 'image/jpeg', size: 3 }, thumb: true }), msg('LIVE', { text: 'lebt' })])
    const media = new MediaStore(join(dir, 'whatsapp', 'media', U))
    await media.save(CHAT, 'IMG.jpg', Buffer.from('jpg'))
    await media.save(CHAT, thumbFileName('IMG'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    await store.flush()
    return { service, store }
  }

  it('serves no medium and no preview of a deleted message, and still serves a live one', async () => {
    const { service, store } = await setup()
    expect((await service.getMedia(U, CHAT, 'IMG')).name).toBe('IMG.jpg')
    expect((await service.getThumb(U, CHAT, 'IMG')).length).toBeGreaterThan(0)
    await store.setContentChange(CHAT, 'IMG', { kind: 'revoke', text: '', sender: CHAT })
    await expect(service.getMedia(U, CHAT, 'IMG')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.getThumb(U, CHAT, 'IMG')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.loadMedia(U, CHAT, 'IMG')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
  })

  it('does not quote the text of a deleted message and does not react to it', async () => {
    const { service, store } = await setup()
    const session = (service as unknown as { entry: (u: string) => { session: Record<string, unknown> } }).entry(U).session
    session.sendText = vi.fn(async () => {})
    session.sendReaction = vi.fn(async () => {})
    await service.sendText(U, CHAT, 'Antwort', 'LIVE')
    await store.setContentChange(CHAT, 'LIVE', { kind: 'revoke', text: '', sender: CHAT })
    await expect(service.sendText(U, CHAT, 'Antwort', 'LIVE')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.sendReaction(U, CHAT, 'LIVE', '👍')).rejects.toBeInstanceOf(WhatsAppMessageNotFoundError)
  })
})
