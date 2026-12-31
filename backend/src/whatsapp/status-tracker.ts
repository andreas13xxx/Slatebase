/**
 * Collects delivery changes of the user's own messages (Baileys' `messages.update` and
 * `message-receipt.update`), and writes them in one go a moment later. A burst of receipts (a group where
 * everyone reads at once) is one write per chat and one live update, not one per event.
 */

import { jidNormalizedUser } from '@whiskeysockets/baileys'
import type { WASocket, WAMessageKey } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import type { ChatStore } from './chat-store.js'
import { applyStatus, errorReason, stateOfReceipt, statusOfBaileys } from './message-status.js'
import type { StatusChange } from './message-status.js'
import { isConversationJid } from './normalize.js'

/** How long changes are collected before they are written. */
export const STATUS_FLUSH_MS = 500
/** Most group messages whose readers are counted at once (the oldest are forgotten). */
const MAX_COUNTED_MESSAGES = 2_000
/** How long a group's size is trusted, and how long a failed lookup is not repeated. */
const GROUP_SIZE_TTL_MS = 10 * 60_000
const GROUP_SIZE_RETRY_MS = 2 * 60_000
/** A state for a message that is not stored yet waits this long (and at most this many per chat), then it is dropped. */
export const HELD_STATUS_MS = 60_000
const MAX_HELD_PER_CHAT = 200
/** How often held states are tried again. */
const HELD_RETRY_MS = 2_000

export interface StatusTrackerDeps {
  chats: ChatStore
  socket: () => WASocket | null
  /** The chat id Slatebase stores a WhatsApp address under (a LID becomes the number's id). */
  resolve: (jid: string) => Promise<string>
  /** A chat has new states: clients read it again. */
  onUpdate: (chatId: string) => void
  logger: ILogger
}

type Update = { key: WAMessageKey; update: { status?: number | null | undefined; messageStubParameters?: string[] | null | undefined } }
type Receipt = { key: WAMessageKey; receipt: { userJid?: string | null | undefined; receiptTimestamp?: unknown; readTimestamp?: unknown; playedTimestamp?: unknown } }

export class StatusTracker {
  private readonly pending = new Map<string, Map<string, StatusChange>>()
  /**
   * Group messages: who has read them so far, kept in memory only (a count is all that is needed, and who read
   * what is not stored). After a restart a half-read group message counts from zero again.
   */
  private readonly readers = new Map<string, Set<string>>()
  private readonly groupSizes = new Map<string, { size: Promise<number | null>; known: number | null | undefined; at: number }>()
  /** States whose message is not stored yet, tried again at the next flush. */
  private readonly held = new Map<string, Array<{ id: string; change: StatusChange; at: number }>>()
  private timer: NodeJS.Timeout | null = null
  private flushing: Promise<void> = Promise.resolve()

  constructor(private readonly deps: StatusTrackerDeps) {}

  /** `messages.update`: a 1:1 chat's ticks, and a message that failed to send. Only own messages count. */
  async onUpdates(updates: Update[]): Promise<void> {
    for (const { key, update } of updates) {
      if (key.fromMe !== true || !key.id || !isConversationJid(key.remoteJid)) continue
      const s = statusOfBaileys(update.status)
      if (!s) continue
      // A group's ticks come from the receipts of its members, never from this event (one reader is not all).
      if (key.remoteJid.endsWith('@g.us') && s !== 'sent' && s !== 'pending' && s !== 'error') continue
      const change: StatusChange = { s }
      if (s === 'error') change.e = errorReason(update.messageStubParameters?.[0])
      this.add(await this.deps.resolve(jidNormalizedUser(key.remoteJid)), key.id, change)
    }
  }

  /** `message-receipt.update`: in a group each recipient reports on their own. */
  async onReceipts(receipts: Receipt[]): Promise<void> {
    for (const { key, receipt } of receipts) {
      if (key.fromMe !== true || !key.id || !key.remoteJid?.endsWith('@g.us') || !receipt.userJid) continue
      const state = stateOfReceipt(receipt)
      if (!state) continue
      const chatId = await this.deps.resolve(jidNormalizedUser(key.remoteJid))
      if (state === 'delivered') { this.add(chatId, key.id, { s: 'delivered' }); continue }
      // A recipient who read it has had it delivered as well.
      const id = `${chatId}\u0000${key.id}`
      let seen = this.readers.get(id)
      if (!seen) {
        seen = new Set()
        this.readers.set(id, seen)
        if (this.readers.size > MAX_COUNTED_MESSAGES) this.readers.delete(this.readers.keys().next().value as string)
      }
      const reader = await this.deps.resolve(jidNormalizedUser(receipt.userJid))
      // The user's own account (a second device) is not a reader, and a LID and a number are one reader.
      if (await this.isOwn(reader)) continue
      seen.add(reader)
      const size = await this.groupSize(key.remoteJid)
      // Without a member list the best state counts: one reader is enough.
      this.add(chatId, key.id, size === null || seen.size >= size ? { s: 'read' } : { s: 'delivered' })
    }
  }

  /** True when the chat id is the user's own account (number or LID). */
  private async isOwn(chatId: string): Promise<boolean> {
    const user = this.deps.socket()?.user
    for (const jid of [user?.id, user?.lid]) {
      if (jid && (await this.deps.resolve(jidNormalizedUser(jid))) === chatId) return true
    }
    return false
  }

  /** Members without the user, or `null` when the list could not be fetched. One lookup serves all callers at once. */
  private groupSize(groupJid: string): Promise<number | null> {
    const cached = this.groupSizes.get(groupJid)
    const now = Date.now()
    if (cached && now - cached.at < (cached.known === null ? GROUP_SIZE_RETRY_MS : GROUP_SIZE_TTL_MS)) return cached.size
    const entry: { size: Promise<number | null>; known: number | null | undefined; at: number } = { size: Promise.resolve(null), known: undefined, at: now }
    entry.size = (async () => {
      let size: number | null = null
      try {
        const meta = await this.deps.socket()?.groupMetadata(groupJid)
        if (meta && meta.participants.length > 1) size = meta.participants.length - 1
      } catch (error) {
        this.deps.logger.debug('The member list of a WhatsApp group could not be fetched', { error: error instanceof Error ? error.message : String(error) })
      }
      entry.known = size
      return size
    })()
    this.groupSizes.set(groupJid, entry)
    return entry.size
  }

  /** Queues a change; the better of two changes for one message is kept. */
  add(chatId: string, messageId: string, change: StatusChange): void {
    let chat = this.pending.get(chatId)
    if (!chat) { chat = new Map(); this.pending.set(chatId, chat) }
    const queued = chat.get(messageId)
    if (!queued || applyStatus({ status: queued.s }, change)) chat.set(messageId, change)
    this.timer ??= setTimeout(() => { this.timer = null; void this.flush() }, STATUS_FLUSH_MS)
    this.timer.unref()
  }

  /**
   * Writes what was collected: one write per chat, one live update per chat that changed. A state whose message
   * is not stored yet (the message is still being saved) is held for up to a minute and tried again.
   */
  flush(): Promise<void> {
    const batch = new Map<string, Array<{ id: string; change: StatusChange; at: number }>>()
    const now = Date.now()
    for (const [chatId, list] of this.held) batch.set(chatId, list.filter((h) => now - h.at < HELD_STATUS_MS))
    this.held.clear()
    for (const [chatId, changes] of this.pending) {
      const list = batch.get(chatId) ?? []
      for (const [id, change] of changes) list.push({ id, change, at: now })
      batch.set(chatId, list)
    }
    this.pending.clear()
    this.flushing = this.flushing.then(async () => {
      for (const [chatId, list] of batch) {
        if (list.length === 0) continue
        try {
          const { changed, unknown } = await this.deps.chats.applyStatuses(chatId, list)
          if (changed) this.deps.onUpdate(chatId)
          this.hold(chatId, list.filter((h) => unknown.includes(h.id)))
        } catch (error) {
          this.deps.logger.warn('WhatsApp delivery states could not be stored', { error: error instanceof Error ? error.message : String(error) })
        }
      }
      if (this.held.size > 0) {
        this.timer ??= setTimeout(() => { this.timer = null; void this.flush() }, HELD_RETRY_MS)
        this.timer.unref()
      }
    })
    return this.flushing
  }

  private hold(chatId: string, items: Array<{ id: string; change: StatusChange; at: number }>): void {
    if (items.length === 0) return
    const list = [...(this.held.get(chatId) ?? []), ...items]
    this.held.set(chatId, list.slice(-MAX_HELD_PER_CHAT))
  }

  /** Writes what is left and forgets the in-memory counts (the link ended). */
  async stop(): Promise<void> {
    await this.flush()
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.readers.clear()
    this.groupSizes.clear()
    this.held.clear()
  }
}
