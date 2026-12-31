/**
 * PreviewReloader — asks the phone again for the older messages of a chat so that their preview pictures
 * (`jpegThumbnail`) can be stored. Messages stored before the previews existed have none, and a known
 * message id is skipped when it arrives again; the session fills in the preview of a known message
 * (see `WhatsAppSession.storeMessages`). This class only drives the asking.
 *
 * WhatsApp answers an on-demand history request later, as a history set, and only for as much history as
 * the phone still holds. So a run is a few batches (50 messages each, always older than the last one)
 * that ends when nothing is missing, the phone says nothing more, or it does not answer in time.
 */

import type { WAMessageKey } from '@whiskeysockets/baileys'
import { WhatsAppNotConnectedError } from './errors.js'
import type { ChatStore } from './chat-store.js'
import type { WhatsAppMessage, WhatsAppPreviewReload, WhatsAppPreviewReloadReason } from './types.js'

/** Messages asked for per request (WhatsApp caps one on-demand request at 50). */
const BATCH_SIZE = 50
/** Requests per run: 500 messages back at most. */
const MAX_BATCHES = 10
const DEFAULT_ANSWER_TIMEOUT_MS = 60_000

/** The part of the Baileys socket this class uses. */
export interface HistorySocket {
  fetchMessageHistory(count: number, oldestMsgKey: WAMessageKey, oldestMsgTimestamp: number): Promise<string>
}

interface Job extends WhatsAppPreviewReload {
  batches: number
  /** Timestamp (s) of the anchor of the last request; the next one must go further back. */
  anchorTs: number
  answered: boolean
  timer: ReturnType<typeof setTimeout> | null
}

export interface PreviewReloaderDeps {
  chats: ChatStore
  /** The open socket, or `null` when the link is not open. */
  socket: () => HistorySocket | null
  onUpdate?: (chatId: string) => void
  answerTimeoutMs?: number
}

/** A preview can be missing on an image or a video; everything else never has one. */
const lacksPreview = (m: WhatsAppMessage): boolean => (m.kind === 'image' || m.kind === 'video') && !m.thumb

const keyOf = (chatId: string, m: WhatsAppMessage): WAMessageKey => ({
  remoteJid: m.origin?.chat ?? chatId,
  id: m.id,
  fromMe: m.fromMe,
  ...(m.fromMe || !chatId.endsWith('@g.us') ? {} : { participant: m.origin?.sender ?? m.sender }),
})

export class PreviewReloader {
  private readonly jobs = new Map<string, Job>()

  constructor(private readonly deps: PreviewReloaderDeps) {}

  status(chatId: string): WhatsAppPreviewReload {
    const job = this.jobs.get(chatId)
    if (!job) return { state: 'idle', missing: 0, filled: 0, reason: null }
    return { state: job.state, missing: job.missing, filled: job.filled, reason: job.reason, ...(job.detail ? { detail: job.detail } : {}) }
  }

  /** Starts a run for a chat (already resolved id). A running one is returned as it is. */
  async start(chatId: string): Promise<WhatsAppPreviewReload> {
    if (this.jobs.get(chatId)?.state === 'running') return this.status(chatId)
    if (!this.deps.socket()) throw new WhatsAppNotConnectedError()
    const all = await this.deps.chats.getAllMessages(chatId)
    const missing = all.filter(lacksPreview)
    const job: Job = { state: 'running', missing: missing.length, filled: 0, reason: null, batches: 0, anchorTs: Number.POSITIVE_INFINITY, answered: false, timer: null }
    this.jobs.set(chatId, job)
    const newest = missing[missing.length - 1]
    if (!newest) return this.finish(chatId, job, 'none_missing')
    // The phone sends what is older than the anchor, so the anchor is the message after the newest gap.
    const anchor = all[all.indexOf(newest) + 1] ?? newest
    await this.request(chatId, job, anchor)
    return this.status(chatId)
  }

  /** A history set arrived: `oldest` holds, per chat, the oldest timestamp (s) it brought. Moves running runs on. */
  async onHistory(oldest: Map<string, number>): Promise<void> {
    for (const [chatId, job] of this.jobs) {
      const ts = oldest.get(chatId)
      if (job.state !== 'running' || ts === undefined) continue
      this.clearTimer(job)
      job.answered = true
      try {
        const all = await this.deps.chats.getAllMessages(chatId)
        const stillMissing = all.filter(lacksPreview)
        job.filled = Math.max(0, job.missing - stillMissing.length)
        if (stillMissing.length === 0) { this.finish(chatId, job, 'all_filled'); continue }
        const next = all.find((m) => m.ts === ts)
        // No further back than the last request, or the budget is spent: WhatsApp has no more for us.
        if (!next || ts >= job.anchorTs || job.batches >= MAX_BATCHES) { this.finish(chatId, job, 'no_more_history'); continue }
        await this.request(chatId, job, next)
      } catch (error) {
        this.finish(chatId, job, 'request_failed', error instanceof Error ? error.message : String(error))
      }
    }
  }

  /** The link ended: runs cannot get an answer any more. */
  abortAll(): void {
    for (const [chatId, job] of this.jobs) if (job.state === 'running') this.finish(chatId, job, 'not_connected')
  }

  private async request(chatId: string, job: Job, anchor: WhatsAppMessage): Promise<void> {
    const socket = this.deps.socket()
    if (!socket) { this.finish(chatId, job, 'not_connected'); return }
    job.batches++
    job.anchorTs = anchor.ts
    try {
      await socket.fetchMessageHistory(BATCH_SIZE, keyOf(chatId, anchor), anchor.ts * 1000)
    } catch (error) {
      this.finish(chatId, job, 'request_failed', error instanceof Error ? error.message : String(error))
      return
    }
    // A run that got an answer before and then hears nothing has reached the end of what WhatsApp holds.
    job.timer = setTimeout(() => this.finish(chatId, job, job.answered ? 'no_more_history' : 'phone_silent'), this.deps.answerTimeoutMs ?? DEFAULT_ANSWER_TIMEOUT_MS)
  }

  private clearTimer(job: Job): void {
    if (job.timer) clearTimeout(job.timer)
    job.timer = null
  }

  private finish(chatId: string, job: Job, reason: WhatsAppPreviewReloadReason, detail?: string): WhatsAppPreviewReload {
    this.clearTimer(job)
    job.state = 'done'
    job.reason = reason
    if (detail) job.detail = detail
    this.deps.onUpdate?.(chatId)
    return this.status(chatId)
  }
}
