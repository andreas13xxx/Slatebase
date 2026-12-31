import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { ChatStore } from './chat-store.js'
import { WhatsAppConfigStore } from './config-store.js'
import { WhatsAppChatNotFoundError, WhatsAppMessageNotFoundError, WhatsAppNotConnectedError } from './errors.js'
import { WhatsAppService } from './service.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const keyManager: IModuleSecretKeyManager = { loadOrCreate: async () => {}, encrypt: (p) => ({ iv: '', ciphertext: p }), decrypt: (_i, c) => c }
const U = 'u1'
const CHAT = '4915112345678@s.whatsapp.net'

describe('WhatsAppService.sendReaction', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-service-react-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function open() {
    const publish = vi.fn()
    const service = new WhatsAppService({
      config: new WhatsAppConfigStore(dir, logger), ownsVault: () => true,
      vault: { readText: async () => null, writeText: async () => {}, writeBinaryIfAbsent: async () => true },
      keyManager, dataDir: dir, logger, publish,
    })
    const store = new ChatStore(join(dir, 'whatsapp', 'chats', U), logger)
    await store.upsertChat(CHAT, { name: 'Anna' })
    await store.addMessages(CHAT, [{ id: 'a', ts: 10, fromMe: false, sender: CHAT, kind: 'text', text: 'a', origin: { chat: '111@lid' } }])
    await store.flush()
    const session = (service as unknown as { entry: (u: string) => { session: Record<string, unknown> } }).entry(U).session
    const sendReaction = vi.fn(async (..._args: unknown[]) => {})
    session.sendReaction = sendReaction
    return { service, sendReaction, publish, store }
  }

  it('sends with the stored record (origin included), stores the own reaction and tells the client', async () => {
    const { service, sendReaction, publish } = await open()
    await service.sendReaction(U, CHAT, 'a', '👍')
    expect(sendReaction).toHaveBeenCalledWith(CHAT, expect.objectContaining({ id: 'a', origin: { chat: '111@lid' } }), '👍')
    expect(publish).toHaveBeenCalledWith(U, { kind: 'message', chatId: CHAT })
    const fresh = new ChatStore(join(dir, 'whatsapp', 'chats', U), logger)
    expect((await fresh.getMessages(CHAT, 5)).messages[0]?.reactions).toEqual([{ sender: 'me', emoji: '👍', ts: expect.any(Number) }])
    await service.sendReaction(U, CHAT, 'a', '')
    expect((await new ChatStore(join(dir, 'whatsapp', 'chats', U), logger).getMessages(CHAT, 5)).messages[0]?.reactions).toBeUndefined()
  })

  it('refuses an unknown chat or message, and a flood of reactions', async () => {
    const { service, sendReaction } = await open()
    await expect(service.sendReaction(U, 'nobody@s.whatsapp.net', 'a', '👍')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.sendReaction(U, CHAT, 'zzz', '👍')).rejects.toBeInstanceOf(WhatsAppMessageNotFoundError)
    for (let i = 0; i < 10; i++) await service.sendReaction(U, CHAT, 'a', i % 2 ? '😂' : '❤')
    await expect(service.sendReaction(U, CHAT, 'a', '🙏')).rejects.toThrow(/höchstens 10 pro Minute/)
    expect(sendReaction).toHaveBeenCalledTimes(10)
  })

  it('says so when the phone is not connected', async () => {
    const { service } = await open()
    const entry = (service as unknown as { entry: (u: string) => { session: Record<string, unknown> } }).entry(U)
    delete entry.session['sendReaction'] // back to the real method of a session that is not open
    await expect(service.sendReaction(U, CHAT, 'a', '👍')).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
  })
})
