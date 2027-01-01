import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'

/** A stand-in for the Baileys socket: the session only needs `ev`, `end`, `logout` and `user`. */
class FakeSocket {
  constructor(readonly creds: { me?: unknown }) {}
  readonly ev = new EventEmitter()
  user: { id: string } | undefined = { id: '4915112345678:7@s.whatsapp.net' }
  end = vi.fn()
  logout = vi.fn(async () => {})
}

const sockets: FakeSocket[] = []

vi.mock('@whiskeysockets/baileys', async () => {
  const actual = await vi.importActual<typeof import('@whiskeysockets/baileys')>('@whiskeysockets/baileys')
  return {
    ...actual,
    default: vi.fn((config: { auth: { creds: { me?: unknown } } }) => {
      const socket = new FakeSocket(config.auth.creds)
      sockets.push(socket)
      return socket
    }),
    makeCacheableSignalKeyStore: (keys: unknown) => keys,
    downloadMediaMessage: vi.fn(async () => Buffer.from('JPEGDATA')),
  }
})

const { WhatsAppSession } = await import('./session.js')
const { MediaStore } = await import('./media-store.js')
const { ChatStore } = await import('./chat-store.js')

const keyManager: IModuleSecretKeyManager = {
  loadOrCreate: async () => {},
  encrypt: (p) => ({ iv: 'iv', ciphertext: Buffer.from(p).toString('hex') }),
  decrypt: (_i, c) => Buffer.from(c, 'hex').toString(),
}
const logger: ILogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const CHAT = '4915111@s.whatsapp.net'
/** Waits (real time) until a condition holds: the reconnect reads real files, so its duration is not fixed. */

/** Waits (real time) until a condition holds. */
async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const start = Date.now()
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('WhatsAppSession edits and revokes (audit 1: follow-up B)', () => {
  let dir: string
  let chats: InstanceType<typeof ChatStore>
  let session: InstanceType<typeof WhatsAppSession>
  const last = (): FakeSocket => sockets[sockets.length - 1]!
  const proto = (type: number, extra: object = {}) => ({ key: { remoteJid: CHAT, id: 'P1', fromMe: false }, messageTimestamp: 200, message: { protocolMessage: { type, key: { remoteJid: CHAT, id: 'M1' }, ...extra } } })
  const first = async () => (await chats.getMessages(CHAT, 10)).messages[0]

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wa-session-edit-'))
    sockets.length = 0
    vi.clearAllMocks()
    chats = new ChatStore(join(dir, 'chats'), logger)
    session = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media: new MediaStore(join(dir, 'media')), logger, onUpdate: vi.fn() })
    await chats.addMessages(CHAT, [{ id: 'M1', ts: 100, fromMe: false, sender: CHAT, kind: 'text', text: 'old text' }])
  })
  afterEach(async () => {
    await session.stop()
    await rm(dir, { recursive: true, force: true })
  })

  it('takes over an edit: new text, marked edited, no new message', async () => {
    await session.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [proto(14, { editedMessage: { conversation: 'new text' } })] })
    await until(async () => (await first())?.text === 'new text')
    expect(await first()).toMatchObject({ edited: true, text: 'new text' })
    expect((await chats.getMessages(CHAT, 10)).messages).toHaveLength(1)
    expect(await chats.getChat(CHAT)).toMatchObject({ count: 1, unread: 0, lastText: 'new text' })
  })

  it('takes over a revoke: flag set, no text to clients, the text stays on disk', async () => {
    await session.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [proto(0)] })
    await until(async () => (await first())?.deleted === true)
    expect(await first()).toMatchObject({ deleted: true, text: '' })
    expect((await chats.findMessage(CHAT, 'M1'))?.text).toBe('old text')
    expect((await chats.getChat(CHAT))?.lastText).toBe('')
    // a later edit of a deleted message does not bring the text back
    last().ev.emit('messages.upsert', { type: 'notify', messages: [proto(14, { editedMessage: { conversation: 'again' } })] })
    await new Promise((r) => setTimeout(r, 200))
    expect((await first())?.text).toBe('')
  })

  it('applies a revoke that arrives while the medium of its message is still downloading', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    let release: (data: Buffer) => void = () => {}
    vi.mocked(baileys.downloadMediaMessage).mockImplementationOnce(() => new Promise<Buffer>((resolve) => { release = resolve }) as never)
    await session.start()
    const photo = { key: { remoteJid: CHAT, id: 'PH', fromMe: false }, messageTimestamp: 300, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 8, caption: 'privat' } } }
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo] })
    await until(() => vi.mocked(baileys.downloadMediaMessage).mock.calls.length > 0)
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'P9', fromMe: false }, messageTimestamp: 301, message: { protocolMessage: { type: 0, key: { remoteJid: CHAT, id: 'PH' } } } }] })
    await new Promise((r) => setTimeout(r, 100))
    expect(await chats.findMessage(CHAT, 'PH')).toBeNull()
    release(Buffer.from('JPEGDATA'))
    await until(async () => (await chats.findMessage(CHAT, 'PH'))?.deleted === true)
    expect((await chats.getMessages(CHAT, 10)).messages.find((m) => m.id === 'PH')).toMatchObject({ deleted: true, text: '' })
  })

  it('refuses an edit from someone else than the sender', async () => {
    await chats.addMessages(CHAT, [{ id: 'M2', ts: 101, fromMe: false, sender: CHAT, kind: 'text', text: 'zwei' }])
    await session.start()
    const forged = { key: { remoteJid: CHAT, id: 'P2', fromMe: true }, messageTimestamp: 200, message: { protocolMessage: { type: 14, key: { remoteJid: CHAT, id: 'M1' }, editedMessage: { conversation: 'gefälscht' } } } }
    const real = { key: { remoteJid: CHAT, id: 'P3', fromMe: false }, messageTimestamp: 201, message: { protocolMessage: { type: 14, key: { remoteJid: CHAT, id: 'M2' }, editedMessage: { conversation: 'zwei neu' } } } }
    // One batch is handled in order: when the second edit is in, the forged one was seen.
    last().ev.emit('messages.upsert', { type: 'notify', messages: [forged, real] })
    await until(async () => (await chats.findMessage(CHAT, 'M2'))?.text === 'zwei neu')
    expect((await first())?.text).toBe('old text')
  })

  it('reports the chat limit in the status', async () => {
    expect((await session.getStatus()).chatLimit).toBe(2000)
  })
})
