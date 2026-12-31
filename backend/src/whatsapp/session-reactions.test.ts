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
const { WhatsAppNotConnectedError } = await import('./errors.js')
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

describe('WhatsAppSession reactions', () => {
  let dir: string
  let chats: InstanceType<typeof ChatStore>
  let session: InstanceType<typeof WhatsAppSession>
  const onUpdate = vi.fn()
  const last = (): FakeSocket => sockets[sockets.length - 1]!

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wa-session-react-'))
    sockets.length = 0
    vi.clearAllMocks()
    chats = new ChatStore(join(dir, 'chats'), logger)
    session = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media: new MediaStore(join(dir, 'media')), logger, onUpdate })
    await chats.addMessages(CHAT, [{ id: 'M1', ts: 100, fromMe: false, sender: CHAT, kind: 'text', text: 'hi' }])
  })
  afterEach(async () => {
    await session.stop()
    await rm(dir, { recursive: true, force: true })
  })

  const reactions = async () => (await chats.getMessages(CHAT, 10)).messages[0]?.reactions

  it('stores reactions from messages.upsert and messages.reaction without a new chat message', async () => {
    await session.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'R1', fromMe: false }, messageTimestamp: 200, message: { reactionMessage: { key: { remoteJid: CHAT, id: 'M1' }, text: '👍', senderTimestampMs: 200_000 } } }] })
    await until(async () => (await reactions())?.length === 1)
    // from the phone: own reaction, then the same one again by the other event
    last().ev.emit('messages.reaction', [{ key: { remoteJid: CHAT, id: 'M1', fromMe: false }, reaction: { key: { remoteJid: CHAT, id: 'R2', fromMe: true }, text: '❤️', senderTimestampMs: 300_000 } }])
    await until(async () => (await reactions())?.length === 2)
    expect(await reactions()).toEqual([{ sender: CHAT, emoji: '👍', ts: 200 }, { sender: 'me', emoji: '❤️', ts: 300 }])
    // taken back
    last().ev.emit('messages.reaction', [{ key: { remoteJid: CHAT, id: 'M1', fromMe: false }, reaction: { key: { remoteJid: CHAT, id: 'R2', fromMe: true }, text: '', senderTimestampMs: 400_000 } }])
    await until(async () => (await reactions())?.length === 1)
    expect(await chats.getChat(CHAT)).toMatchObject({ count: 1, unread: 0, lastText: 'hi' })
    expect(onUpdate).toHaveBeenCalledWith({ kind: 'message', chatId: CHAT })
  })

  it('sends a reaction with the key of the original address and sender', async () => {
    await expect(session.sendReaction(CHAT, { id: 'M1', fromMe: false, sender: CHAT }, '👍')).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
    await session.start()
    const sendMessage = vi.fn(async () => ({}))
    ;(last() as unknown as { sendMessage: unknown }).sendMessage = sendMessage
    last().ev.emit('connection.update', { connection: 'open' })
    // one-to-one chat stored under the number, WhatsApp addressed it by LID
    await session.sendReaction(CHAT, { id: 'M1', fromMe: false, sender: CHAT, origin: { chat: '111@lid' } }, '👍')
    expect(sendMessage).toHaveBeenLastCalledWith('111@lid', { react: { text: '👍', key: { remoteJid: '111@lid', id: 'M1', fromMe: false } } })
    // group: the original sender is the participant; an own message has none
    await session.sendReaction('123-1@g.us', { id: 'M2', fromMe: false, sender: '4915@s.whatsapp.net', origin: { sender: '222@lid' } }, '')
    expect(sendMessage).toHaveBeenLastCalledWith('123-1@g.us', { react: { text: '', key: { remoteJid: '123-1@g.us', id: 'M2', fromMe: false, participant: '222@lid' } } })
    await session.sendReaction('123-1@g.us', { id: 'M3', fromMe: true, sender: 'me' }, '🙏')
    expect(sendMessage).toHaveBeenLastCalledWith('123-1@g.us', { react: { text: '🙏', key: { remoteJid: '123-1@g.us', id: 'M3', fromMe: true } } })
  })
})
