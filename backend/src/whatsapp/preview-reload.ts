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
  /** An answer is being worked on (a second one meanwhile is skipped). */
  busy: boolean
  /** No new run for this chat before this time (ms); 0 when none. */
  cooldownUntil: number
}

export interface PreviewReloaderDeps {
  chats: ChatStore
  /** The open socket, or `null` when the link is not open. */
  socket: () => HistorySocket | null
  onUpdate?: (chatId: string) => void
  answerTimeoutMs?: number
  /** Pause before every follow-up request of a run (ms). */
  pauseMs?: number
  /** How long a chat rests after a run that asked the phone (ms). */
  cooldownMs?: number
  now?: () => number
}

/** Not too fast and not too often: WhatsApp publishes no limit for these requests, so be careful with the account. */
const DEFAULT_PAUSE_MS = 5_000
const DEFAULT_COOLDOWN_MS = 10 * 60_000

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

  /**
   * Starts a run for a chat (already resolved id). A running one is returned as it is. Only one run per account
   * ('busy'), and a chat rests after a run ('cooldown'); both answer with the reason instead of asking the phone.
   */
  async start(chatId: string): Promise<WhatsAppPreviewReload> {
    const previous = this.jobs.get(chatId)
    if (previous?.state === 'running') return this.status(chatId)
    if (!this.deps.socket()) throw new WhatsAppNotConnectedError()
    const now = (this.deps.now ?? Date.now)()
    if (previous && previous.cooldownUntil > now) {
      return { ...this.status(chatId), reason: 'cooldown', detail: String(Math.ceil((previous.cooldownUntil - now) / 60_000)) }
    }
    for (const other of this.jobs.values()) if (other.state === 'running') return { state: 'done', missing: 0, filled: 0, reason: 'busy' }
    // The job is entered before the first await: a second start meanwhile finds it running.
    const job: Job = { state: 'running', missing: 0, filled: 0, reason: null, batches: 0, anchorTs: Number.POSITIVE_INFINITY, answered: false, timer: null, busy: false, cooldownUntil: 0 }
    this.jobs.set(chatId, job)
    let all: WhatsAppMessage[]
    try {
      all = await this.deps.chats.getAllMessages(chatId)
    } catch (error) {
      this.jobs.delete(chatId)
      throw error
    }
    const missing = all.filter(lacksPreview)
    job.missing = missing.length
    const newest = missing[missing.length - 1]
    if (!newest) return this.finish(chatId, job, 'none_missing')
    // The phone sends what is older than the anchor, so the anchor is the message after the newest gap.
    const anchor = all[all.indexOf(newest) + 1] ?? newest
    await this.request(chatId, job, anchor)
    return this.status(chatId)
  }

  /**
   * A history set arrived: `oldest` holds, per chat, the oldest timestamp (s) it brought, `filled` the previews it
   * added. Only the answer to an on-demand request moves a run on (`onDemand`: no sync progress, no "latest" flag);
   * the normal history sync after a login carries neither.
   */
  async onHistory(oldest: Map<string, number>, filled: Map<string, number>, onDemand: boolean): Promise<void> {
    if (!onDemand) return
    for (const [chatId, job] of this.jobs) {
      const ts = oldest.get(chatId)
      if (job.state !== 'running' || job.busy || ts === undefined) continue
      job.busy = true
      this.clearTimer(job)
      job.answered = true
      job.filled += filled.get(chatId) ?? 0
      try {
        const all = await this.deps.chats.getAllMessages(chatId)
        if (job.state !== 'running') continue
        if (!all.some(lacksPreview)) { this.finish(chatId, job, 'all_filled'); continue }
        const next = all.find((m) => m.ts === ts)
        // No further back than the last request, or the budget is spent: WhatsApp has no more for us.
        if (!next || ts >= job.anchorTs || job.batches >= MAX_BATCHES) { this.finish(chatId, job, 'no_more_history'); continue }
        await this.pause()
        await this.request(chatId, job, next)
      } catch (error) {
        this.finish(chatId, job, 'request_failed', error instanceof Error ? error.message : String(error))
      } finally {
        job.busy = false
      }
    }
  }

  /** The link ended: runs cannot get an answer any more. */
  abortAll(): void {
    for (const [chatId, job] of this.jobs) if (job.state === 'running') this.finish(chatId, job, 'not_connected')
  }

  private async request(chatId: string, job: Job, anchor: WhatsAppMessage): Promise<void> {
    if (job.state !== 'running') return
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
    // The link may have ended while the request was sent: then the run is over already.
    if (job.state !== 'running') return
    // A run that got an answer before and then hears nothing has reached the end of what WhatsApp holds.
    job.timer = setTimeout(() => this.finish(chatId, job, job.answered ? 'no_more_history' : 'phone_silent'), this.deps.answerTimeoutMs ?? DEFAULT_ANSWER_TIMEOUT_MS)
    job.timer.unref?.()
  }

  private pause(): Promise<void> {
    const ms = this.deps.pauseMs ?? DEFAULT_PAUSE_MS
    if (ms <= 0) return Promise.resolve()
    return new Promise((resolve) => { setTimeout(resolve, ms).unref?.() })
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
    // A run that asked the phone makes the chat rest; one that never got to ask (no link, request refused) does not.
    if (job.batches > 0 && reason !== 'not_connected' && reason !== 'request_failed') job.cooldownUntil = (this.deps.now ?? Date.now)() + (this.deps.cooldownMs ?? DEFAULT_COOLDOWN_MS)
    // Messages that got a preview were reported when they were stored; a run that found nothing changes nothing.
    if (job.filled > 0) this.deps.onUpdate?.(chatId)
    return this.status(chatId)
  }
}
