import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'

class FakeSocket {
  constructor(readonly creds: { me?: unknown }) {}
  readonly ev = new EventEmitter()
  user: { id: string } | undefined = { id: '4915112345678:7@s.whatsapp.net' }
  end = vi.fn()
  logout = vi.fn(async () => {})
  groupMetadata = vi.fn(async () => ({ participants: [{ id: 'me' }, { id: 'p1@s.whatsapp.net' }, { id: 'p2@s.whatsapp.net' }] }))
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
const GROUP = '123-1@g.us'

async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 3_000): Promise<void> {
  const start = Date.now()
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('WhatsAppSession delivery states: review fixes', () => {
  let dir: string
  let chats: InstanceType<typeof ChatStore>
  let session: InstanceType<typeof WhatsAppSession>
  const last = (): FakeSocket => sockets[sockets.length - 1]!
  const own = (chat: string, id: string, status?: number) => ({ key: { remoteJid: chat, id, fromMe: true }, messageTimestamp: 100, message: { conversation: 'hi' }, ...(status === undefined ? {} : { status }) })
  const stateOf = async (chat: string, id: string) => (await chats.getMessages(chat, 10)).messages.find((m) => m.id === id)?.status

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wa-session-status2-'))
    sockets.length = 0
    vi.clearAllMocks()
    chats = new ChatStore(join(dir, 'chats'), logger)
    session = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media: new MediaStore(join(dir, 'media')), logger, onUpdate: vi.fn() })
    await session.start()
    last().ev.emit('connection.update', { connection: 'open' })
  })
  afterEach(async () => {
    await session.stop()
    await rm(dir, { recursive: true, force: true })
  })

  it('keeps a state that arrives before its message and applies it once the message is stored', async () => {
    last().ev.emit('messages.update', [{ key: { remoteJid: CHAT, id: 'EARLY', fromMe: true }, update: { status: 3 } }])
    await new Promise((r) => setTimeout(r, 700))
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(CHAT, 'EARLY', 1)] })
    await until(async () => (await stateOf(CHAT, 'EARLY')) === 'delivered', 6_000)
  })

  it('in a group, messages.update cannot make a message read or delivered', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(GROUP, 'GU', 2)] })
    await until(async () => (await stateOf(GROUP, 'GU')) === 'sent')
    last().ev.emit('messages.update', [{ key: { remoteJid: GROUP, id: 'GU', fromMe: true }, update: { status: 4 } }, { key: { remoteJid: GROUP, id: 'GU', fromMe: true }, update: { status: 3 } }])
    await new Promise((r) => setTimeout(r, 800))
    expect(await stateOf(GROUP, 'GU')).toBe('sent')
  })

  it('in a group, a read of the own account (second device) does not count, and one lookup serves a burst', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(GROUP, 'GO', 2)] })
    await until(async () => (await stateOf(GROUP, 'GO')) === 'sent')
    const key = { remoteJid: GROUP, id: 'GO', fromMe: true }
    last().ev.emit('message-receipt.update', [
      { key, receipt: { userJid: 'p1@s.whatsapp.net', readTimestamp: 6 } },
      { key, receipt: { userJid: '4915112345678:9@s.whatsapp.net', readTimestamp: 7 } },
      { key, receipt: { userJid: 'p1@s.whatsapp.net', receiptTimestamp: 8 } },
    ])
    await until(async () => (await stateOf(GROUP, 'GO')) === 'delivered')
    await new Promise((r) => setTimeout(r, 700))
    expect(await stateOf(GROUP, 'GO')).toBe('delivered')
    expect(last().groupMetadata).toHaveBeenCalledTimes(1)
  })

  it('stops the status tracker when the phone is unlinked', async () => {
    const { StatusTracker } = await import('./status-tracker.js')
    const spy = vi.spyOn(StatusTracker.prototype, 'stop')
    await session.logout()
    expect(spy).toHaveBeenCalled()
  })
})
