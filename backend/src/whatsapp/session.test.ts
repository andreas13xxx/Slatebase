import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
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
  presenceSubscribe = vi.fn(async () => {})
  sendPresenceUpdate = vi.fn(async () => {})
  signalRepository = { lidMapping: { getLIDForPN: vi.fn(async (): Promise<string | null> => null), getPNsForLIDs: vi.fn(async () => null) } }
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
const { isAccountLinked } = await import('./auth-store.js')
const { DisconnectReason } = await import('@whiskeysockets/baileys')

const keyManager: IModuleSecretKeyManager = {
  loadOrCreate: async () => {},
  encrypt: (p) => ({ iv: 'iv', ciphertext: Buffer.from(p).toString('hex') }),
  decrypt: (_i, c) => Buffer.from(c, 'hex').toString(),
}
const logger: ILogger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
const CHAT = '4915111@s.whatsapp.net'
const settle = () => new Promise((resolve) => setTimeout(resolve, 300))
/** Waits (real time) until a condition holds: the reconnect reads real files, so its duration is not fixed. */
async function until(condition: () => boolean | Promise<boolean>, timeoutMs = 2_000): Promise<void> {
  const start = Date.now()
  while (!(await condition())) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not reached in time')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const closeWith = (socket: FakeSocket, statusCode: number): void => {
  socket.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode } } } })
}

describe('WhatsAppSession', () => {
  let dir: string
  let chats: InstanceType<typeof ChatStore>
  let media: InstanceType<typeof MediaStore>
  const mediaStore = (): InstanceType<typeof MediaStore> => media
  let session: InstanceType<typeof WhatsAppSession>
  const onLoggedOut = vi.fn()
  const onUpdate = vi.fn()

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wa-session-'))
    sockets.length = 0
    vi.clearAllMocks()
    chats = new ChatStore(join(dir, 'chats'), logger)
    media = new MediaStore(join(dir, 'media'))
    session = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media, logger, onLoggedOut, onUpdate })
  })
  afterEach(async () => {
    await session.stop()
    await rm(dir, { recursive: true, force: true })
  })

  const last = (): FakeSocket => sockets[sockets.length - 1]!
  const linked = (): Promise<boolean> => isAccountLinked(join(dir, 'auth'), keyManager, logger)
  /** What WhatsApp does after a scan: the account is set and the credentials are saved. */
  const pair = async (socket: FakeSocket): Promise<void> => {
    socket.creds.me = { id: '4915112345678:7@s.whatsapp.net' }
    socket.ev.emit('creds.update', {})
    await settle()
  }

  it('shows the pairing code while it waits and hides it once connected', async () => {
    await session.start()
    expect((await session.getStatus()).state).toBe('connecting')
    last().ev.emit('connection.update', { qr: '2@pairing' })
    expect(await session.getStatus()).toMatchObject({ state: 'qr', qr: '2@pairing' })
    last().ev.emit('connection.update', { connection: 'open' })
    expect(await session.getStatus()).toMatchObject({ state: 'open', qr: null, account: '4915112345678' })
  })

  it('tells the client about new messages and about the link state, and counts only live ones as unread', async () => {
    await session.start()
    last().ev.emit('connection.update', { qr: '2@pairing' })
    last().ev.emit('connection.update', { connection: 'open' })
    expect(onUpdate).toHaveBeenCalledWith({ kind: 'status' })
    onUpdate.mockClear()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [{ key: { remoteJid: CHAT, id: 'H1', fromMe: false }, messageTimestamp: 1_700_000_000, message: { conversation: 'alt' } }] })
    await settle()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'L1', fromMe: false }, messageTimestamp: 1_700_000_100, message: { conversation: 'neu' } }] })
    await settle()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'L1', fromMe: false }, messageTimestamp: 1_700_000_100, message: { conversation: 'neu' } }] })
    await settle()
    expect(onUpdate.mock.calls.filter(([u]) => u.kind === 'message')).toEqual([[{ kind: 'message', chatId: CHAT }], [{ kind: 'message', chatId: CHAT }]])
    expect((await chats.getChat(CHAT))?.unread).toBe(1)
    closeWith(last(), DisconnectReason.connectionLost)
    expect(onUpdate).toHaveBeenLastCalledWith({ kind: 'status' })
  })

  it('stores chats, contacts and messages from the history and from live messages', async () => {
    await session.start()
    last().ev.emit('messaging-history.set', {
      chats: [{ id: CHAT, name: 'Anna' }, { id: 'status@broadcast', name: 'Status' }],
      contacts: [{ id: CHAT, name: 'Anna Kontakt' }],
      messages: [{ key: { remoteJid: CHAT, id: 'M1', fromMe: false }, messageTimestamp: 1_700_000_000, message: { conversation: 'Hallo' } }],
      progress: 40,
    })
    await settle()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'M2', fromMe: true }, messageTimestamp: 1_700_000_050, message: { conversation: 'Hi' } }] })
    await settle()
    const list = await chats.listChats()
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ id: CHAT, count: 2 })
    expect((await chats.getMessages(CHAT, 10)).messages.map((m) => m.text)).toEqual(['Hallo', 'Hi'])
    expect((await session.getStatus()).historyProgress).toBe(40)
  })

  it('names a chat by contact updates, and by the sender when nothing else names it', async () => {
    await session.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'M1', fromMe: false }, pushName: 'Push', messageTimestamp: 1_700_000_000, message: { conversation: 'x' } }] })
    await settle()
    expect((await chats.getChat(CHAT))?.name).toBe('Push')
    last().ev.emit('contacts.update', [{ id: CHAT, name: 'Anna' }])
    await settle()
    expect((await chats.getChat(CHAT))?.name).toBe('Anna')
  })

  describe('chat names', () => {
    const LID = '99887766554433@lid'
    const msg = (jid: string, id: string, extra: Record<string, unknown> = {}) => ({ key: { remoteJid: jid, id, fromMe: true }, messageTimestamp: 1_700_000_000, message: { conversation: 'x' }, ...extra })

    it('hands a name known under the LID to the chat under the number once the pair is learned', async () => {
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg(CHAT, 'M1')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('')
      last().ev.emit('contacts.upsert', [{ id: LID, name: 'Lena' }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('')
      last().ev.emit('contacts.upsert', [{ id: LID, lid: LID, phoneNumber: CHAT }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Lena')
    })

    it('keeps an address-book name when only a push name arrives later', async () => {
      await session.start()
      last().ev.emit('contacts.upsert', [{ id: CHAT, name: 'Anna' }])
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg(CHAT, 'M1')] })
      await settle()
      last().ev.emit('contacts.update', [{ id: CHAT, notify: 'anna_wa' }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna')
    })

    it('names a chat from the contact when the chat event carries an empty name', async () => {
      await session.start()
      last().ev.emit('contacts.upsert', [{ id: CHAT, name: 'Anna' }])
      await settle()
      last().ev.emit('chats.upsert', [{ id: CHAT, name: '' }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna')
    })

    it('lets a chat event fill an unnamed chat but never replace the address-book name after a restart', async () => {
      await session.start()
      last().ev.emit('chats.upsert', [{ id: CHAT, name: 'Anna W' }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna W')
      // The address book arrives later (or after a restart, when the run holds no names yet).
      last().ev.emit('contacts.upsert', [{ id: CHAT, name: 'Anna' }])
      await settle()
      expect((await chats.getChat(CHAT))).toMatchObject({ name: 'Anna', nameKind: 'book' })
      last().ev.emit('chats.update', [{ id: CHAT, name: 'Stale Name' }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna')
    })

    it('follows a changed push name after a restart because the stored kind says it is one', async () => {
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg(CHAT, 'M1', { key: { remoteJid: CHAT, id: 'M1', fromMe: false }, pushName: 'anna_1' })] })
      await settle()
      expect(await chats.getChat(CHAT)).toMatchObject({ name: 'anna_1', nameKind: 'push' })
      await session.stop()
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg(CHAT, 'M2', { key: { remoteJid: CHAT, id: 'M2', fromMe: false }, pushName: 'anna_2' })] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('anna_2')
    })

    it('reads online state and last seen of a person, subscribing at most once a minute', async () => {
      await session.start()
      last().ev.emit('connection.update', { connection: 'open' })
      await settle()
      expect(await session.presenceOf(CHAT)).toBeNull()
      expect(await session.presenceOf(CHAT)).toBeNull()
      expect(last().presenceSubscribe).toHaveBeenCalledTimes(1)
      // WhatsApp sends presence only to a client that is online itself.
      expect(last().sendPresenceUpdate).toHaveBeenCalledTimes(1)
      expect(last().sendPresenceUpdate).toHaveBeenCalledWith('available')
      last().ev.emit('presence.update', { id: CHAT, presences: { [CHAT]: { lastKnownPresence: 'unavailable', lastSeen: 1_700_000_000 } } })
      await settle()
      expect(await session.presenceOf(CHAT)).toEqual({ online: false, lastSeen: 1_700_000_000 })
      last().ev.emit('presence.update', { id: CHAT, presences: { [CHAT]: { lastKnownPresence: 'available' } } })
      await settle()
      expect(await session.presenceOf(CHAT)).toEqual({ online: true, lastSeen: 1_700_000_000 })
      expect(await session.presenceOf('123-456@g.us')).toBeNull()
    })

    it('names an existing group by its subject', async () => {
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg('123-456@g.us', 'G1')] })
      await settle()
      expect((await chats.getChat('123-456@g.us'))?.name).toBe('')
      last().ev.emit('groups.update', [{ id: '123-456@g.us', subject: 'Familie' }])
      await settle()
      expect((await chats.getChat('123-456@g.us'))?.name).toBe('Familie')
    })

    const incoming = (jid: string, id: string, pushName?: string) => msg(jid, id, { key: { remoteJid: jid, id, fromMe: false }, ...(pushName ? { pushName } : {}) })

    it('names an unnamed chat by the push name of an incoming message and lets a newer push name replace it', async () => {
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [incoming(CHAT, 'M1', 'anna_wa')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('anna_wa')
      last().ev.emit('messages.upsert', { type: 'notify', messages: [incoming(CHAT, 'M2', 'Anna W.')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna W.')
    })

    it('never replaces an address-book name by an incoming push name', async () => {
      await session.start()
      last().ev.emit('chats.upsert', [{ id: CHAT, name: 'Anna' }])
      await settle()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [incoming(CHAT, 'M1', 'anna_wa')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna')
      last().ev.emit('contacts.upsert', [{ id: CHAT, name: 'Anna B.' }])
      last().ev.emit('messages.upsert', { type: 'notify', messages: [incoming(CHAT, 'M2', 'again')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Anna B.')
    })

    it('gives the address-book name to a chat that carries a push name, also when learning a LID pair', async () => {
      await session.start()
      last().ev.emit('contacts.upsert', [{ id: CHAT, notify: 'anna_wa' }])
      last().ev.emit('messages.upsert', { type: 'notify', messages: [incoming(CHAT, 'M1')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('anna_wa')
      last().ev.emit('contacts.upsert', [{ id: LID, name: 'Lena' }])
      last().ev.emit('contacts.upsert', [{ id: LID, lid: LID, phoneNumber: CHAT }])
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('Lena')
    })

    it('ignores an empty contact name', async () => {
      await session.start()
      last().ev.emit('contacts.upsert', [{ id: CHAT, name: '' }])
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg(CHAT, 'M1')] })
      await settle()
      expect((await chats.getChat(CHAT))?.name).toBe('')
    })

    it('applies a group subject that arrived before the chat existed', async () => {
      await session.start()
      last().ev.emit('groups.upsert', [{ id: '123-456@g.us', subject: 'Familie' }])
      await settle()
      expect(await chats.getChat('123-456@g.us')).toBeNull()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg('123-456@g.us', 'G1')] })
      await settle()
      expect((await chats.getChat('123-456@g.us'))?.name).toBe('Familie')
    })

    it('leaves a group without a subject unnamed and ignores empty or unknown group updates', async () => {
      await session.start()
      last().ev.emit('messages.upsert', { type: 'notify', messages: [msg('123-456@g.us', 'G1')] })
      await settle()
      last().ev.emit('groups.update', [{ id: '123-456@g.us', subject: '' }, { id: '999-1@g.us', subject: 'Fremd' }, { subject: 'ohne id' }])
      await settle()
      expect((await chats.getChat('123-456@g.us'))?.name).toBe('')
      expect(await chats.getChat('999-1@g.us')).toBeNull()
    })
  })

  it('wipes the keys, tells the owner and shows the state when WhatsApp ends the link', async () => {
    await session.start()
    await pair(last())
    expect(await linked()).toBe(true)
    closeWith(last(), DisconnectReason.loggedOut)
    await settle()
    expect(await linked()).toBe(false)
    expect(onLoggedOut).toHaveBeenCalledTimes(1)
    expect(await session.getStatus()).toMatchObject({ state: 'logged-out', linked: false })
  })

  it('starts a fresh socket when WhatsApp asks for a restart after the scan', async () => {
    await session.start()
    closeWith(last(), DisconnectReason.restartRequired)
    await settle()
    expect(sockets).toHaveLength(2)
  })

  it('gives up with a clear message when nobody scanned the code, although credentials were written', async () => {
    await session.start()
    last().ev.emit('creds.update', {})
    await settle()
    closeWith(last(), DisconnectReason.timedOut)
    await settle()
    expect(sockets).toHaveLength(1)
    expect(await session.getStatus()).toMatchObject({ state: 'off', lastError: expect.stringContaining('QR-Code') })
  })

  it('reconnects a linked phone after a lost connection', async () => {
    const fast = quick()
    await fast.start()
    await pair(last())
    closeWith(last(), DisconnectReason.connectionLost)
    await until(() => sockets.length === 2)
    await fast.stop()
  })

  it('opens no socket when stop() runs while the keys are being read', async () => {
    const starting = session.start()
    await session.stop()
    await starting
    expect(sockets).toHaveLength(0)
    expect((await session.getStatus()).state).toBe('off')
  })

  it('opens only one socket when stop() and start() both run while the keys are being read', async () => {
    const first = session.start()
    await session.stop()
    const second = session.start()
    await Promise.all([first, second])
    expect(sockets).toHaveLength(1)
  })

  // A root user (some CI containers) and Windows can read a file with mode 000, so the setup cannot fail there.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('keeps retrying when the credentials cannot be read after a lost connection (unknown is not unlinked)', async () => {
    await session.start()
    await pair(last())
    last().ev.emit('connection.update', { connection: 'open' })
    const creds = join(dir, 'auth', 'creds.json')
    await chmod(creds, 0o000)
    try {
      closeWith(last(), DisconnectReason.connectionLost)
      await settle()
    } finally {
      await chmod(creds, 0o600)
    }
    expect(await session.getStatus()).toMatchObject({ state: 'closed' })
  })

  it('can start again after the first start failed', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    vi.mocked(baileys.default).mockImplementationOnce(() => { throw new Error('boom') })
    await expect(session.start()).rejects.toThrow('boom')
    await session.start()
    expect(sockets).toHaveLength(1)
  })

  const photo = (id: string, mime = 'image/jpeg', size = 8) => ({
    key: { remoteJid: CHAT, id, fromMe: false },
    messageTimestamp: 1_700_000_000,
    message: { imageMessage: { mimetype: mime, fileLength: size, caption: 'Foto' } },
  })

  it('downloads the medium of a live message and keeps it with an allowlisted type', async () => {
    await session.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('P1', 'image/svg+xml')] })
    await settle()
    const stored = (await chats.getMessages(CHAT, 10)).messages[0]
    expect(stored?.media).toMatchObject({ file: 'P1.bin', mime: 'application/octet-stream', size: 8 })
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('P2')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'P2'))?.media).toMatchObject({ file: 'P2.jpg', mime: 'image/jpeg' })
    expect((await media.read(CHAT, 'P2.jpg'))?.toString()).toBe('JPEGDATA')
  })

  it('does not download media of the history, of oversized files, or when the download fails', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    await session.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [photo('H1')] })
    await settle()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('BIG', 'image/jpeg', 999_000_000)] })
    await settle()
    vi.mocked(baileys.downloadMediaMessage).mockRejectedValueOnce(new Error('expired'))
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('GONE')] })
    await settle()
    for (const id of ['H1', 'BIG', 'GONE']) expect((await chats.findMessage(CHAT, id))?.media).toBeUndefined()
    expect(await chats.counts()).toMatchObject({ messages: 3 })
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('could not be downloaded'), expect.anything())
  })

  it('keeps the preview picture of a history video that was not downloaded, and skips it when the quota is full', async () => {
    const jpegThumbnail = Buffer.from([0xff, 0xd8, 0xff, 1, 2])
    const video = (id: string) => ({ key: { remoteJid: CHAT, id, fromMe: false }, messageTimestamp: 1_700_000_000, message: { videoMessage: { mimetype: 'video/mp4', fileLength: 8, jpegThumbnail } } })
    await session.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('V1')] })
    await settle()
    const stored = await chats.findMessage(CHAT, 'V1')
    expect(stored).toMatchObject({ thumb: true })
    expect(stored?.media).toBeUndefined()
    expect(await media.read(CHAT, 'V1.thb')).toEqual(jpegThumbnail)
    const tiny = new MediaStore(join(dir, 'media-small'), 4)
    const small = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth2'), keyManager, chats, media: tiny, logger })
    await small.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('V2')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'V2'))?.thumb).toBeUndefined()
    await small.stop()
  })

  it('treats the HD copy of a photo as no message of its own: its preview goes onto the normal message, whichever came first', async () => {
    const jpegThumbnail = Buffer.from([0xff, 0xd8, 0xff, 1, 2])
    const photo = (id: string, thumb: boolean) => ({ key: { remoteJid: CHAT, id, fromMe: false }, messageTimestamp: 1_700_000_000, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 8, ...(thumb ? { jpegThumbnail } : {}) } } })
    const hdCopy = (id: string, parent: string) => ({
      key: { remoteJid: CHAT, id, fromMe: false },
      messageTimestamp: 1_700_000_001,
      message: {
        messageContextInfo: { messageAssociation: { associationType: 'HD_IMAGE_DUAL_UPLOAD', parentMessageKey: { remoteJid: CHAT, id: parent } } },
        associatedChildMessage: { message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 9, jpegThumbnail } } },
      },
    })
    await session.start()
    // The normal message first, then its copy.
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [photo('P1', false), hdCopy('H1', 'P1')] })
    await settle()
    expect(await chats.findMessage(CHAT, 'H1')).toBeNull()
    expect(await chats.findMessage(CHAT, 'P1')).toMatchObject({ thumb: true })
    expect(await media.read(CHAT, 'P1.thb')).toEqual(jpegThumbnail)
    // The copy first, then the normal message.
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [hdCopy('H2', 'P2'), photo('P2', false)] })
    await settle()
    expect(await chats.findMessage(CHAT, 'H2')).toBeNull()
    expect(await chats.findMessage(CHAT, 'P2')).toMatchObject({ thumb: true })
    // A copy that an older version stored as a message is taken out.
    await chats.addMessages(CHAT, [{ id: 'H3', ts: 1_700_000_001, fromMe: false, sender: CHAT, kind: 'image', text: '' }])
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [hdCopy('H3', 'P1')] })
    await settle()
    expect(await chats.findMessage(CHAT, 'H3')).toBeNull()
  })

  it('adds the preview to a message that is stored already, once, and gives none to a view-once one', async () => {
    const jpegThumbnail = Buffer.from([0xff, 0xd8, 0xff, 1, 2])
    const video = (id: string, extra: object = {}) => ({ key: { remoteJid: CHAT, id, fromMe: false }, messageTimestamp: 1_700_000_000, message: { videoMessage: { mimetype: 'video/mp4', fileLength: 8, jpegThumbnail, ...extra } } })
    await chats.addMessages(CHAT, [{ id: 'OLD', ts: 1, fromMe: false, sender: CHAT, kind: 'video', text: '' }, { id: 'ONCE', ts: 2, fromMe: false, sender: CHAT, kind: 'video', text: '' }])
    await session.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('OLD'), video('ONCE', { viewOnce: true })] })
    await settle()
    expect(await media.read(CHAT, 'OLD.thb')).toEqual(jpegThumbnail)
    expect((await chats.findMessage(CHAT, 'OLD'))?.thumb).toBe(true)
    expect(await media.has(CHAT, 'ONCE.thb')).toBe(false)
    expect((await chats.findMessage(CHAT, 'ONCE'))?.thumb).toBeUndefined()
    // The same message again: no second file write, no duplicate message, no second flag line.
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('OLD')] })
    await settle()
    expect(await chats.counts()).toMatchObject({ messages: 2 })
  })

  it('repairs a message whose preview file is there but whose mark is missing, and counts a doubled arrival once', async () => {
    const jpegThumbnail = Buffer.from([0xff, 0xd8, 0xff, 1, 2])
    const video = (id: string) => ({ key: { remoteJid: CHAT, id, fromMe: false }, messageTimestamp: 1, message: { videoMessage: { mimetype: 'video/mp4', jpegThumbnail } } })
    await chats.addMessages(CHAT, [{ id: 'CRASH', ts: 1, fromMe: false, sender: CHAT, kind: 'video', text: '' }, { id: 'TWICE', ts: 2, fromMe: false, sender: CHAT, kind: 'video', text: '' }])
    await media.save(CHAT, 'CRASH.thb', jpegThumbnail) // a crash between the file and the mark
    await session.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('CRASH')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'CRASH'))?.thumb).toBe(true)
    // Two sets with the same message at once: one file, counted once.
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('TWICE')] })
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [video('TWICE')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'TWICE'))?.thumb).toBe(true)
    expect(await (media as unknown as { usedBytes(): Promise<number> }).usedBytes()).toBe(jpegThumbnail.length * 2)
  })

  it('leaves a known message without preview when the quota is full, and leaves no file behind', async () => {
    const jpegThumbnail = Buffer.from([0xff, 0xd8, 0xff, 1, 2])
    await chats.addMessages(CHAT, [{ id: 'OLD', ts: 1, fromMe: false, sender: CHAT, kind: 'video', text: '' }])
    const tiny = new MediaStore(join(dir, 'media-small'), 4)
    const small = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth2'), keyManager, chats, media: tiny, logger })
    await small.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [{ key: { remoteJid: CHAT, id: 'OLD', fromMe: false }, messageTimestamp: 1, message: { videoMessage: { mimetype: 'video/mp4', jpegThumbnail } } }] })
    await settle()
    expect((await chats.findMessage(CHAT, 'OLD'))?.thumb).toBeUndefined()
    expect(await tiny.has(CHAT, 'OLD.thb')).toBe(false)
    await small.stop()
  })

  it('keeps the message and says so when the media quota is full', async () => {
    const tiny = new MediaStore(join(dir, 'media-small'), 4)
    const small = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth2'), keyManager, chats, media: tiny, logger })
    await small.start()
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('P1')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'P1'))?.media).toBeUndefined()
    expect((await small.getStatus()).lastError).toContain('voll')
    await small.stop()
  })

  it('keeps a reference for media that was not downloaded, and none for what was', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    await session.start()
    last().ev.emit('messaging-history.set', { chats: [], contacts: [], messages: [photo('H1')] })
    await settle()
    vi.mocked(baileys.downloadMediaMessage).mockRejectedValueOnce(new Error('expired'))
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('GONE')] })
    last().ev.emit('messages.upsert', { type: 'notify', messages: [photo('OK')] })
    await settle()
    expect((await chats.findMessage(CHAT, 'H1'))?.mediaRef).toMatchObject({ type: 'imageMessage' })
    expect((await chats.findMessage(CHAT, 'GONE'))?.mediaRef).toMatchObject({ type: 'imageMessage' })
    const ok = await chats.findMessage(CHAT, 'OK')
    expect(ok?.media).toBeDefined()
    expect(ok?.mediaRef).toBeUndefined()
  })

  describe('fetching a stored medium and sending', () => {
    const stored = (extra: Record<string, unknown> = {}) => ({
      id: 'H1', ts: 1_700_000_000, fromMe: false, sender: CHAT, kind: 'image' as const, text: '',
      mediaRef: { type: 'imageMessage', data: JSON.stringify({ mimetype: 'image/png', directPath: '/v/x' }) },
      ...extra,
    })

    it('needs an open connection and a reference', async () => {
      await expect(session.fetchStoredMedia(CHAT, stored())).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
      await session.start()
      last().ev.emit('connection.update', { connection: 'open' })
      await expect(session.fetchStoredMedia(CHAT, stored({ mediaRef: undefined }))).rejects.toThrow('nicht mehr abrufbar')
    })

    it('downloads with the phone as fallback and keeps the file under an allowlisted type', async () => {
      const baileys = await import('@whiskeysockets/baileys')
      await session.start()
      last().ev.emit('connection.update', { connection: 'open' })
      const media = await session.fetchStoredMedia(CHAT, stored())
      expect(media).toMatchObject({ file: 'H1.png', mime: 'image/png', size: 8 })
      expect((await mediaStore().read(CHAT, 'H1.png'))?.toString()).toBe('JPEGDATA')
      const [raw, kind, , context] = vi.mocked(baileys.downloadMediaMessage).mock.calls.at(-1)!
      expect(kind).toBe('buffer')
      expect(raw.key).toMatchObject({ remoteJid: CHAT, id: 'H1', participant: CHAT })
      expect((raw.message as Record<string, unknown>).imageMessage).toMatchObject({ directPath: '/v/x' })
      expect(context).toHaveProperty('reuploadRequest')
    })

    it('says the medium is gone when WhatsApp cannot deliver it, and when the quota is full', async () => {
      const baileys = await import('@whiskeysockets/baileys')
      await session.start()
      last().ev.emit('connection.update', { connection: 'open' })
      vi.mocked(baileys.downloadMediaMessage).mockRejectedValueOnce(new Error('410 gone'))
      await expect(session.fetchStoredMedia(CHAT, stored())).rejects.toThrow('nicht mehr abrufbar')
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('could not be fetched'), expect.anything())
      const full = new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth3'), keyManager, chats, media: new MediaStore(join(dir, 'media-full'), 2), logger })
      await full.start()
      last().ev.emit('connection.update', { connection: 'open' })
      await expect(full.fetchStoredMedia(CHAT, stored())).rejects.toThrow('voll')
      await full.stop()
    })

    it('rebuilds the quoted message from the record when it answers', async () => {
      await session.start()
      const sendMessage = vi.fn(async () => ({}))
      ;(last() as unknown as { sendMessage: unknown }).sendMessage = sendMessage
      last().ev.emit('connection.update', { connection: 'open' })
      await session.sendText('123-1@g.us', 'Antwort', { id: 'Q1', fromMe: false, sender: '4915@s.whatsapp.net', preview: 'Frage' })
      expect(sendMessage).toHaveBeenCalledWith('123-1@g.us', { text: 'Antwort' }, { quoted: { key: { remoteJid: '123-1@g.us', id: 'Q1', fromMe: false, participant: '4915@s.whatsapp.net' }, message: { conversation: 'Frage' } } })
      await session.send(CHAT, { image: Buffer.from('x') }, { id: 'Q2', fromMe: true, sender: 'me', preview: '[image]' })
      expect(sendMessage).toHaveBeenLastCalledWith(CHAT, { image: expect.any(Buffer) }, { quoted: { key: { remoteJid: CHAT, id: 'Q2', fromMe: true }, message: { conversation: '[image]' } } })
    })
  })

  it('sends only while the connection is open', async () => {
    await expect(session.sendText(CHAT, 'hi')).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
    await session.start()
    await expect(session.sendText(CHAT, 'hi')).rejects.toBeInstanceOf(WhatsAppNotConnectedError)
    const sendMessage = vi.fn(async () => ({}))
    ;(last() as unknown as { sendMessage: unknown }).sendMessage = sendMessage
    last().ev.emit('connection.update', { connection: 'open' })
    await session.sendText(CHAT, 'hi')
    expect(sendMessage).toHaveBeenCalledWith(CHAT, { text: 'hi' })
  })

  /** A session that retries within milliseconds, so the tests need no fake clock (the reconnect reads real files). */
  const quick = (): InstanceType<typeof WhatsAppSession> => new WhatsAppSession({ userId: 'u1', authDir: join(dir, 'auth'), keyManager, chats, media, logger, reconnectBaseMs: 5 })

  it('keeps trying when a reconnect itself fails, instead of stalling', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    const fast = quick()
    await fast.start()
    await pair(last())
    vi.mocked(baileys.default).mockImplementationOnce(() => { throw new Error('EPERM') })
    closeWith(last(), DisconnectReason.connectionLost)
    await until(async () => ((await fast.getStatus()).lastError ?? '').includes('EPERM'))
    // the failed attempt scheduled the next one, which made a socket
    await until(() => sockets.length === 2)
    await fast.stop()
  })

  it('also keeps trying when the fresh socket after a scan cannot be made', async () => {
    const baileys = await import('@whiskeysockets/baileys')
    const fast = quick()
    await fast.start()
    await pair(last())
    vi.mocked(baileys.default).mockImplementationOnce(() => { throw new Error('EPERM') })
    closeWith(last(), DisconnectReason.restartRequired)
    await until(async () => ((await fast.getStatus()).lastError ?? '').includes('EPERM'))
    await until(() => sockets.length === 2)
    await fast.stop()
  })

  it('says whether WhatsApp was told about the logout', async () => {
    await session.start()
    expect(await session.logout()).toBe(true)
    expect(await session.logout()).toBe(false)
  })

  it('stops without reconnecting and keeps the keys', async () => {
    await session.start()
    await pair(last())
    await session.stop()
    expect(last().end).toHaveBeenCalled()
    expect((await session.getStatus()).state).toBe('off')
    expect(await linked()).toBe(true)
  })

  it('logs out: asks WhatsApp, removes keys and stored chats', async () => {
    await session.start()
    await pair(last())
    last().ev.emit('messages.upsert', { type: 'notify', messages: [{ key: { remoteJid: CHAT, id: 'M1', fromMe: false }, messageTimestamp: 1_700_000_000, message: { conversation: 'x' } }] })
    await settle()
    const socket = last()
    await session.logout()
    expect(socket.logout).toHaveBeenCalled()
    expect(await linked()).toBe(false)
    expect(await chats.counts()).toEqual({ chats: 0, messages: 0 })
    expect(await session.getStatus()).toMatchObject({ state: 'off', linked: false })
  })

  it('logs the problem and still removes the keys when WhatsApp cannot confirm the logout', async () => {
    await session.start()
    last().logout.mockRejectedValueOnce(new Error('offline'))
    await session.logout()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('did not confirm the logout'), expect.anything())
  })
})
