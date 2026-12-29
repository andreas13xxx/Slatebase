import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { ChatStore } from './chat-store.js'
import { WhatsAppConfigStore } from './config-store.js'
import { WhatsAppChatNotFoundError, WhatsAppConfigError, WhatsAppNotConnectedError, WhatsAppVaultNotFoundError } from './errors.js'
import { MediaStore } from './media-store.js'
import { WhatsAppService } from './service.js'
import type { WhatsAppMessage } from './types.js'

const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
const keyManager: IModuleSecretKeyManager = { loadOrCreate: async () => {}, encrypt: (p) => ({ iv: '', ciphertext: p }), decrypt: (_i, c) => c }
const U = 'u1'
const V = 'abcdef012345'
const CHAT = '4915112345678@s.whatsapp.net'
const T = Date.UTC(2026, 2, 10, 12, 0, 0) / 1000
const msg = (id: string, ts: number): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT, kind: 'text', text: id })

describe('WhatsAppService', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-service-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  function setup(options: { autoImportDelayMs?: number } = {}) {
    const files = new Map<string, string>()
    const hooks = { fileWritten: vi.fn(), changed: vi.fn() }
    const publish = vi.fn()
    const service = new WhatsAppService({
      config: new WhatsAppConfigStore(dir, logger),
      ownsVault: (ownerId, vaultId) => ownerId === U && vaultId === V,
      vault: { readText: async (_v, p) => files.get(p) ?? null, writeText: async (_v, p, c) => { files.set(p, c) }, writeBinaryIfAbsent: async () => true },
      keyManager,
      dataDir: dir,
      logger,
      hooks,
      publish,
      autoImportDelayMs: options.autoImportDelayMs ?? 20,
    })
    const seed = async (): Promise<void> => {
      const store = new ChatStore(join(dir, 'whatsapp', 'chats', U), logger)
      await store.upsertChat(CHAT, { name: 'Anna' })
      await store.addMessages(CHAT, [msg('a', T), msg('b', T + 60)])
      await store.flush()
    }
    return { service, files, hooks, seed, publish }
  }

  it('accepts an own vault as target and refuses a foreign one', async () => {
    const { service } = setup()
    expect((await service.setConfig(U, { vaultId: V })).vaultId).toBe(V)
    await expect(service.setConfig(U, { vaultId: '000000000000' })).rejects.toBeInstanceOf(WhatsAppVaultNotFoundError)
    await expect(service.setConfig('someone', { vaultId: V })).rejects.toBeInstanceOf(WhatsAppVaultNotFoundError)
    expect((await service.setConfig(U, { vaultId: null })).vaultId).toBeNull()
  })

  it('rejects a bad folder and zone', async () => {
    const { service } = setup()
    await expect(service.setConfig(U, { folder: '../x' })).rejects.toBeInstanceOf(WhatsAppConfigError)
    await expect(service.setConfig(U, { timezone: 'Mars/Base' })).rejects.toBeInstanceOf(WhatsAppConfigError)
    expect((await service.setConfig(U, { folder: 'Chats', timezone: 'UTC' })).folder).toBe('Chats')
  })

  it('imports into the target vault, tells the hooks, and a second run adds nothing', async () => {
    const { service, files, hooks, seed } = setup()
    await seed()
    await service.setConfig(U, { vaultId: V })
    expect(await service.importNow(U)).toEqual({ chats: 1, messages: 2, files: 1 })
    expect([...files.keys()]).toEqual(['WhatsApp/Anna/2026-03-10.md'])
    expect(hooks.fileWritten).toHaveBeenCalledWith(V, 'WhatsApp/Anna/2026-03-10.md', expect.stringContaining('Anna: a'))
    expect(hooks.changed).toHaveBeenCalledWith(V, ['WhatsApp/Anna/2026-03-10.md'])
    expect(await service.importNow(U)).toEqual({ chats: 0, messages: 0, files: 0 })
    expect(hooks.changed).toHaveBeenCalledTimes(1)
  })

  it('refuses to import without a target, after the vault was given away, and for an unknown chat', async () => {
    const { service, seed } = setup()
    await seed()
    await expect(service.importNow(U)).rejects.toBeInstanceOf(WhatsAppConfigError)
    await service.setConfig(U, { vaultId: V })
    await expect(service.importNow(U, 'nobody@s.whatsapp.net')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    const given = new WhatsAppService({
      config: new WhatsAppConfigStore(dir, logger), ownsVault: () => false, vault: { readText: async () => null, writeText: async () => {}, writeBinaryIfAbsent: async () => true }, keyManager, dataDir: dir, logger,
    })
    await expect(given.importNow(U)).rejects.toBeInstanceOf(WhatsAppVaultNotFoundError)
  })

  it('lists chats, pages messages, and says unlinked without starting a session', async () => {
    const { service, seed } = setup()
    await seed()
    expect((await service.listChats(U)).map((c) => c.name)).toEqual(['Anna'])
    expect((await service.getMessages(U, CHAT, 1)).messages.map((m) => m.id)).toEqual(['b'])
    await expect(service.getMessages(U, 'nobody@s.whatsapp.net', 10)).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    expect(await service.getStatus(U)).toMatchObject({ state: 'off', qr: null, linked: false, chats: 1, messages: 2 })
  })

  it('removes chats and import memory on logout, and keeps the notes', async () => {
    const { service, files, seed } = setup()
    await seed()
    await service.setConfig(U, { vaultId: V })
    await service.importNow(U)
    expect(await service.logout(U)).toMatchObject({ state: 'off', linked: false, chats: 0 })
    expect(files.size).toBe(1)
  })

  it('serves a stored medium with its allowlisted type, and refuses a message without one', async () => {
    const { service } = setup()
    const store = new ChatStore(join(dir, 'whatsapp', 'chats', U), logger)
    await store.upsertChat(CHAT, { name: 'Anna' })
    await store.addMessages(CHAT, [
      { ...msg('IMG', T), kind: 'image', media: { file: 'IMG.jpg', mime: 'image/jpeg', size: 3 } },
      { ...msg('DOC', T + 1), kind: 'document', media: { file: 'DOC.bin', mime: 'application/octet-stream', size: 3 } },
      msg('TXT', T + 2),
    ])
    await store.flush()
    const media = new MediaStore(join(dir, 'whatsapp', 'media', U))
    await media.save(CHAT, 'IMG.jpg', Buffer.from('jpg'))
    await media.save(CHAT, 'DOC.bin', Buffer.from('bin'))
    expect(await service.getMedia(U, CHAT, 'IMG')).toMatchObject({ mime: 'image/jpeg', inline: true, name: 'IMG.jpg' })
    expect(await service.getMedia(U, CHAT, 'DOC')).toMatchObject({ mime: 'application/octet-stream', inline: false })
    await expect(service.getMedia(U, CHAT, 'TXT')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.getMedia(U, CHAT, 'NOPE')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
  })

  it('refuses to send an empty or long text, to an unknown chat, and without a connection', async () => {
    const { service, seed } = setup()
    await seed()
    await expect(service.sendText(U, CHAT, '   ')).rejects.toBeInstanceOf(WhatsAppConfigError)
    await expect(service.sendText(U, CHAT, 'x'.repeat(5000))).rejects.toBeInstanceOf(WhatsAppConfigError)
    await expect(service.sendText(U, 'nobody@s.whatsapp.net', 'hi')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
    await expect(service.sendText(U, CHAT, 'hi')).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
  })

  it('marks a chat read, and says so for an unknown one', async () => {
    const { service, seed } = setup()
    await seed()
    await service.markRead(U, CHAT)
    await expect(service.markRead(U, 'nobody@s.whatsapp.net')).rejects.toBeInstanceOf(WhatsAppChatNotFoundError)
  })

  describe('live updates and the automatic import', () => {
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const update = (service: WhatsAppService) => (service as unknown as { handleUpdate: (u: string, x: object) => void }).handleUpdate(U, { kind: 'message', chatId: CHAT })

    it('publishes every update to the user', () => {
      const { service, publish } = setup()
      update(service)
      expect(publish).toHaveBeenCalledWith(U, { kind: 'message', chatId: CHAT })
    })

    it('writes new messages into the vault after a short wait when the user switched it on', async () => {
      const { service, files, seed } = setup()
      await seed()
      await service.setConfig(U, { vaultId: V, autoImport: true })
      update(service)
      update(service)
      await wait(120)
      expect([...files.keys()]).toEqual(['WhatsApp/Anna/2026-03-10.md'])
    })

    it('does nothing by itself when the switch is off', async () => {
      const { service, files, seed } = setup()
      await seed()
      await service.setConfig(U, { vaultId: V })
      update(service)
      await wait(120)
      expect(files.size).toBe(0)
    })

    it('shows the reason in the status when the automatic import fails', async () => {
      const { service, seed } = setup()
      await seed()
      await service.setConfig(U, { vaultId: V, autoImport: true })
      // A session object without a connection: nothing in this test may reach the network.
      ;(service as unknown as { entry: (u: string) => unknown }).entry(U)
      await service.setConfig(U, { vaultId: null })
      update(service)
      await wait(120)
      expect((await service.getStatus(U)).lastError).toContain('automatische Import')
      await service.stopAll()
    })
  })

  it('starts nothing when nobody linked a phone', async () => {
    const { service } = setup()
    expect(await service.startLinked()).toBe(0)
  })
})
