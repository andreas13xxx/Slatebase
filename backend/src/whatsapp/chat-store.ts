/**
 * ChatStore — the chats and messages one user's WhatsApp account has delivered.
 *
 * Layout under `data/whatsapp/chats/<userId>/`: `chats.json` (the chat list) and `messages/<hash>.jsonl`
 * (one JSON line per message of a chat). Messages are stored as received and are the source for the
 * view and for the import into the vault; media bodies are not stored. All in memory is lazy and
 * bounded by the limits in {@link WHATSAPP_LIMITS}.
 */

import { createHash, randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import { writeJsonFileAtomic } from '../shared/json-file-store.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppChat, WhatsAppMedia, WhatsAppMessage, WhatsAppMessagePage, WhatsAppMessageView } from './types.js'

/** How long chat-list changes are collected before `chats.json` is written. */
const FLUSH_DELAY_MS = 2_000
/** A chat file with this many more lines than the limit is rewritten, trimmed. */
const TRIM_SLACK = 1_000

type ChatMap = Record<string, WhatsAppChat>

const fileKey = (chatId: string): string => createHash('sha256').update(chatId).digest('hex').slice(0, 32)

/** A later change to a stored message: its medium was fetched afterwards. Lines are only ever appended. */
interface MessagePatch { p: string; media: WhatsAppMedia }

function parsePatchLine(line: string): MessagePatch | null {
  try {
    const value = JSON.parse(line) as Partial<MessagePatch>
    if (typeof value.p !== 'string' || !value.media || typeof value.media.file !== 'string') return null
    return value as MessagePatch
  } catch {
    return null
  }
}

function parseMessageLine(line: string): WhatsAppMessage | null {
  try {
    const value = JSON.parse(line) as Partial<WhatsAppMessage>
    if (typeof value.id !== 'string' || typeof value.ts !== 'number' || typeof value.sender !== 'string' || typeof value.text !== 'string') return null
    return value as WhatsAppMessage
  } catch {
    return null
  }
}

/** A message as a client sees it: the media reference stays on the server and shows as "can be fetched". */
export function toView(message: WhatsAppMessage): WhatsAppMessageView {
  const { mediaRef, ...rest } = message
  return mediaRef && !message.media ? { ...rest, mediaLoadable: true } : rest
}

export class ChatStore {
  private chats: ChatMap | null = null
  /** The first load, shared by everyone who asks while it runs: two loads would each build their own map. */
  private loading: Promise<ChatMap> | null = null
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Ids already stored per chat, built on first use. */
  private readonly ids = new Map<string, Set<string>>()
  private readonly lines = new Map<string, number>()
  private readonly locks = new KeyedMutex()
  /** Pin changes that arrived before their chat was stored (the phone's settings sync comes first); applied when the chat appears. */
  private readonly pendingPins = new Map<string, boolean>()

  constructor(private readonly dir: string, private readonly logger: ILogger) {}

  private get chatsFile(): string { return path.join(this.dir, 'chats.json') }
  private messagesFile(chatId: string): string { return path.join(this.dir, 'messages', `${fileKey(chatId)}.jsonl`) }

  private load(): Promise<ChatMap> {
    if (this.chats) return Promise.resolve(this.chats)
    this.loading ??= this.readChats().finally(() => { this.loading = null })
    return this.loading
  }

  private async readChats(): Promise<ChatMap> {
    let text: string | null = null
    try {
      text = await readFile(this.chatsFile, 'utf-8')
    } catch (error) {
      if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
    }
    let chats: ChatMap = {}
    if (text !== null) {
      try {
        chats = JSON.parse(text) as ChatMap
      } catch (error) {
        // Not "gone": keep the damaged file aside instead of overwriting it with an empty list.
        await rm(`${this.chatsFile}.damaged`, { force: true })
        await writeJsonFileAtomic(`${this.chatsFile}.damaged`, text)
        this.logger.error('The WhatsApp chat list is damaged and was set aside', { error: String(error) })
      }
    }
    // A list written before the unread counter existed has none.
    for (const chat of Object.values(chats)) {
      chat.unread = chat.unread ?? 0
      chat.pinned = chat.pinned ?? false
      chat.lastText = chat.lastText ?? ''
      chat.lastKind = chat.lastKind ?? 'text'
      chat.lastFromMe = chat.lastFromMe ?? false
    }
    this.chats = chats
    return chats
  }

  private markDirty(): void {
    this.dirty = true
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush().catch((error: unknown) => this.logger.error('Could not save the WhatsApp chat list', { error: String(error) }))
    }, FLUSH_DELAY_MS)
    this.timer.unref?.()
  }

  /** Writes pending chat-list changes now. */
  async flush(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    if (!this.dirty || !this.chats) return
    this.dirty = false
    try {
      await writeJsonFileAtomic(this.chatsFile, this.chats, 0o600)
    } catch (error) {
      this.dirty = true
      throw error
    }
  }

  /** Creates a chat or updates its name. A name never gets replaced by an empty one. */
  async upsertChat(id: string, patch: { name?: string | undefined; isGroup?: boolean | undefined; onlyIfUnnamed?: boolean | undefined }): Promise<void> {
    const chats = await this.load()
    const existing = chats[id]
    if (!existing) {
      if (Object.keys(chats).length >= WHATSAPP_LIMITS.maxChats) return
      chats[id] = { id, name: patch.name?.trim() || '', isGroup: patch.isGroup ?? id.endsWith('@g.us'), lastTs: 0, count: 0, unread: 0, pinned: this.pendingPins.get(id) ?? false, lastText: '', lastKind: 'text', lastFromMe: false }
      this.pendingPins.delete(id)
      this.markDirty()
      return
    }
    const name = patch.name?.trim()
    if (patch.onlyIfUnnamed && existing.name !== '') return
    if (name && name !== existing.name) { existing.name = name; this.markDirty() }
  }

  /** Sets whether a chat is pinned on the phone. A chat that is not stored yet gets it when it appears. */
  async setPinned(id: string, pinned: boolean): Promise<void> {
    const chat = (await this.load())[id]
    if (!chat) {
      if (pinned) this.pendingPins.set(id, true)
      else this.pendingPins.delete(id)
      return
    }
    if (chat.pinned !== pinned) { chat.pinned = pinned; this.markDirty() }
  }

  /** True when at least one stored chat is pinned. */
  async hasPinned(): Promise<boolean> {
    return Object.values(await this.load()).some((chat) => chat.pinned)
  }

  /** Marks a chat read in Slatebase (WhatsApp is not told). Returns false when the chat is unknown. */
  async markRead(chatId: string): Promise<boolean> {
    const chat = (await this.load())[chatId]
    if (!chat) return false
    if (chat.unread !== 0) { chat.unread = 0; this.markDirty() }
    return true
  }

  /** Gives an existing chat a name; a chat that is not stored stays unknown. */
  async renameExisting(id: string, name: string): Promise<void> {
    const chats = await this.load()
    if (chats[id]) await this.upsertChat(id, { name })
  }

  /** Stores messages of one chat; ones already stored are skipped. Returns how many were new. */
  async addMessages(chatId: string, messages: WhatsAppMessage[], options: { countUnread?: boolean } = {}): Promise<number> {
    if (messages.length === 0) return 0
    return this.locks.runExclusive(chatId, async () => {
      const chats = await this.load()
      if (!chats[chatId]) {
        await this.upsertChat(chatId, {})
        if (!chats[chatId]) return 0
      }
      const known = await this.idsOf(chatId)
      const fresh: WhatsAppMessage[] = []
      for (const message of messages) {
        if (known.has(message.id)) continue
        known.add(message.id)
        fresh.push({ ...message, text: message.text.slice(0, WHATSAPP_LIMITS.maxTextChars) })
      }
      if (fresh.length === 0) return 0
      const file = this.messagesFile(chatId)
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      await appendFile(file, fresh.map((m) => JSON.stringify(m)).join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
      const total = (this.lines.get(chatId) ?? 0) + fresh.length
      this.lines.set(chatId, total)
      const chat = chats[chatId]!
      chat.count = Math.min(total, WHATSAPP_LIMITS.maxMessagesPerChat)
      const newest = fresh.reduce((best, m) => (m.ts >= best.ts ? m : best), fresh[0]!)
      // The preview follows the newest message; older ones that arrive later (history) leave it alone.
      if (newest.ts >= chat.lastTs) {
        chat.lastText = newest.text.replace(/\s+/g, ' ').trim().slice(0, WHATSAPP_LIMITS.previewChars)
        chat.lastKind = newest.kind
        chat.lastFromMe = newest.fromMe
      }
      chat.lastTs = Math.max(newest.ts, chat.lastTs)
      if (options.countUnread) chat.unread += fresh.filter((m) => !m.fromMe).length
      this.markDirty()
      if (total > WHATSAPP_LIMITS.maxMessagesPerChat + TRIM_SLACK) await this.trim(chatId)
      return fresh.length
    })
  }

  /** Ids of the stored messages of a chat (read once, then kept up to date). Call inside the chat's lock. */
  private async idsOf(chatId: string): Promise<Set<string>> {
    const cached = this.ids.get(chatId)
    if (cached) return cached
    const all = await this.readAll(chatId)
    const set = new Set(all.map((m) => m.id))
    this.ids.set(chatId, set)
    this.lines.set(chatId, all.length)
    return set
  }

  /** Keeps the newest messages of a chat and rewrites its file. Call inside the chat's lock. */
  private async trim(chatId: string): Promise<void> {
    const all = (await this.readAll(chatId)).sort((a, b) => a.ts - b.ts).slice(-WHATSAPP_LIMITS.maxMessagesPerChat)
    const file = this.messagesFile(chatId)
    // Written next to the file and moved over it, so a crash never leaves a half-written chat.
    const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
    await writeFile(temp, all.map((m) => JSON.stringify(m)).join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
    try {
      await rename(temp, file)
    } catch (error) {
      await rm(temp, { force: true })
      throw error
    }
    this.ids.set(chatId, new Set(all.map((m) => m.id)))
    this.lines.set(chatId, all.length)
  }

  private async readAll(chatId: string): Promise<WhatsAppMessage[]> {
    let text: string
    try {
      text = await readFile(this.messagesFile(chatId), 'utf-8')
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return []
      throw error
    }
    const out: WhatsAppMessage[] = []
    const patches = new Map<string, WhatsAppMedia>()
    let unreadable = 0
    for (const line of text.split('\n')) {
      if (line === '') continue
      const message = parseMessageLine(line)
      if (message) { out.push(message); continue }
      const patch = parsePatchLine(line)
      if (patch) patches.set(patch.p, patch.media)
      else unreadable++
    }
    for (const message of out) {
      const media = patches.get(message.id)
      if (media) { message.media = media; delete message.mediaRef }
    }
    if (unreadable > 0) this.logger.warn('Unreadable lines in a WhatsApp chat file were skipped', { unreadable })
    return out
  }

  /** The chats: pinned ones first, then newest activity first. */
  async listChats(): Promise<WhatsAppChat[]> {
    const chats = await this.load()
    return Object.values(chats).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastTs - a.lastTs)
  }

  async getChat(chatId: string): Promise<WhatsAppChat | null> {
    return (await this.load())[chatId] ?? null
  }

  /** Sums for the status. */
  async counts(): Promise<{ chats: number; messages: number }> {
    const chats = Object.values(await this.load())
    return { chats: chats.length, messages: chats.reduce((sum, c) => sum + c.count, 0) }
  }

  /**
   * A page of a chat's messages, oldest first. `before` is the epoch-seconds timestamp to page back
   * from (exclusive); without it the newest page comes.
   */
  async getMessages(chatId: string, limit: number, before?: number): Promise<WhatsAppMessagePage> {
    const all = (await this.readAll(chatId)).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
    const older = before === undefined ? all : all.filter((m) => m.ts < before)
    const page = older.slice(-limit).map(toView)
    return { messages: page, hasMore: older.length > page.length }
  }

  /** Attaches a fetched medium to a stored message. Returns false when the message is not stored. */
  async attachMedia(chatId: string, messageId: string, media: WhatsAppMedia): Promise<boolean> {
    return this.locks.runExclusive(chatId, async () => {
      if (!(await this.idsOf(chatId)).has(messageId)) return false
      const patch: MessagePatch = { p: messageId, media }
      await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
      return true
    })
  }

  /** One stored message of a chat, or `null`. */
  async findMessage(chatId: string, messageId: string): Promise<WhatsAppMessage | null> {
    return (await this.readAll(chatId)).find((m) => m.id === messageId) ?? null
  }

  /** Every stored message of a chat, oldest first (for the import). */
  async getAllMessages(chatId: string): Promise<WhatsAppMessage[]> {
    return (await this.readAll(chatId)).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
  }

  /** Removes everything stored for the user (after a logout or when the user is deleted). */
  async destroy(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.dirty = false
    this.chats = null
    this.loading = null
    this.ids.clear()
    this.lines.clear()
    await rm(this.dir, { recursive: true, force: true })
  }
}
