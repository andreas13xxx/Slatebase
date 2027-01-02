/**
 * WhatsAppSession — one user's live link to WhatsApp (a Baileys socket), its reconnects, and the
 * hand-over of chats and messages to the {@link ChatStore}.
 *
 * Linking works like WhatsApp Web: the phone scans a QR code, afterwards the keys stay encrypted on
 * disk and the link comes back after a restart. Baileys is an unofficial client: WhatsApp can ban the
 * number. The module reads and stores, and sends only when {@link WhatsAppSession.sendText} is called
 * for a user's explicit click; it never sends on its own.
 */

import makeWASocket, { Browsers, BufferJSON, DisconnectReason, downloadMediaMessage, jidNormalizedUser, makeCacheableSignalKeyStore } from '@whiskeysockets/baileys'
import type { AnyMessageContent, Chat, Contact, WAMessage, WASocket } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { isAccountLinked, openEncryptedAuthState, wipeAuthState } from './auth-store.js'
import type { ChatStore, LidPair } from './chat-store.js'
import { WhatsAppMediaUnavailableError, WhatsAppNotConnectedError } from './errors.js'
import { isMediaKind, mediaTypeFor, safeIdPart, thumbFileName } from './media.js'
import type { MediaStore } from './media-store.js'
import { contentChangeOfMessage, hdParentOf, isConversationJid, lidPairsOf, nameFromJid, normalizeMessage } from './normalize.js'
import { statusOfMessage } from './message-status.js'
import type { StatusChange } from './message-status.js'
import { StatusTracker } from './status-tracker.js'
import { reactionOfEvent, reactionOfMessage } from './reactions.js'
import type { ContentChange } from './normalize.js'
import type { IncomingReaction } from './reactions.js'
import { PreviewReloader } from './preview-reload.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppConnectionState, WhatsAppMedia, WhatsAppMessage, WhatsAppPreviewReload, WhatsAppStatus, WhatsAppUpdate } from './types.js'

/** The logger type Baileys expects (pino-like). */
type BaileysLogger = NonNullable<NonNullable<Parameters<typeof makeWASocket>[0]['logger']>>

/** First reconnect delay; it doubles up to {@link MAX_RECONNECT_MS}. */
const BASE_RECONNECT_MS = 2_000
const MAX_RECONNECT_MS = 60_000

export interface WhatsAppSessionDeps {
  userId: string
  /** `data/whatsapp/auth/<userId>` */
  authDir: string
  keyManager: IModuleSecretKeyManager
  chats: ChatStore
  media: MediaStore
  logger: ILogger
  /** Called once WhatsApp ended the link and the keys were wiped. */
  onLoggedOut?: () => void
  /** Called when something changed that an open client should show: a stored message, or the link state. */
  onUpdate?: (update: WhatsAppUpdate) => void
  /** Called when a contact changed or removed its profile picture: the stored picture is stale. Gets the contact's ids. */
  onAvatarChanged?: (ids: string[]) => void
  /** First reconnect delay in ms (it doubles up to a minute). Tests shorten it. */
  reconnectBaseMs?: number
}

/**
 * Baileys logs through a pino-like logger; at `trace`/`debug` that includes private data. Only the
 * message text of warnings and errors is passed on (never the data object), so a problem inside the
 * library is not silent and nothing private lands in the log.
 */
function createBaileysLogger(logger: ILogger): BaileysLogger {
  const text = (obj: unknown, msg?: string): string => msg ?? (typeof obj === 'string' ? obj : obj instanceof Error ? obj.message : 'no message')
  const adapter: BaileysLogger = {
    level: 'warn',
    child: () => adapter,
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: (obj: unknown, msg?: string) => logger.warn(`WhatsApp (Baileys): ${text(obj, msg)}`),
    error: (obj: unknown, msg?: string) => logger.warn(`WhatsApp (Baileys) error: ${text(obj, msg)}`),
  }
  return adapter
}

export class WhatsAppSession {
  /** The pin snapshot was asked for at the start of this run. */
  private pinsSynced = false
  /** The pin snapshot was asked for again once the history was stored (on a fresh link the chats did not exist at the start). */
  private pinsSyncedAfterHistory = false
  private socket: WASocket | null = null
  private state: WhatsAppConnectionState = 'off'
  private qr: string | null = null
  private account: string | null = null
  private lastError: string | null = null
  private historyProgress: number | null = null
  private attempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  /** Set while the session is meant to run; cleared by `stop()` so a late close does not reconnect. */
  private wanted = false
  /** Raised by every start, stop and logout: a `connect()` that began before one of them must not open a socket. */
  private generation = 0
  /** Names of contacts by id, for chats that arrive without one. `book`: from the address book; otherwise a push name (the person's own choice). */
  private readonly contactNames = new Map<string, { name: string; book: boolean }>()
  /** Group subjects by id, kept for groups whose chat is not stored yet. */
  private readonly groupSubjects = new Map<string, string>()
  /** What a person's presence said last: online now, and when they were last seen (epoch seconds) when they share it. */
  private readonly presences = new Map<string, { online: boolean; lastSeen: number | null }>()
  /** When the presence of a chat was last asked for (ms), so opening a chat again soon does not subscribe again. */
  private readonly presenceAsked = new Map<string, number>()
  /**
   * WhatsApp sends presence only to a client that is online itself. The link stays "unavailable" (so the phone keeps
   * its notifications); while a chat is being looked at it goes "available" and drops back after a quiet time.
   */
  private presenceOnline = false
  /** Preview pictures of HD copies that came before their normal message (chat id | message id -> picture). */
  private readonly hdThumbs = new Map<string, Buffer>()
  private presenceOffTimer: ReturnType<typeof setTimeout> | null = null
  /** Set once the media quota was found full, so the log says it once per session. */
  private quotaWarned = false
  private readonly baileysLogger: BaileysLogger
  private readonly previews: PreviewReloader
  /** Collects the ticks of own messages and writes them in bursts. */
  private readonly statusTracker: StatusTracker
  /** Serializes {@link fillThumb}. */
  private fillQueue: Promise<unknown> = Promise.resolve()

  constructor(private readonly deps: WhatsAppSessionDeps) {
    this.baileysLogger = createBaileysLogger(deps.logger)
    this.previews = new PreviewReloader({
      chats: deps.chats,
      socket: () => (this.state === 'open' ? this.socket : null),
      onUpdate: (chatId) => deps.onUpdate?.({ kind: 'message', chatId }),
    })
    this.statusTracker = new StatusTracker({
      chats: deps.chats,
      socket: () => (this.state === 'open' ? this.socket : null),
      resolve: (jid) => deps.chats.resolve(jid),
      onUpdate: (chatId) => deps.onUpdate?.({ kind: 'message', chatId }),
      logger: deps.logger,
    })
  }

  /** State of the preview reload of a chat (the id is resolved here). */
  async previewReloadStatus(rawChatId: string): Promise<WhatsAppPreviewReload> {
    return this.previews.status(await this.deps.chats.resolve(rawChatId))
  }

  /** Asks the phone for the older messages of a chat so their previews can be stored. See {@link PreviewReloader}. */
  async reloadPreviews(rawChatId: string): Promise<WhatsAppPreviewReload> {
    return this.previews.start(await this.deps.chats.resolve(rawChatId))
  }

  /** True when login keys are stored for the user. */
  isLinked(): Promise<boolean> {
    return isAccountLinked(this.deps.authDir, this.deps.keyManager, this.deps.logger)
  }

  async getStatus(): Promise<WhatsAppStatus> {
    const counts = await this.deps.chats.counts()
    return {
      state: this.state,
      qr: this.state === 'qr' ? this.qr : null,
      linked: await this.isLinked(),
      account: this.account,
      lastError: this.lastError,
      historyProgress: this.historyProgress,
      chatLimit: WHATSAPP_LIMITS.maxChats,
      chats: counts.chats,
      messages: counts.messages,
    }
  }

  /** Starts the link (shows a QR code when the phone is not linked yet). Does nothing when it runs. */
  async start(): Promise<void> {
    if (this.wanted) return
    this.wanted = true
    this.generation++
    this.attempt = 0
    this.lastError = null
    try {
      await this.connect()
    } catch (error) {
      // Nothing is running: a later start must be able to try again.
      this.wanted = false
      this.state = 'off'
      throw error
    }
  }

  /** Stops the socket and keeps the keys: the link comes back at the next start. */
  async stop(): Promise<void> {
    this.wanted = false
    this.clearReconnect()
    this.closeSocket()
    this.state = 'off'
    this.qr = null
    await this.statusTracker.stop()
    await this.deps.chats.flush().catch((error: unknown) => this.deps.logger.error('Could not save the WhatsApp chat list on stop', { userId: this.deps.userId, error: String(error) }))
  }

  /**
   * Unlinks the phone (WhatsApp is told) and removes the keys and everything stored. Returns whether
   * WhatsApp was told: it is not when there was no connection, and then the phone still lists the device.
   */
  async logout(): Promise<boolean> {
    const socket = this.socket
    let told = false
    this.wanted = false
    this.clearReconnect()
    if (socket) {
      try {
        await socket.logout()
        told = true
      } catch (error) {
        // The phone may be unreachable; the keys are removed anyway, the phone's list may still show the device.
        this.deps.logger.warn('WhatsApp did not confirm the logout; the linked device may still show on the phone', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
      }
    }
    this.closeSocket()
    await this.statusTracker.stop()
    await wipeAuthState(this.deps.authDir)
    await this.deps.chats.destroy()
    this.state = 'off'
    this.qr = null
    this.account = null
    this.historyProgress = null
    this.lastError = null
    return told
  }

  // ─── Connection ────────────────────────────────────────────────────────────

  private clearReconnect(): void {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
  }

  private closeSocket(): void {
    const socket = this.socket
    this.socket = null
    this.previews.abortAll()
    void this.statusTracker.flush()
    if (!socket) return
    try {
      socket.ev.removeAllListeners('connection.update')
      socket.end(undefined)
    } catch (error) {
      this.deps.logger.warn('Closing the WhatsApp socket failed', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async connect(): Promise<void> {
    this.closeSocket()
    this.state = 'connecting'
    const generation = this.generation
    const auth = await openEncryptedAuthState(this.deps.authDir, this.deps.keyManager, this.deps.logger)
    // `stop()` or `logout()` ran while the keys were read: no socket may come up now (after a logout it would write the keys back).
    // A newer start() owns the link then: this attempt just ends, and leaves the state to the newer one.
    if (generation !== this.generation) return
    if (!this.wanted) { this.state = 'off'; return }
    const socket = makeWASocket({
      auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, this.baileysLogger) },
      logger: this.baileysLogger,
      browser: Browsers.macOS('Desktop'),
      markOnlineOnConnect: false,
      syncFullHistory: true,
    })
    this.socket = socket

    socket.ev.on('creds.update', () => {
      auth.saveCreds().catch((error: unknown) => {
        this.fail('Die WhatsApp-Zugangsdaten konnten nicht gespeichert werden', error)
      })
    })
    socket.ev.on('connection.update', (update) => { void this.onConnection(socket, update).catch((error: unknown) => this.fail('WhatsApp-Verbindung', error)) })
    socket.ev.on('messaging-history.set', (set) => {
      this.historyProgress = set.progress ?? this.historyProgress
      void this.safe('history', async () => {
        await this.learnPairs([...(set.lidPnMappings ?? []), ...this.contactPairs(set.contacts)])
        this.rememberContacts(set.contacts)
        await this.storeChats(set.chats)
        // The answer to a "reload previews" request is such a set: it moves the running reloads on.
        // The answer to an on-demand request has no sync progress and no "latest" flag; a normal history sync has.
        const { oldest, filled } = await this.storeMessages(set.messages)
        await this.previews.onHistory(oldest, filled, set.isLatest === undefined && set.progress == null)
        // On a fresh link the pins arrive at connect, before any chat is stored: ask once more now that the chats exist.
        if ((set.isLatest === true || set.progress === 100) && !this.pinsSyncedAfterHistory) {
          this.pinsSyncedAfterHistory = true
          await this.resyncPins(socket)
        }
      })
    })
    socket.ev.on('chats.upsert', (chats) => { void this.safe('chats', () => this.storeChats(chats)) })
    socket.ev.on('chats.update', (updates) => { void this.safe('chat updates', () => this.storeChats(updates as Chat[])) })
    socket.ev.on('lid-mapping.update', (pair) => { void this.safe('lid mapping', () => this.learnPairs([pair])) })
    socket.ev.on('groups.upsert', (groups) => { void this.safe('groups', () => this.nameGroups(groups)) })
    socket.ev.on('groups.update', (groups) => { void this.safe('group updates', () => this.nameGroups(groups)) })
    socket.ev.on('contacts.upsert', (contacts) => { void this.safe('contacts', () => this.applyContacts(contacts)) })
    socket.ev.on('contacts.update', (contacts) => { void this.safe('contact updates', () => this.applyContacts(contacts as Contact[])) })
    // `imgUrl` is 'changed' or 'removed' (or an address) when the person changed the picture.
    socket.ev.on('contacts.update', (contacts) => {
      for (const contact of contacts) {
        if (contact.imgUrl === undefined) continue
        this.deps.onAvatarChanged?.([contact.id, contact.lid, contact.phoneNumber].filter((id): id is string => Boolean(id)))
      }
    })
    socket.ev.on('presence.update', ({ id, presences }) => { void this.safe('presence', () => this.storePresence(id, presences)) })
    // Media is only downloaded for live messages: the links of the history sync are mostly expired.
    socket.ev.on('messages.reaction', (events) => { void this.safe('reactions', () => this.storeEventReactions(events)) })
    socket.ev.on('messages.update', (updates) => { void this.safe('message states', () => this.statusTracker.onUpdates(updates)) })
    socket.ev.on('message-receipt.update', (receipts) => { void this.safe('message receipts', () => this.statusTracker.onReceipts(receipts)) })
    socket.ev.on('messages.upsert', ({ messages, type }) => { void this.safe('messages', async () => { await this.storeMessages(messages, type === 'notify' ? socket : null) }) })
  }

  private async onConnection(socket: WASocket, update: Partial<{ connection: string; qr: string; lastDisconnect: { error?: unknown } }>): Promise<void> {
    if (socket !== this.socket) return // an old socket's late event
    if (update.qr) {
      this.qr = update.qr
      this.state = 'qr'
      this.deps.onUpdate?.({ kind: 'status' })
    }
    if (update.connection === 'open') {
      this.state = 'open'
      this.qr = null
      this.attempt = 0
      this.lastError = null
      this.account = socket.user?.id ? nameFromJid(jidNormalizedUser(socket.user.id)) : null
      this.deps.onUpdate?.({ kind: 'status' })
      void this.safe('pinned chats', () => this.syncPins(socket))
      void this.safe('lid mapping', () => this.mapStoredLids(socket))
      return
    }
    if (update.connection !== 'close') return

    const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode
    this.socket = null
    this.qr = null
    this.deps.onUpdate?.({ kind: 'status' })
    if (code === DisconnectReason.loggedOut) {
      await this.handleLoggedOut()
      return
    }
    if (!this.wanted) { this.state = 'off'; return }
    if (code === DisconnectReason.restartRequired) {
      // Normal right after the QR code was scanned: WhatsApp asks for a fresh socket.
      try {
        await this.connect()
      } catch (error) {
        this.fail('Verbindung zu WhatsApp', error)
        this.state = 'closed'
        this.scheduleReconnect()
      }
      return
    }
    // A read that fails (Windows EPERM/EBUSY) is "unknown", never "not linked": it must not end the link.
    const linked = await this.isLinked().catch((error: unknown) => {
      this.deps.logger.warn('The stored WhatsApp credentials could not be checked; the link is retried', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
      return true
    })
    if (!linked) {
      // Nobody scanned the code in time.
      this.wanted = false
      this.state = 'off'
      this.lastError = 'Der QR-Code ist abgelaufen. Verbinde erneut.'
      return
    }
    this.state = 'closed'
    this.lastError = `Verbindung unterbrochen${code !== undefined ? ` (Code ${code})` : ''}, neuer Versuch folgt`
    this.scheduleReconnect()
  }

  /** Tries to connect again after a growing delay. A failed attempt schedules the next one, so the link never stalls. */
  private scheduleReconnect(): void {
    this.clearReconnect()
    const delay = Math.min((this.deps.reconnectBaseMs ?? BASE_RECONNECT_MS) * 2 ** this.attempt, MAX_RECONNECT_MS)
    this.attempt++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (!this.wanted) return
      this.connect().catch((error: unknown) => {
        this.fail('Verbindung zu WhatsApp', error)
        if (!this.wanted) return
        this.state = 'closed'
        this.scheduleReconnect()
      })
    }, delay)
    this.reconnectTimer.unref?.()
  }

  /** WhatsApp ended the link (phone: "log out of all devices", or the number was banned). */
  private async handleLoggedOut(): Promise<void> {
    this.wanted = false
    this.closeSocket()
    await this.statusTracker.stop()
    try {
      await wipeAuthState(this.deps.authDir)
    } catch (error) {
      this.fail('Die gespeicherten WhatsApp-Schlüssel konnten nicht entfernt werden', error)
    }
    this.state = 'logged-out'
    this.account = null
    this.lastError = 'WhatsApp hat die Verbindung beendet. Verbinde das Telefon neu.'
    this.deps.logger.warn('WhatsApp ended the link of a user', { userId: this.deps.userId })
    this.deps.onLoggedOut?.()
  }

  private fail(what: string, error: unknown): void {
    const reason = error instanceof Error ? error.message : String(error)
    this.lastError = `${what}: ${reason}`
    this.deps.logger.error(`${what} failed`, { userId: this.deps.userId, error: reason })
  }

  /** Runs a handler that must never throw into Baileys: a failure is logged and shown in the status. */
  private async safe(what: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn()
    } catch (error) {
      this.fail(`WhatsApp (${what})`, error)
    }
  }

  // ─── Incoming data ─────────────────────────────────────────────────────────

  /** Remembers a name for an id. A push name never replaces an address-book name, but may replace an older push name. Returns the push name it replaced. */
  private rememberName(rawId: string, name: string, book: boolean): string | undefined {
    const id = jidNormalizedUser(rawId)
    const old = this.contactNames.get(id)
    if (old?.book && !book) return undefined
    this.contactNames.set(id, { name, book })
    return old && !old.book ? old.name : undefined
  }

  /** Remembers the names contacts carry. Returns, per id, the push name that was replaced. */
  private rememberContacts(contacts: Contact[] | undefined): Map<string, string> {
    const replaced = new Map<string, string>()
    for (const contact of contacts ?? []) {
      const book = contact.name || contact.verifiedName
      const name = book || contact.notify
      if (!name) continue
      for (const id of [contact.id, contact.lid, contact.phoneNumber]) {
        if (!id) continue
        const old = this.rememberName(id, name, Boolean(book))
        if (old) replaced.set(jidNormalizedUser(id), old)
      }
    }
    return replaced
  }

  /**
   * Gives a chat a name. An address-book name always wins; a push name only fills an unnamed chat or
   * replaces the push name it had before (`replaceable`). `create`: also for a chat that is not stored yet.
   * Returns true when the stored name changed.
   */
  private async nameChat(id: string, name: string, book: boolean, replaceable: string | undefined, create: boolean): Promise<boolean> {
    const chat = await this.deps.chats.getChat(await this.deps.chats.resolve(id))
    if (!chat && !create) return false
    // A push name replaces only a push name (known by its stored kind, or by the value it had in this run).
    if (chat && !book && chat.name !== '' && chat.nameKind !== 'push' && chat.name !== replaceable) return false
    const before = chat?.name
    await this.deps.chats.upsertChat(id, { name, nameKind: book ? 'book' : 'push' })
    return (await this.deps.chats.getChat(await this.deps.chats.resolve(id)))?.name !== before
  }

  /** Pairs of a person's LID and phone-number id that contacts carry (`lid` and `phoneNumber`). */
  private contactPairs(contacts: Contact[] | undefined): LidPair[] {
    const out: LidPair[] = []
    for (const c of contacts ?? []) {
      const lid = c.lid ?? (c.id.endsWith('@lid') ? c.id : undefined)
      const pn = c.phoneNumber ?? (c.id.endsWith('@s.whatsapp.net') ? c.id : undefined)
      if (lid && pn) out.push({ lid, pn })
    }
    return out
  }

  private async learnPairs(pairs: LidPair[]): Promise<void> {
    const clean = pairs.filter((p) => p.lid && p.pn).map((p) => ({ lid: jidNormalizedUser(p.lid), pn: jidNormalizedUser(p.pn) }))
    if (clean.length === 0) return
    // A merged chat has a new id: clients read the list again.
    const merged = await this.deps.chats.learnAliases(clean)
    // A name known under one id of the person is the name under the other id too.
    let named = false
    for (const { lid, pn } of clean) {
      const a = this.contactNames.get(pn)
      const b = this.contactNames.get(lid)
      // The address-book name of either id wins over a push name.
      const best = a?.book ? a : b?.book ? b : a ?? b
      if (!best) continue
      const replaceable = a && !a.book ? a.name : undefined
      this.rememberName(pn, best.name, best.book)
      this.rememberName(lid, best.name, best.book)
      if (await this.nameChat(pn, best.name, best.book, replaceable, false)) named = true
    }
    if (merged || named) this.deps.onUpdate?.({ kind: 'status' })
  }

  /** Asks WhatsApp for the number of every stored LID chat that has none yet (chats stored before pairs were kept). */
  private async mapStoredLids(socket: WASocket): Promise<void> {
    const lids = await this.deps.chats.unmappedLids()
    if (lids.length === 0) return
    const found = await socket.signalRepository.lidMapping.getPNsForLIDs(lids)
    await this.learnPairs(found ?? [])
  }

  private async applyContacts(contacts: Contact[]): Promise<void> {
    await this.learnPairs(this.contactPairs(contacts))
    const replaced = this.rememberContacts(contacts)
    for (const contact of contacts) {
      const book = contact.name || contact.verifiedName
      const name = book || contact.notify
      if (!name) continue
      for (const id of [contact.id, contact.lid, contact.phoneNumber]) {
        if (id && isConversationJid(id)) await this.nameChat(id, name, Boolean(book), replaced.get(jidNormalizedUser(id)), false)
      }
    }
  }

  /** A group's subject names its chat (the chat events do not always carry it). */
  private async nameGroups(groups: Array<{ id?: string | undefined; subject?: string | undefined }>): Promise<void> {
    for (const group of groups) {
      if (!group.id || !group.subject) continue
      // Kept for a group whose chat appears later with its first message.
      this.groupSubjects.set(group.id, group.subject)
      await this.deps.chats.renameExisting(group.id, group.subject)
    }
  }

  private async storeChats(chats: Chat[] | undefined): Promise<void> {
    let pinChanged = false
    for (const chat of chats ?? []) {
      if (!isConversationJid(chat.id)) continue
      const id = await this.deps.chats.resolve(jidNormalizedUser(chat.id))
      if (id.endsWith('@g.us')) {
        const name = chat.name || chat.displayName || this.groupSubjects.get(id)
        await this.deps.chats.upsertChat(id, { name: name ?? undefined })
      } else {
        // The chat record's own name is often stale or only the number: it fills an unnamed chat, never replaces a name
        // that came from the address book or from the person's own WhatsApp name.
        const known = this.contactNames.get(id)
        if (known) await this.nameChat(id, known.name, known.book, undefined, true)
        else await this.deps.chats.upsertChat(id, { name: chat.name || chat.displayName || undefined, onlyIfUnnamed: true })
      }
      // `pinned` is a time when pinned and null/0 when not; an update without the field says nothing about it.
      if (chat.pinned !== undefined) {
        const before = (await this.deps.chats.getChat(id))?.pinned
        await this.deps.chats.setPinned(id, typeof chat.pinned === 'number' && chat.pinned > 0)
        if (before !== undefined && before !== ((await this.deps.chats.getChat(id))?.pinned)) pinChanged = true
      }
    }
    // The list order changed: clients read the chats again.
    if (pinChanged) this.deps.onUpdate?.({ kind: 'status' })
  }

  /** Stores the messages; returns the oldest timestamp (s) it saw per chat and how many previews it added to known messages. */
  private async storeMessages(messages: WAMessage[] | undefined, mediaSocket: WASocket | null = null): Promise<{ oldest: Map<string, number>; filled: Map<string, number> }> {
    const byChat = new Map<string, WhatsAppMessage[]>()
    const oldest = new Map<string, number>()
    const filled = new Map<string, number>()
    const withThumb = new Map<string, Set<string>>()
    const refreshed = new Set<string>()
    // One person has a LID and a number; the pair on the message keys is learned before anything is stored.
    await this.learnPairs((messages ?? []).flatMap((m) => lidPairsOf(m.key)))
    const resolve = await this.deps.chats.resolver()
    const reactions: IncomingReaction[] = []
    const states = new Map<string, Array<{ id: string; change: StatusChange }>>()
    const contentChanges: ContentChange[] = []
    // HD copies first: a copy and its normal message may arrive in one batch, in either order.
    for (const raw of messages ?? []) {
      const copy = hdParentOf(raw) ? normalizeMessage(raw, resolve) : null
      if (!copy?.hdParentId || !copy.thumb) continue
      if (this.hdThumbs.size >= 200) this.hdThumbs.delete(this.hdThumbs.keys().next().value as string)
      this.hdThumbs.set(`${copy.chatId}|${copy.hdParentId}`, copy.thumb)
    }
    for (const raw of messages ?? []) {
      // An edit or a delete-for-everyone is no message of its own: it changes the stored one.
      const contentChange = contentChangeOfMessage(raw, resolve)
      if (contentChange) { contentChanges.push(contentChange); continue }
      // A reaction is no message of its own: it goes onto the message it belongs to.
      const reaction = reactionOfMessage(raw, resolve)
      if (reaction) { reactions.push(reaction); continue }
      const normalized = normalizeMessage(raw, resolve)
      if (!normalized) continue
      if (normalized.hdParentId) {
        // The HD copy of a photo or video is no message of its own. Its preview picture (the normal message often has none)
        // goes onto the normal one: now when that is stored already, else when it comes (`hdThumbs`, filled above).
        const key = `${normalized.chatId}|${normalized.hdParentId}`
        if (normalized.thumb && (await this.deps.chats.hasMessage(normalized.chatId, normalized.hdParentId))) {
          this.hdThumbs.delete(key)
          if (await this.fillThumb(normalized.chatId, normalized.hdParentId, normalized.thumb, withThumb)) {
            refreshed.add(normalized.chatId)
            filled.set(normalized.chatId, (filled.get(normalized.chatId) ?? 0) + 1)
          }
        }
        // Stored as a message by an older version: take it out, it is the same photo twice.
        if (await this.deps.chats.removeMessage(normalized.chatId, normalized.message.id)) refreshed.add(normalized.chatId)
        continue
      }
      // The HD copy may have arrived before the normal message.
      const early = this.hdThumbs.get(`${normalized.chatId}|${normalized.message.id}`)
      if (early) {
        this.hdThumbs.delete(`${normalized.chatId}|${normalized.message.id}`)
        if (!normalized.thumb) normalized.thumb = early
      }
      if (normalized.claim && isMediaKind(normalized.message.kind)) {
        const stored = mediaSocket ? await this.downloadMedia(mediaSocket, raw, normalized.chatId, normalized.message, normalized.claim) : false
        // What was not fetched now can be fetched later, on request: keep what that takes.
        if (!stored && normalized.ref) normalized.message.mediaRef = normalized.ref
      }
      // A message that is stored already keeps its record, so a newer state of it goes in as a change.
      const state = statusOfMessage(raw, mediaSocket !== null)
      if (state && normalized.message.fromMe) {
        if (await this.deps.chats.hasMessage(normalized.chatId, normalized.message.id)) {
          states.set(normalized.chatId, [...(states.get(normalized.chatId) ?? []), { id: normalized.message.id, change: state }])
        } else {
          normalized.message.status = state.s
          if (state.e) normalized.message.statusError = state.e
        }
      }
      oldest.set(normalized.chatId, Math.min(oldest.get(normalized.chatId) ?? Infinity, normalized.message.ts))
      if (normalized.thumb) {
        // A new message keeps its preview with the record; a known one is dropped by addMessages, so its preview is added to it.
        if (!(await this.deps.chats.hasMessage(normalized.chatId, normalized.message.id))) await this.storeThumb(normalized.chatId, normalized.message, normalized.thumb)
        else if (await this.fillThumb(normalized.chatId, normalized.message.id, normalized.thumb, withThumb)) {
          refreshed.add(normalized.chatId)
          filled.set(normalized.chatId, (filled.get(normalized.chatId) ?? 0) + 1)
        }
      }
      const list = byChat.get(normalized.chatId) ?? []
      list.push(normalized.message)
      byChat.set(normalized.chatId, list)
      // A person's push name names a 1:1 chat that has no other name yet.
      if (!normalized.message.fromMe && !normalized.chatId.endsWith('@g.us') && raw.pushName) {
        const replaced = this.rememberName(normalized.chatId, raw.pushName, false)
        const known = this.contactNames.get(normalized.chatId)
        if (known && !known.book) await this.nameChat(normalized.chatId, known.name, false, replaced, true)
      }
    }
    for (const [chatId, list] of byChat) {
      const contact = this.contactNames.get(chatId)
      if (contact?.book) await this.deps.chats.upsertChat(chatId, { name: contact.name, nameKind: 'book' })
      else if (contact) await this.nameChat(chatId, contact.name, false, contact.name, true)
      else if (this.groupSubjects.has(chatId)) await this.nameChat(chatId, this.groupSubjects.get(chatId) ?? '', true, undefined, true)
      // Only live messages count as unread; the history a new link brings is not news.
      const added = await this.deps.chats.addMessages(chatId, list, { countUnread: mediaSocket !== null })
      if (added > 0 || refreshed.has(chatId)) this.deps.onUpdate?.({ kind: 'message', chatId })
    }
    for (const chatId of refreshed) if (!byChat.has(chatId)) this.deps.onUpdate?.({ kind: 'message', chatId })
    for (const [chatId, changes] of states) {
      if (await this.deps.chats.setStatuses(chatId, changes)) this.deps.onUpdate?.({ kind: 'message', chatId: await this.deps.chats.resolve(chatId) })
    }
    // After the messages are stored: an edit may arrive in the same batch as the message it edits.
    for (const { chatId, targetId, kind, text, sender } of contentChanges) {
      if (await this.deps.chats.setContentChange(chatId, targetId, { kind, text, sender })) this.deps.onUpdate?.({ kind: 'message', chatId: await this.deps.chats.resolve(chatId) })
    }
    await this.applyReactions(reactions)
    return { oldest, filled }
  }

  private async storeEventReactions(events: Array<Parameters<typeof reactionOfEvent>[0]>): Promise<void> {
    await this.learnPairs(events.flatMap((e) => lidPairsOf(e.key)))
    const resolve = await this.deps.chats.resolver()
    await this.applyReactions(events.map((e) => reactionOfEvent(e, resolve)).filter((r): r is IncomingReaction => r !== null))
  }

  /** Puts reactions onto their messages. No unread count, no chat preview: a reaction is not news in the list. */
  private async applyReactions(reactions: IncomingReaction[]): Promise<void> {
    for (const { chatId, targetId, change } of reactions) {
      if (await this.deps.chats.setReaction(chatId, targetId, change)) this.deps.onUpdate?.({ kind: 'message', chatId: await this.deps.chats.resolve(chatId) })
    }
  }

  /**
   * Adds the preview of a message that is stored already (it came without one, or before previews were kept).
   * True when it was added now; false when it has one, the quota is full, or the message is gone.
   * One at a time, so two sets with the same message do not both save and count the file. `withThumb` holds,
   * per chat, the ids that carry the mark (read once per call).
   */
  private fillThumb(chatId: string, messageId: string, thumb: Buffer, withThumb: Map<string, Set<string>>): Promise<boolean> {
    const run = this.fillQueue.then(() => this.fillThumbNow(chatId, messageId, thumb, withThumb))
    this.fillQueue = run.catch(() => undefined)
    return run
  }

  private async fillThumbNow(chatId: string, messageId: string, thumb: Buffer, withThumb: Map<string, Set<string>>): Promise<boolean> {
    try {
      const file = thumbFileName(messageId)
      const exists = await this.deps.media.has(chatId, file)
      if (exists) {
        // The file is there. Without the mark (a crash between the two writes) only the mark is missing.
        let marked = withThumb.get(chatId)
        if (!marked) {
          marked = new Set((await this.deps.chats.getAllMessages(chatId)).filter((m) => m.thumb).map((m) => m.id))
          withThumb.set(chatId, marked)
        }
        if (marked.has(messageId)) return false
        if (!(await this.deps.chats.attachThumb(chatId, messageId))) return false
        marked.add(messageId)
        return true
      }
      if (!(await this.deps.media.save(chatId, file, thumb))) return false
      if (await this.deps.chats.attachThumb(chatId, messageId)) { withThumb.get(chatId)?.add(messageId); return true }
      await this.deps.media.remove(chatId, file) // the message vanished meanwhile: no orphan file
      return false
    } catch (error) {
      this.deps.logger.warn('A WhatsApp preview picture could not be added', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  /** Keeps the preview picture that came with the message, also when the medium itself is not stored. A full quota just skips it. */
  private async storeThumb(chatId: string, message: WhatsAppMessage, thumb: Buffer): Promise<void> {
    try {
      const file = thumbFileName(message.id)
      if ((await this.deps.media.has(chatId, file)) || (await this.deps.media.save(chatId, file, thumb))) message.thumb = true
    } catch (error) {
      this.deps.logger.warn('A WhatsApp preview picture could not be stored', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * Downloads the medium of a live message and stores it. A medium that is too big, does not fit the
   * quota or cannot be fetched is left out; the message is kept either way and the reason is logged
   * (without content).
   */
  private async downloadMedia(socket: WASocket, raw: WAMessage, chatId: string, message: WhatsAppMessage, claim: { mime: string | undefined; size: number | null }): Promise<boolean> {
    if (claim.size !== null && claim.size > WHATSAPP_LIMITS.maxMediaBytes) {
      this.deps.logger.warn('A WhatsApp medium is over the size limit and was not downloaded', { userId: this.deps.userId, size: claim.size })
      return false
    }
    try {
      const data = await downloadMediaMessage(raw, 'buffer', {}, { logger: this.baileysLogger, reuploadRequest: socket.updateMediaMessage })
      if (data.length > WHATSAPP_LIMITS.maxMediaBytes) {
        this.deps.logger.warn('A WhatsApp medium is over the size limit and was not stored', { userId: this.deps.userId, size: data.length })
        return false
      }
      const type = mediaTypeFor(message.kind, claim.mime, message.fileName)
      const file = `${safeIdPart(message.id)}.${type.ext}`
      if (!(await this.deps.media.save(chatId, file, data))) {
        if (!this.quotaWarned) {
          this.quotaWarned = true
          this.deps.logger.warn('The WhatsApp media quota of a user is full; new media is not stored', { userId: this.deps.userId })
        }
        this.lastError = 'Der Speicher für WhatsApp-Medien ist voll. Neue Medien werden nicht gespeichert.'
        return false
      }
      message.media = { file, mime: type.mime, size: data.length }
      return true
    } catch (error) {
      this.deps.logger.warn('A WhatsApp medium could not be downloaded', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
      return false
    }
  }

  /**
   * Fetches the medium of an older message on request, from the reference kept with it. WhatsApp's link
   * may have expired; then the phone is asked to upload it again, which only works while it is online.
   */
  async fetchStoredMedia(chatId: string, message: WhatsAppMessage): Promise<WhatsAppMedia> {
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    const ref = message.mediaRef
    if (!ref) throw new WhatsAppMediaUnavailableError()
    try {
      const body = JSON.parse(ref.data, BufferJSON.reviver) as { mimetype?: string; fileLength?: unknown }
      const raw = {
        key: { remoteJid: message.origin?.chat ?? chatId, id: message.id, fromMe: message.fromMe, ...(message.fromMe ? {} : { participant: message.origin?.sender ?? message.sender }) },
        message: { [ref.type]: body },
      } as unknown as WAMessage
      const data = await downloadMediaMessage(raw, 'buffer', {}, { logger: this.baileysLogger, reuploadRequest: socket.updateMediaMessage })
      if (data.length > WHATSAPP_LIMITS.maxMediaBytes) throw new Error('over the size limit')
      const type = mediaTypeFor(message.kind, body.mimetype, message.fileName)
      const file = `${safeIdPart(message.id)}.${type.ext}`
      if (!(await this.deps.media.save(chatId, file, data))) {
        this.lastError = 'Der Speicher für WhatsApp-Medien ist voll. Neue Medien werden nicht gespeichert.'
        throw new WhatsAppMediaUnavailableError('Der Speicher für WhatsApp-Medien ist voll.')
      }
      return { file, mime: type.mime, size: data.length }
    } catch (error) {
      if (error instanceof WhatsAppMediaUnavailableError) throw error
      this.deps.logger.warn('A stored WhatsApp medium could not be fetched', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) })
      throw new WhatsAppMediaUnavailableError()
    }
  }

  private async storePresence(id: string, presences: Record<string, { lastKnownPresence?: string; lastSeen?: number }>): Promise<void> {
    // A 1:1 chat's presence comes under the person's id; a group's carries one entry per participant (not used).
    if (id.endsWith('@g.us')) return
    const entry = presences[id] ?? Object.values(presences)[0]
    if (!entry) return
    // Kept under the chat's id, so a presence that came under the person's LID is found by the number's chat.
    const key = await this.deps.chats.resolve(jidNormalizedUser(id))
    const previous = this.presences.get(key)
    const online = entry.lastKnownPresence === 'available' || entry.lastKnownPresence === 'composing' || entry.lastKnownPresence === 'recording'
    const lastSeen = typeof entry.lastSeen === 'number' && entry.lastSeen > 0 ? entry.lastSeen : (previous?.lastSeen ?? null)
    this.presences.set(key, { online, lastSeen })
  }

  /** Goes "available" (once) and arms the timer that returns to "unavailable" after 2 quiet minutes. */
  private async holdOnline(socket: WASocket): Promise<void> {
    if (this.presenceOffTimer) clearTimeout(this.presenceOffTimer)
    this.presenceOffTimer = setTimeout(() => {
      this.presenceOffTimer = null
      this.presenceOnline = false
      this.presenceAsked.clear()
      socket.sendPresenceUpdate('unavailable').catch((error: unknown) => this.deps.logger.warn('Could not set the WhatsApp link back to unavailable', { userId: this.deps.userId, error: error instanceof Error ? error.message : String(error) }))
    }, 120_000)
    this.presenceOffTimer.unref()
    if (this.presenceOnline) return
    this.presenceOnline = true
    await socket.sendPresenceUpdate('available')
  }

  /**
   * Whether a person is online and when they were last seen. Subscribes to the person's presence (at most
   * once a minute per chat); the answer of the first call is usually empty, the next one has the value.
   * `lastSeen` stays `null` when the person hides it. Groups have no presence.
   */
  async presenceOf(rawChatId: string): Promise<{ online: boolean; lastSeen: number | null } | null> {
    const chatId = await this.deps.chats.resolve(rawChatId)
    if (chatId.endsWith('@g.us')) return null
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    const now = Date.now()
    await this.holdOnline(socket)
    if (now - (this.presenceAsked.get(chatId) ?? 0) > 60_000) {
      this.presenceAsked.set(chatId, now)
      await socket.presenceSubscribe(chatId)
      // People are addressed by a LID now; WhatsApp answers a subscription to the number, or to the LID, or both.
      const lid = await socket.signalRepository.lidMapping.getLIDForPN(chatId).catch(() => null)
      if (lid) await socket.presenceSubscribe(lid)
    }
    return this.presences.get(chatId) ?? null
  }

  /** The "about" text of a person (their status), or `null` when they have none or hide it. Needs an open connection. */
  async aboutOf(rawChatId: string): Promise<string | null> {
    const chatId = await this.deps.chats.resolve(rawChatId)
    if (chatId.endsWith('@g.us')) return null
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    const result = await socket.fetchStatus(chatId)
    const status = (result?.[0] as { status?: { status?: unknown } } | undefined)?.status?.status
    return typeof status === 'string' && status.trim() !== '' ? status.trim().slice(0, 500) : null
  }

  /**
   * Address of a chat's profile picture, or `undefined` when it has none or hides it. Needs an open
   * connection; any other failure is thrown so it is not mistaken for "no picture".
   */
  async profilePictureUrl(chatId: string): Promise<string | undefined> {
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    try {
      return await socket.profilePictureUrl(chatId, 'preview')
    } catch (error) {
      // WhatsApp answers "not found" (no picture) or "not authorized" (hidden by the contact's privacy setting).
      const status = (error as { data?: unknown; output?: { statusCode?: number } }).data ?? (error as { output?: { statusCode?: number } }).output?.statusCode
      if (Number(status) === 401 || Number(status) === 404) return undefined
      throw error
    }
  }

  /**
   * WhatsApp sends pins only with the settings snapshot. A pin that arrives before its chat is stored waits in
   * memory and is lost on a restart, so on every start the stored sync version is dropped once and the
   * snapshot fetched again, which re-delivers every pin. Runs once per start of the server.
   */
  private async syncPins(socket: WASocket): Promise<void> {
    if (this.pinsSynced) return
    this.pinsSynced = true
    await this.resyncPins(socket)
  }

  /** Drops the stored sync version of the settings snapshot and fetches it again, which re-delivers every pin. */
  private async resyncPins(socket: WASocket): Promise<void> {
    await socket.authState.keys.set({ 'app-state-sync-version': { regular_low: null } })
    await socket.resyncAppState(['regular_low'], false)
    this.deps.onUpdate?.({ kind: 'status' })
  }

  /** Shows a problem of a background task in the status. */
  reportProblem(message: string): void {
    this.lastError = message
  }

  /**
   * Sends a message (text, or a medium) to a chat, as an answer to `quoted` when given. Needs an open
   * connection. `quoted` is rebuilt from the stored record: WhatsApp needs its key and a text to show.
   */
  async send(chatId: string, content: AnyMessageContent, quoted?: { id: string; fromMe: boolean; sender: string; preview: string }): Promise<void> {
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    if (!quoted) {
      await socket.sendMessage(chatId, content)
      return
    }
    const original = {
      key: { remoteJid: chatId, id: quoted.id, fromMe: quoted.fromMe, ...(quoted.fromMe || !chatId.endsWith('@g.us') ? {} : { participant: quoted.sender }) },
      message: { conversation: quoted.preview },
    } as unknown as WAMessage
    await socket.sendMessage(chatId, content, { quoted: original })
  }

  /**
   * Reacts to a stored message (an empty `emoji` takes the reaction back). The key must name the message the
   * way WhatsApp addressed it: the original chat address (`origin.chat`, a LID where the app stores the number)
   * and, in a group, the original sender. Needs an open connection.
   */
  async sendReaction(chatId: string, target: { id: string; fromMe: boolean; sender: string; origin?: { chat?: string | undefined; sender?: string | undefined } | undefined }, emoji: string): Promise<void> {
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    const remoteJid = target.origin?.chat ?? chatId
    const participant = target.fromMe || !chatId.endsWith('@g.us') ? undefined : (target.origin?.sender ?? target.sender)
    await socket.sendMessage(remoteJid, { react: { text: emoji, key: { remoteJid, id: target.id, fromMe: target.fromMe, ...(participant ? { participant } : {}) } } })
  }

  /**
   * Deletes an own message for everyone. The key names the message the way WhatsApp addressed it (the original chat
   * address, a LID where the app stores the number). WhatsApp allows it only for a limited time after sending and
   * gives no answer when it refuses. Needs an open connection.
   */
  async sendRevoke(chatId: string, target: { id: string; origin?: { chat?: string | undefined } | undefined }): Promise<void> {
    const socket = this.socket
    if (!socket || this.state !== 'open') throw new WhatsAppNotConnectedError()
    const remoteJid = target.origin?.chat ?? chatId
    await socket.sendMessage(remoteJid, { delete: { remoteJid, id: target.id, fromMe: true } })
  }

  /** Sends a text to a chat. Needs an open connection. */
  async sendText(chatId: string, text: string, quoted?: { id: string; fromMe: boolean; sender: string; preview: string }): Promise<void> {
    await this.send(chatId, { text }, quoted)
  }
}
