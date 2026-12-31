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

describe('WhatsAppSession delivery states', () => {
  let dir: string
  let chats: InstanceType<typeof ChatStore>
  let session: InstanceType<typeof WhatsAppSession>
  const onUpdate = vi.fn()
  const last = (): FakeSocket => sockets[sockets.length - 1]!
  const own = (chat: string, id: string, status?: number) => ({ key: { remoteJid: chat, id, fromMe: true }, messageTimestamp: 100, message: { conversation: 'hi' }, ...(status === undefined ? {} : { status }) })
  const stateOf = async (chat: string, id: string) => (await chats.getMessages(chat, 10)).messages.find((m) => m.id === id)?.status

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wa-session-status-'))
    sockets.length = 0
    vi.clearAllMocks()
    chats = new ChatStore(join(dir, 'chats'), logger)
    session = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media: new MediaStore(join(dir, 'media')), logger, onUpdate })
    await session.start()
    last().ev.emit('connection.update', { connection: 'open' })
  })
  afterEach(async () => {
    await session.stop()
    await rm(dir, { recursive: true, force: true })
  })

  it('stores a sent message as pending (also one sent from the phone) and follows the ticks of a one-to-one chat', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(CHAT, 'S1', 1), own(CHAT, 'S2', 3)] })
    await until(async () => (await stateOf(CHAT, 'S2')) === 'delivered')
    expect(await stateOf(CHAT, 'S1')).toBe('pending')
    last().ev.emit('messages.update', [{ key: { remoteJid: CHAT, id: 'S1', fromMe: true }, update: { status: 2 } }, { key: { remoteJid: CHAT, id: 'S1', fromMe: true }, update: { status: 4 } }])
    await until(async () => (await stateOf(CHAT, 'S1')) === 'read')
    // a late "delivered" never takes the blue ticks back
    last().ev.emit('messages.update', [{ key: { remoteJid: CHAT, id: 'S1', fromMe: true }, update: { status: 3 } }])
    await new Promise((r) => setTimeout(r, 700))
    expect(await stateOf(CHAT, 'S1')).toBe('read')
    expect(onUpdate).toHaveBeenCalledWith({ kind: 'message', chatId: CHAT })
  })

  it('bundles a burst of updates into one live update per chat', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(CHAT, 'B1', 1), own(CHAT, 'B2', 1), own(CHAT, 'B3', 1)] })
    await until(async () => (await stateOf(CHAT, 'B3')) === 'pending')
    onUpdate.mockClear()
    last().ev.emit('messages.update', ['B1', 'B2', 'B3'].map((id) => ({ key: { remoteJid: CHAT, id, fromMe: true }, update: { status: 4 } })))
    await until(async () => (await stateOf(CHAT, 'B3')) === 'read')
    await new Promise((r) => setTimeout(r, 100))
    expect(onUpdate.mock.calls.filter((c) => (c[0] as { chatId?: string }).chatId === CHAT)).toHaveLength(1)
  })

  it('ignores states of incoming messages and shows an error with its reason', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(CHAT, 'E1', 1), { key: { remoteJid: CHAT, id: 'IN', fromMe: false }, messageTimestamp: 101, message: { conversation: 'yo' } }] })
    await until(async () => (await stateOf(CHAT, 'E1')) === 'pending')
    last().ev.emit('messages.update', [{ key: { remoteJid: CHAT, id: 'IN', fromMe: false }, update: { status: 4 } }, { key: { remoteJid: CHAT, id: 'E1', fromMe: true }, update: { status: 0 } }])
    await until(async () => (await stateOf(CHAT, 'E1')) === 'error')
    expect(await stateOf(CHAT, 'IN')).toBeUndefined()
    expect((await chats.getMessages(CHAT, 10)).messages.find((m) => m.id === 'E1')?.statusError).toBe('not_delivered')
  })

  it('in a group: delivered at the first receipt, read when every recipient has read', async () => {
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(GROUP, 'G1', 2)] })
    await until(async () => (await stateOf(GROUP, 'G1')) === 'sent')
    const key = { remoteJid: GROUP, id: 'G1', fromMe: true }
    last().ev.emit('message-receipt.update', [{ key, receipt: { userJid: 'p1@s.whatsapp.net', receiptTimestamp: 5 } }])
    await until(async () => (await stateOf(GROUP, 'G1')) === 'delivered')
    last().ev.emit('message-receipt.update', [{ key, receipt: { userJid: 'p1@s.whatsapp.net', readTimestamp: 6 } }])
    await new Promise((r) => setTimeout(r, 700))
    expect(await stateOf(GROUP, 'G1')).toBe('delivered')
    last().ev.emit('message-receipt.update', [{ key, receipt: { userJid: 'p2@s.whatsapp.net', readTimestamp: 7 } }])
    await until(async () => (await stateOf(GROUP, 'G1')) === 'read')
  })

  it('in a group without a member list: the best state counts', async () => {
    last().groupMetadata.mockRejectedValue(new Error('offline'))
    last().ev.emit('messages.upsert', { type: 'append', messages: [own(GROUP, 'G2', 2)] })
    await until(async () => (await stateOf(GROUP, 'G2')) === 'sent')
    last().ev.emit('message-receipt.update', [{ key: { remoteJid: GROUP, id: 'G2', fromMe: true }, receipt: { userJid: 'p1@s.whatsapp.net', readTimestamp: 6 } }])
    await until(async () => (await stateOf(GROUP, 'G2')) === 'read')
  })
})
