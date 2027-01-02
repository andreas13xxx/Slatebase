/**
 * ChatStore — the chats and messages one user's WhatsApp account has delivered.
 *
 * Layout under `data/whatsapp/chats/<userId>/`: `chats.json` (the chat list) and `messages/<hash>.jsonl`
 * (one JSON line per message of a chat). Messages are stored as received and are the source for the
 * view and for the import into the vault; media bodies are not stored. All in memory is lazy and
 * bounded by the limits in {@link WHATSAPP_LIMITS}.
 */

import { createHash, randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { appendFile, copyFile, mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import { writeJsonFileAtomic } from '../shared/json-file-store.js'
import { applyStatus, mergeStatus, parseStatusPatch, setStatusFields } from './message-status.js'
import type { StatusChange, StatusFields } from './message-status.js'
import { aliasReactionSenders, applyReaction, mergeReactions } from './reactions.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { WhatsAppChat, WhatsAppContentChange, WhatsAppMedia, WhatsAppMessage, WhatsAppMessagePage, WhatsAppMessageView } from './types.js'

/** How long chat-list changes are collected before `chats.json` is written. */
const FLUSH_DELAY_MS = 2_000
/** A chat file with this many more lines than the limit is rewritten, trimmed. */
const TRIM_SLACK = 1_000

type ChatMap = Record<string, WhatsAppChat>

const fileKey = (chatId: string): string => createHash('sha256').update(chatId).digest('hex').slice(0, 32)

/** A later change to a stored message: its medium was fetched afterwards. Lines are only ever appended. */
interface MessagePatch { p: string; media: WhatsAppMedia }
/** The same for a preview picture that was stored afterwards. */
interface ThumbPatch { p: string; thumb: true }

function parsePatchLine(line: string): MessagePatch | null {
  try {
    const value = JSON.parse(line) as Partial<MessagePatch>
    if (typeof value.p !== 'string' || !value.media || typeof value.media.file !== 'string') return null
    return value as MessagePatch
  } catch {
    return null
  }
}

function parseThumbPatchLine(line: string): ThumbPatch | null {
  try {
    const value = JSON.parse(line) as Partial<ThumbPatch>
    return typeof value.p === 'string' && value.thumb === true ? (value as ThumbPatch) : null
  } catch {
    return null
  }
}

function parseStatusLine(line: string): { p: string; st: StatusChange } | null {
  try {
    return parseStatusPatch(JSON.parse(line))
  } catch {
    return null
  }
}

/** How long a reaction waits for its message, and how many wait per chat. */
const PENDING_REACTION_MS = 60_000
const MAX_PENDING_REACTIONS = 200
/** How long an edit or revoke waits for its message (a medium may still be downloading), and how many wait per chat. */
const PENDING_CONTENT_MS = 5 * 60_000
const MAX_PENDING_CONTENT = 200

/** A reaction that came after the message was stored (`r.emoji` empty: taken back). */
interface ReactionPatch { p: string; r: { sender: string; emoji: string; ts: number } }

/** A later edit (`text`, the newest version) or revoke (`del`) of a stored message. The original line is never changed. */
interface ContentPatch { p: string; c: { text?: string; del?: true; gone?: true } }

function parseContentLine(line: string): ContentPatch | null {
  try {
    const value = JSON.parse(line) as Partial<ContentPatch>
    const c = value.c
    if (typeof value.p !== 'string' || !c || typeof c !== 'object') return null
    if (c.del !== true && c.gone !== true && typeof c.text !== 'string') return null
    return value as ContentPatch
  } catch {
    return null
  }
}

function parseReactionPatchLine(line: string): ReactionPatch | null {
  try {
    const value = JSON.parse(line) as Partial<ReactionPatch>
    const r = value.r
    if (typeof value.p !== 'string' || !r || typeof r.sender !== 'string' || typeof r.emoji !== 'string' || typeof r.ts !== 'number') return null
    return value as ReactionPatch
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
  const { mediaRef, origin: _origin, ...rest } = message
  // Deleted for everyone: the text stays on disk, but no client gets it.
  if (message.deleted) return { ...rest, text: '', fileName: undefined, media: undefined, thumb: undefined }
  return mediaRef && !message.media ? { ...rest, mediaLoadable: true } : rest
}

/** Folders next to the chat files that are keyed by chat id too; they move along when two chats are merged. */
export interface ChatStoreSiblings { mediaDir?: string; avatarsDir?: string; importedDir?: string }

/** A LID (`…@lid`) and a phone-number id (`…@s.whatsapp.net`) of the same person. */
export interface LidPair { lid: string; pn: string }

export const isLidJid = (jid: string): boolean => jid.endsWith('@lid')
const isPnJid = (jid: string): boolean => jid.endsWith('@s.whatsapp.net')

export class ChatStore {
  private chats: ChatMap | null = null
  /** LID → phone-number id. A chat of a LID that is listed here is never kept: it is merged into the number's chat. */
  private aliases: Record<string, string> = {}
  private backupDir: string | null = null
  /** The first load, shared by everyone who asks while it runs: two loads would each build their own map. */
  private loading: Promise<ChatMap> | null = null
  private chatLimitWarned = false
  private dirty = false
  private timer: ReturnType<typeof setTimeout> | null = null
  /** Ids already stored per chat, built on first use. */
  private readonly ids = new Map<string, Set<string>>()
  private readonly lines = new Map<string, number>()
  private readonly locks = new KeyedMutex()
  /** Per chat: the delivery state of its own messages (read once from the file, then kept up to date). */
  private readonly statuses = new Map<string, Map<string, StatusFields>>()
  /** Pin changes that arrived before their chat was stored (the phone's settings sync comes first); applied when the chat appears. */
  private readonly pendingPins = new Map<string, boolean>()
  /** Reactions whose message is not stored yet (the events can come in either order), per chat; applied when the message is stored. */
  /** Edits and revokes whose message is not stored yet, per chat. */
  private readonly pendingContent = new Map<string, Array<{ messageId: string; change: WhatsAppContentChange; at: number }>>()
  /** Ids of deleted messages per chat, read once (see `isDeleted`). */
  private readonly deletedIds = new Map<string, Set<string>>()
  private readonly pendingReactions = new Map<string, Array<{ messageId: string; change: { sender: string; emoji: string; ts: number }; at: number }>>()

  constructor(private readonly dir: string, private readonly logger: ILogger, private readonly siblings: ChatStoreSiblings = {}) {}

  private get chatsFile(): string { return path.join(this.dir, 'chats.json') }
  private get aliasFile(): string { return path.join(this.dir, 'aliases.json') }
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
    await this.readAliases()
    // Chats stored before the alias was known (one person, two ids) are merged now. The map is published
    // only when this is done, so nobody works on a half-merged list. A merge that fails is logged and
    // tried again at the next start; the chats stay as they were.
    for (const [lid, pn] of Object.entries(this.aliases)) {
      try {
        if (chats[lid]) await this.mergeChat(chats, lid, pn)
        // Also after a crash in the middle of an earlier merge: leftovers move over, nothing is lost.
        else await this.finishMerge(lid, pn)
      } catch (error) {
        this.logger.error('Merging two WhatsApp chats of one person failed; it is tried again at the next start', { error: String(error) })
      }
    }
    this.chats = chats
    return chats
  }

  private async readAliases(): Promise<void> {
    try {
      const value = JSON.parse(await readFile(this.aliasFile, 'utf-8')) as Record<string, unknown>
      for (const [lid, pn] of Object.entries(value)) {
        if (typeof pn === 'string' && isLidJid(lid) && isPnJid(pn)) this.aliases[lid] = pn
      }
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return
      // A damaged alias list only means the pairs are learned again from WhatsApp.
      this.logger.warn('The WhatsApp alias list could not be read', { error: String(error) })
    }
  }

  /** The id a chat is stored under: the phone-number id when the LID is known to belong to one. */
  async resolve(jid: string): Promise<string> {
    await this.load()
    return this.aliases[jid] ?? jid
  }

  /** The same as {@link resolve}, as a plain function over the aliases known right now. */
  async resolver(): Promise<(jid: string) => string> {
    await this.load()
    return (jid) => this.aliases[jid] ?? jid
  }

  /** The LIDs that have a chat but no known phone number yet. */
  async unmappedLids(): Promise<string[]> {
    return Object.keys(await this.load()).filter((id) => isLidJid(id) && !this.aliases[id])
  }

  /**
   * Learns which phone number a LID belongs to. A chat already stored under the LID is merged into the
   * number's chat (see {@link mergeChat}); later messages of either id land in one chat. Returns true
   * when a stored chat was merged (its id is gone, clients must read the list again).
   */
  async learnAliases(pairs: LidPair[]): Promise<boolean> {
    const chats = await this.load()
    const fresh = pairs.filter(({ lid, pn }) => isLidJid(lid) && isPnJid(pn) && this.aliases[lid] !== pn)
    if (fresh.length === 0) return false
    // The pair is stored first: if the merge is cut short, the next start finishes it.
    for (const { lid, pn } of fresh) this.aliases[lid] = pn
    await writeJsonFileAtomic(this.aliasFile, this.aliases, 0o600)
    let merged = false
    for (const { lid, pn } of fresh) {
      const pin = this.pendingPins.get(lid)
      if (pin !== undefined) {
        // A pin that came before any chat belongs to the person, not to the id it came under.
        this.pendingPins.delete(lid)
        if (chats[pn]) { if (pin && !chats[pn].pinned) { chats[pn].pinned = true; this.markDirty() } } else this.pendingPins.set(pn, pin)
      }
      if (chats[lid]) { await this.mergeChat(chats, lid, pn); merged = true } else await this.finishMerge(lid, pn)
    }
    return merged
  }

  /** Copies the files about to change into `<dir>.backup-<time>` once per run, so a merge never loses data. */
  private async backup(from: string, to: string): Promise<void> {
    if (!this.backupDir) {
      this.backupDir = `${this.dir}.backup-${new Date().toISOString().replace(/[:.]/g, '-')}`
      await mkdir(path.join(this.backupDir, 'messages'), { recursive: true, mode: 0o700 })
      await this.copyIfThere(this.chatsFile, path.join(this.backupDir, 'chats.json'))
    }
    const keep = async (src: string | undefined, name: string): Promise<void> => {
      if (src) await this.copyIfThere(src, path.join(this.backupDir!, name))
    }
    for (const id of [from, to]) {
      await keep(this.messagesFile(id), path.join('messages', path.basename(this.messagesFile(id))))
      const { avatarsDir } = this.siblings
      await keep(avatarsDir && path.join(avatarsDir, `${fileKey(id)}.jpg`), `${fileKey(id)}.jpg`)
      for (const memory of await this.importMemoryDirs()) {
        for (const ext of ['ids', 'folder']) await keep(path.join(memory, `${fileKey(id)}.${ext}`), path.join('imported', path.basename(memory), `${fileKey(id)}.${ext}`))
      }
    }
  }

  /** The import memories of the user: one folder per target vault under `importedDir`. */
  private async importMemoryDirs(): Promise<string[]> {
    const { importedDir } = this.siblings
    if (!importedDir) return []
    try {
      return (await readdir(importedDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => path.join(importedDir, e.name))
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return []
      throw error
    }
  }

  private async copyIfThere(src: string, dest: string): Promise<void> {
    try {
      await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
      // Never over an existing copy: a second merge must not replace the state saved before the first one.
      await copyFile(src, dest, constants.COPYFILE_EXCL)
    } catch (error) {
      if (!(isNodeError(error) && (error.code === 'ENOENT' || error.code === 'EEXIST'))) throw error
    }
  }

  /**
   * Merges the chat of a LID into the chat of the same person's number: messages of both files without
   * duplicates (by message id), the chat entry, stored media, the picture and what the import remembers.
   * The old files are copied to a backup first; media is moved, not copied.
   */
  private async mergeChat(chats: ChatMap, from: string, to: string): Promise<boolean> {
    return this.locks.runExclusive(from, () => this.locks.runExclusive(to, async () => {
      const source = chats[from]
      if (!source) return false
      await this.backup(from, to)
      const own = await this.readAll(to)
      const other = await this.readAll(from)
      const byId = new Map<string, WhatsAppMessage>()
      for (const message of [...own, ...other]) {
        const kept = byId.get(message.id)
        // The record with a stored medium wins; otherwise the number's own record stays.
        const next = !kept || (!kept.media && message.media) ? { ...message, sender: this.aliases[message.sender] ?? message.sender } : kept
        // The preview file moves along with the merge; the flag that points to it must not get lost with the losing record.
        if (kept?.thumb || message.thumb) next.thumb = true
        // A deletion for everyone must survive a merge, whichever record wins.
        if (kept?.deleted || message.deleted) next.deleted = true
        const editedOne = message.edited ? message : kept?.edited ? kept : null
        if (editedOne) { next.edited = true; next.text = editedOne.text }
        const reactions = mergeReactions(aliasReactionSenders(kept?.reactions, this.aliases), aliasReactionSenders(message.reactions, this.aliases))
        if (reactions) next.reactions = reactions
        if (kept?.status || message.status) setStatusFields(next, mergeStatus(kept ?? {}, message))
        byId.set(message.id, next)
      }
      const merged = [...byId.values()].sort((a, b) => a.ts - b.ts).slice(-WHATSAPP_LIMITS.maxMessagesPerChat)
      const file = this.messagesFile(to)
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`
      await writeFile(temp, merged.map((m) => JSON.stringify(m)).join('\n') + (merged.length ? '\n' : ''), { encoding: 'utf-8', mode: 0o600 })
      await rename(temp, file)
      this.ids.set(to, new Set(merged.map((m) => m.id)))
      this.statuses.delete(to)
      this.statuses.delete(from)
      this.lines.set(to, merged.length)
      this.ids.delete(from)
      this.deletedIds.delete(from)
      this.deletedIds.delete(to)
      this.lines.delete(from)

      const target = chats[to]
      const newer = !target || source.lastTs > target.lastTs ? source : target
      // Both chats counted an incoming message they both had; it is one unread message.
      const ownIds = new Set(own.map((m) => m.id))
      const twice = other.filter((m) => !m.fromMe && ownIds.has(m.id)).length
      const incoming = merged.filter((m) => !m.fromMe).length
      chats[to] = {
        ...(target ?? source),
        id: to,
        name: target?.name || source.name,
        nameKind: target?.name ? target.nameKind : source.nameKind,
        isGroup: false,
        count: merged.length,
        unread: Math.min(incoming, Math.max(0, source.unread + (target?.unread ?? 0) - twice)),
        pinned: source.pinned || (target?.pinned ?? false),
        lastTs: Math.max(source.lastTs, target?.lastTs ?? 0),
        lastText: newer.lastText,
        lastKind: newer.lastKind,
        lastFromMe: newer.lastFromMe,
      }
      delete chats[from]
      // The list is saved before the old file goes: a crash in between leaves a stray file, never a chat without messages.
      await writeJsonFileAtomic(this.chatsFile, chats, 0o600)
      await this.finishMerge(from, to)
      this.logger.info('Two WhatsApp chats of one person were merged', { messages: merged.length, backup: this.backupDir })
      return true
    }))
  }

  /**
   * The second half of a merge, safe to repeat: the LID's message file goes (its messages are in the number's
   * file already) and what other stores keep per chat moves over. Also run at start for every known pair,
   * so a merge that was cut short by a crash is completed.
   */
  private async finishMerge(from: string, to: string): Promise<void> {
    await rm(this.messagesFile(from), { force: true })
    await this.moveSiblings(from, to)
  }

  /** Moves what other stores keep per chat from the LID's key to the number's key. Nothing is deleted that has no copy. */
  private async moveSiblings(from: string, to: string): Promise<void> {
    const { mediaDir, avatarsDir } = this.siblings
    if (mediaDir) {
      const src = path.join(mediaDir, fileKey(from))
      const dest = path.join(mediaDir, fileKey(to))
      let names: string[] = []
      try { names = await readdir(src) } catch (error) { if (!(isNodeError(error) && error.code === 'ENOENT')) throw error }
      if (names.length > 0) await mkdir(dest, { recursive: true, mode: 0o700 })
      for (const name of names) {
        try {
          // A file with that name in the number's folder is the same message's medium: it stays, the copy goes
          // only when it is the same size; otherwise both stay and the problem is logged.
          const existing = await stat(path.join(dest, name)).catch(() => null)
          if (!existing) await rename(path.join(src, name), path.join(dest, name))
          else if (existing.size === (await stat(path.join(src, name))).size) await rm(path.join(src, name))
          else this.logger.warn('Two different WhatsApp media with one name were found; the old one was left in place')
        } catch (error) {
          this.logger.warn('A WhatsApp medium could not be moved to the merged chat', { error: String(error) })
        }
      }
      // Fails (and stays) when a file could not be moved: only an empty folder is removed.
      await rmdir(src).catch(() => undefined)
    }
    if (avatarsDir) {
      const picture = path.join(avatarsDir, `${fileKey(from)}.jpg`)
      const target = path.join(avatarsDir, `${fileKey(to)}.jpg`)
      if (!(await stat(target).catch(() => null))) await rename(picture, target).catch(() => undefined)
      await rm(picture, { force: true })
      await rm(path.join(avatarsDir, `${fileKey(from)}.none`), { force: true })
    }
    for (const memory of await this.importMemoryDirs()) {
      const ids = (key: string): string => path.join(memory, `${key}.ids`)
      const readIds = async (key: string): Promise<string[]> => {
        try { return (await readFile(ids(key), 'utf-8')).split('\n').filter((l) => l !== '') } catch { return [] }
      }
      // What was imported under either id counts as imported: the merged chat must not write it again.
      const union = [...new Set([...(await readIds(fileKey(to))), ...(await readIds(fileKey(from)))])]
      if (union.length > 0) await writeFile(ids(fileKey(to)), union.join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
      await rm(ids(fileKey(from)), { force: true })
      const folder = (key: string): string => path.join(memory, `${key}.folder`)
      if (!(await stat(folder(fileKey(to))).catch(() => null))) await rename(folder(fileKey(from)), folder(fileKey(to))).catch(() => undefined)
      await rm(folder(fileKey(from)), { force: true })
    }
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
  async upsertChat(rawId: string, patch: { name?: string | undefined; isGroup?: boolean | undefined; onlyIfUnnamed?: boolean | undefined; nameKind?: 'book' | 'push' | undefined }): Promise<void> {
    const chats = await this.load()
    const id = this.aliases[rawId] ?? rawId
    const existing = chats[id]
    if (!existing) {
      if (Object.keys(chats).length >= WHATSAPP_LIMITS.maxChats) {
        if (!this.chatLimitWarned) {
          this.chatLimitWarned = true
          this.logger.warn('The WhatsApp chat limit is reached; messages of new chats are not stored', { limit: WHATSAPP_LIMITS.maxChats })
        }
        return
      }
      const fresh: WhatsAppChat = { id, name: patch.name?.trim() || '', isGroup: patch.isGroup ?? id.endsWith('@g.us'), lastTs: 0, count: 0, unread: 0, pinned: this.pendingPins.get(id) ?? false, lastText: '', lastKind: 'text', lastFromMe: false }
      if (fresh.name !== '' && patch.nameKind) fresh.nameKind = patch.nameKind
      chats[id] = fresh
      this.pendingPins.delete(id)
      this.markDirty()
      return
    }
    const name = patch.name?.trim()
    if (patch.onlyIfUnnamed && existing.name !== '') return
    if (name && name !== existing.name) { existing.name = name; existing.nameKind = patch.nameKind; this.markDirty() }
    else if (name && patch.nameKind && existing.nameKind !== patch.nameKind) { existing.nameKind = patch.nameKind; this.markDirty() }
  }

  /** Sets whether a chat is pinned on the phone. A chat that is not stored yet gets it when it appears. */
  async setPinned(rawId: string, pinned: boolean): Promise<void> {
    const id = await this.resolve(rawId)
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

  /** Gives an existing chat a name; a chat that is not stored stays unknown. Returns true when the name changed. */
  async renameExisting(rawId: string, name: string, options: { onlyIfUnnamed?: boolean } = {}): Promise<boolean> {
    const chats = await this.load()
    const id = this.aliases[rawId] ?? rawId
    const chat = chats[id]
    if (!chat) return false
    const before = chat.name
    await this.upsertChat(id, { name, onlyIfUnnamed: options.onlyIfUnnamed })
    return chat.name !== before
  }

  /** Stores messages of one chat; ones already stored are skipped. Returns how many were new. */
  async addMessages(rawChatId: string, messages: WhatsAppMessage[], options: { countUnread?: boolean } = {}): Promise<number> {
    if (messages.length === 0) return 0
    for (;;) {
      // A message that still arrives under a LID goes to the number's chat once the pair is known.
      const chatId = await this.resolve(rawChatId)
      const added = await this.addResolved(rawChatId, chatId, messages, options)
      // null: the pair became known while this waited for the chat's lock; ask again with the new id.
      if (added !== null) return added
    }
  }

  private async addResolved(rawChatId: string, chatId: string, messages: WhatsAppMessage[], options: { countUnread?: boolean }): Promise<number | null> {
    return this.locks.runExclusive(chatId, async () => {
      if ((this.aliases[rawChatId] ?? rawChatId) !== chatId) return null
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
      try {
        await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
        await appendFile(file, fresh.map((m) => JSON.stringify(m)).join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
      } catch (error) {
        // Not written: the ids must not count as stored, or WhatsApp's next delivery of these messages would be skipped for good.
        for (const message of fresh) known.delete(message.id)
        throw error
      }
      await this.applyPendingReactions(chatId, fresh)
      await this.applyPendingContentChanges(chatId, fresh)
      const cache = this.statuses.get(chatId)
      if (cache) for (const m of fresh) if (m.fromMe) cache.set(m.id, { status: m.status, ...(m.statusError ? { statusError: m.statusError } : {}) })
      const total = (this.lines.get(chatId) ?? 0) + fresh.length
      this.lines.set(chatId, total)
      const chat = chats[chatId]!
      chat.count = Math.min(total, WHATSAPP_LIMITS.maxMessagesPerChat)
      const newest = fresh.reduce((best, m) => (m.ts >= best.ts ? m : best), fresh[0]!)
      // The preview follows the newest message; older ones that arrive later (history) leave it alone.
      if (newest.ts >= chat.lastTs) {
        chat.lastText = newest.deleted ? '' : newest.text.replace(/\s+/g, ' ').trim().slice(0, WHATSAPP_LIMITS.previewChars)
        chat.lastDeleted = newest.deleted === true ? true : undefined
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
    this.statuses.delete(chatId)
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
    const thumbs = new Set<string>()
    const reactions: ReactionPatch[] = []
    const contents: ContentPatch[] = []
    const stats: Array<{ p: string; st: StatusChange }> = []
    let unreadable = 0
    for (const line of text.split('\n')) {
      if (line === '') continue
      const message = parseMessageLine(line)
      if (message) { out.push(message); continue }
      const patch = parsePatchLine(line)
      if (patch) { patches.set(patch.p, patch.media); continue }
      const thumbPatch = parseThumbPatchLine(line)
      if (thumbPatch) { thumbs.add(thumbPatch.p); continue }
      const reactionPatch = parseReactionPatchLine(line)
      if (reactionPatch) { reactions.push(reactionPatch); continue }
      const contentPatch = parseContentLine(line)
      if (contentPatch) { contents.push(contentPatch); continue }
      const statusPatch = parseStatusLine(line)
      if (statusPatch) stats.push(statusPatch)
      else unreadable++
    }
    for (const message of out) {
      if (message.reactions) message.reactions = aliasReactionSenders(message.reactions, this.aliases) ?? message.reactions
      const media = patches.get(message.id)
      if (media) { message.media = media; delete message.mediaRef }
      if (thumbs.has(message.id)) message.thumb = true
    }
    if (reactions.length > 0) {
      const byId = new Map(out.map((m) => [m.id, m]))
      for (const { p, r } of reactions) {
        const message = byId.get(p)
        if (!message) continue
        const list = applyReaction(message.reactions, { ...r, sender: this.aliases[r.sender] ?? r.sender }, true)
        if (list.length > 0) message.reactions = list
        else delete message.reactions
      }
    }
    if (contents.length > 0) {
      const byId = new Map(out.map((m) => [m.id, m]))
      for (const { p, c } of contents) {
        const message = byId.get(p)
        if (!message) continue
        if (c.gone) message.gone = true
        else if (c.del) message.deleted = true
        else if (typeof c.text === 'string') { message.text = c.text; message.edited = true }
      }
    }
    if (stats.length > 0) {
      const byId = new Map(out.map((m) => [m.id, m]))
      for (const { p, st } of stats) {
        const message = byId.get(p)
        const next = message ? applyStatus(message, st) : null
        if (message && next) setStatusFields(message, next)
      }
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
    const all = (await this.readAll(chatId)).filter((m) => !m.gone).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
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

  /** Marks a stored message as having a preview picture. Returns false when the message is not stored. */
  async attachThumb(rawChatId: string, messageId: string): Promise<boolean> {
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => {
      if (!(await this.idsOf(chatId)).has(messageId)) return false
      const patch: ThumbPatch = { p: messageId, thumb: true }
      await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
      return true
    })
  }

  /**
   * Records one sender's reaction to a stored message (an empty `emoji` takes it back). Returns false when the
   * message is not stored (it is held for a minute in case the message follows) or nothing changed.
   */
  async setReaction(rawChatId: string, messageId: string, change: { sender: string; emoji: string; ts: number }): Promise<boolean> {
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => {
      if (!(await this.idsOf(chatId)).has(messageId)) {
        this.holdReaction(chatId, messageId, change)
        return false
      }
      const message = await this.findMessage(chatId, messageId)
      // The same reaction twice (two events carry it), or an older one: nothing to write.
      if (JSON.stringify(applyReaction(message?.reactions, change, true)) === JSON.stringify(message?.reactions ?? [])) return false
      const patch: ReactionPatch = { p: messageId, r: change }
      await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
      return true
    })
  }

  /**
   * Takes over an edit (new text, `edited` set) or a delete-for-everyone (`deleted` set) of a stored message.
   * Nothing is removed from disk: a patch line is appended. Returns true when something changed.
   * Who may change what: an edit needs the sender of the original; a revoke too in a one-to-one chat, while
   * in a group any member's revoke counts (an admin can delete for everyone; only a flag is set).
   * A change for a message that is not stored yet (its medium is still downloading) is held and applied when
   * the message is stored. A deleted message ignores later edits.
   */
  async setContentChange(rawChatId: string, messageId: string, change: WhatsAppContentChange): Promise<boolean> {
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => {
      const message = await this.findMessage(chatId, messageId)
      if (!message) {
        this.holdContentChange(chatId, messageId, change)
        return false
      }
      return this.writeContentChange(chatId, message, change)
    })
  }

  /** Whether a message was deleted for everyone (a set per chat, read once, so media routes need no file read each). */
  async isDeleted(rawChatId: string, messageId: string): Promise<boolean> {
    const chatId = await this.resolve(rawChatId)
    let set = this.deletedIds.get(chatId)
    if (!set) {
      set = new Set((await this.readAll(chatId)).filter((m) => m.deleted).map((m) => m.id))
      this.deletedIds.set(chatId, set)
    }
    return set.has(messageId)
  }

  private mayChange(chatId: string, message: WhatsAppMessage, change: WhatsAppContentChange): boolean {
    if (change.kind === 'revoke' && chatId.endsWith('@g.us')) return true
    return (this.aliases[message.sender] ?? message.sender) === (this.aliases[change.sender] ?? change.sender)
  }

  /** Checks and writes one change; `message` is updated in place. Call inside the chat's lock. */
  private async writeContentChange(chatId: string, message: WhatsAppMessage, change: WhatsAppContentChange, options: { preview?: boolean } = {}): Promise<boolean> {
    if (message.deleted || !this.mayChange(chatId, message, change)) return false
    if (change.kind === 'edit' && message.text === change.text) return false
    const patch: ContentPatch = { p: message.id, c: change.kind === 'revoke' ? { del: true } : { text: change.text } }
    await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
    if (change.kind === 'revoke') {
      message.deleted = true
      this.deletedIds.get(chatId)?.add(message.id)
    } else {
      message.text = change.text
      message.edited = true
    }
    const chat = (await this.load())[chatId]
    // The list preview must not keep showing a deleted text, or the old text of an edited one.
    if (options.preview !== false && chat && message.ts === chat.lastTs) {
      chat.lastText = change.kind === 'revoke' ? '' : change.text.replace(/\s+/g, ' ').trim().slice(0, WHATSAPP_LIMITS.previewChars)
      if (change.kind === 'revoke') chat.lastDeleted = true
      this.markDirty()
    }
    return true
  }

  /** Keeps an edit or revoke for a message that is not stored yet: a few minutes, a capped number per chat. */
  private holdContentChange(chatId: string, messageId: string, change: WhatsAppContentChange): void {
    const now = Date.now()
    const list = (this.pendingContent.get(chatId) ?? []).filter((p) => now - p.at < PENDING_CONTENT_MS)
    list.push({ messageId, change, at: now })
    this.pendingContent.set(chatId, list.slice(-MAX_PENDING_CONTENT))
  }

  /** Applies the changes that waited for these messages (in arrival order). Call inside the chat's lock, after they are written. */
  private async applyPendingContentChanges(chatId: string, stored: WhatsAppMessage[]): Promise<void> {
    const list = this.pendingContent.get(chatId)
    if (!list) return
    const now = Date.now()
    const byId = new Map(stored.map((m) => [m.id, m]))
    const rest = list.filter((p) => !byId.has(p.messageId) && now - p.at < PENDING_CONTENT_MS)
    if (rest.length > 0) this.pendingContent.set(chatId, rest)
    else this.pendingContent.delete(chatId)
    for (const p of list) {
      const message = byId.get(p.messageId)
      if (message && now - p.at < PENDING_CONTENT_MS) await this.writeContentChange(chatId, message, p.change, { preview: false })
    }
  }

  /** The state of the own messages of a chat, read from the file once. Call inside the chat's lock. */
  private async statusesOf(chatId: string): Promise<Map<string, StatusFields>> {
    const cached = this.statuses.get(chatId)
    if (cached) return cached
    const map = new Map<string, StatusFields>()
    for (const m of await this.readAll(chatId)) {
      if (!m.fromMe) continue
      map.set(m.id, { status: m.status, ...(m.statusError ? { statusError: m.statusError } : {}) })
    }
    this.statuses.set(chatId, map)
    return map
  }

  /**
   * Moves the delivery state of own stored messages (several at once: one lock, one write). A state only
   * goes up, see `applyStatus`; a message that is not stored, or whose state is the same, writes nothing.
   * Returns true when something changed. The file is read at most once per chat, not once per event.
   */
  async setStatuses(rawChatId: string, changes: ReadonlyArray<{ id: string; change: StatusChange }>): Promise<boolean> {
    return (await this.applyStatuses(rawChatId, changes)).changed
  }

  /**
   * Like {@link setStatuses}, and also names the ids that are not stored (yet): the caller may try them again
   * once the message is written. The cache only follows after the file was written, so a failed write
   * leaves cache and file the same.
   */
  async applyStatuses(rawChatId: string, changes: ReadonlyArray<{ id: string; change: StatusChange }>): Promise<{ changed: boolean; unknown: string[] }> {
    if (changes.length === 0) return { changed: false, unknown: [] }
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => {
      if (!(await this.idsOf(chatId)).size) return { changed: false, unknown: changes.map((c) => c.id) }
      const map = await this.statusesOf(chatId)
      const working = new Map<string, StatusFields>()
      const unknown: string[] = []
      const lines: string[] = []
      for (const { id, change } of changes) {
        const current = working.get(id) ?? map.get(id)
        if (!current) { unknown.push(id); continue }
        const next = applyStatus(current, change)
        if (!next) continue
        working.set(id, next)
        lines.push(JSON.stringify({ p: id, st: { s: next.status, ...(next.statusError ? { e: next.statusError } : {}) } }))
      }
      if (lines.length === 0) return { changed: false, unknown }
      await appendFile(this.messagesFile(chatId), lines.join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
      for (const [id, next] of working) map.set(id, next)
      return { changed: true, unknown }
    })
  }

  /** Keeps a reaction for a message that is not stored yet: a short time, a few per chat. */
  private holdReaction(chatId: string, messageId: string, change: { sender: string; emoji: string; ts: number }): void {
    const now = Date.now()
    const list = (this.pendingReactions.get(chatId) ?? []).filter((p) => now - p.at < PENDING_REACTION_MS)
    list.push({ messageId, change, at: now })
    this.pendingReactions.set(chatId, list.slice(-MAX_PENDING_REACTIONS))
  }

  /** Writes the reactions that waited for these messages. Call inside the chat's lock, after the messages are written. */
  private async applyPendingReactions(chatId: string, stored: readonly WhatsAppMessage[]): Promise<void> {
    const list = this.pendingReactions.get(chatId)
    if (!list) return
    const now = Date.now()
    const ids = new Set(stored.map((m) => m.id))
    const rest = list.filter((p) => !ids.has(p.messageId) && now - p.at < PENDING_REACTION_MS)
    if (rest.length > 0) this.pendingReactions.set(chatId, rest)
    else this.pendingReactions.delete(chatId)
    for (const p of list) {
      if (!ids.has(p.messageId) || now - p.at >= PENDING_REACTION_MS) continue
      const patch: ReactionPatch = { p: p.messageId, r: p.change }
      await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
    }
  }

  /** Whether a message id is already stored in the chat. */
  async hasMessage(rawChatId: string, messageId: string): Promise<boolean> {
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => (await this.idsOf(chatId)).has(messageId))
  }

  /** One stored message of a chat, or `null`. */
  async findMessage(chatId: string, messageId: string): Promise<WhatsAppMessage | null> {
    return (await this.readAll(chatId)).find((m) => m.id === messageId && !m.gone) ?? null
  }

  /**
   * Removes a message from Slatebase only (WhatsApp and the phone keep it). A tombstone stays in the file, so the
   * same message arriving again (history, an HD copy) is not stored a second time. Returns the removed message.
   */
  async removeMessage(rawChatId: string, messageId: string): Promise<WhatsAppMessage | null> {
    const chatId = await this.resolve(rawChatId)
    return this.locks.runExclusive(chatId, async () => {
      const message = await this.findMessage(chatId, messageId)
      if (!message) return null
      const patch: ContentPatch = { p: messageId, c: { gone: true } }
      await appendFile(this.messagesFile(chatId), `${JSON.stringify(patch)}\n`, { encoding: 'utf-8', mode: 0o600 })
      return message
    })
  }

  /** Every stored message of a chat, oldest first (for the import). */
  async getAllMessages(chatId: string): Promise<WhatsAppMessage[]> {
    return (await this.readAll(chatId)).filter((m) => !m.gone).sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
  }

  /** Removes everything stored for the user (after a logout or when the user is deleted). */
  async destroy(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.dirty = false
    this.chats = null
    this.loading = null
    this.ids.clear()
    this.deletedIds.clear()
    this.statuses.clear()
    this.lines.clear()
    this.aliases = {}
    await rm(this.dir, { recursive: true, force: true })
    // Merge backups hold the user's chats too: they go with them.
    const parent = path.dirname(this.dir)
    const prefix = `${path.basename(this.dir)}.backup-`
    for (const name of await readdir(parent).catch(() => [] as string[])) {
      if (name.startsWith(prefix)) await rm(path.join(parent, name), { recursive: true, force: true })
    }
  }
}
