import { fingerprint } from './fingerprint'
import { MAX_MESSAGE_LENGTH, MAX_STACK_LENGTH, scrubText, truncate } from './scrub'
import type { ErrorReport, RawReport } from './types'

/** Same fingerprint is sent again at the earliest after this long (10 minutes). */
export const REPEAT_INTERVAL_MS = 10 * 60_000
/** At most this many new fingerprints per minute are accepted. */
export const NEW_FINGERPRINTS_PER_MINUTE = 20
/** At most this many reports travel in one batch. */
export const MAX_BATCH_SIZE = 50
/** Upper bound of fingerprints held in memory (oldest are evicted). */
const MAX_TRACKED = 200

interface Entry {
  report: ErrorReport
  /** Occurrences not yet sent. */
  unsent: number
  /** When this fingerprint was last sent (ms), `null` if never. */
  sentAt: number | null
}

/** What a queue needs to know about the page a report came from. */
export interface QueueContext {
  /** Current page path (no query, no fragment). */
  page(): string
  now(): number
}

/**
 * Merges reports with the same fingerprint, limits how many new kinds are accepted per minute and
 * hands out batches. Holds everything in memory until {@link drain} is called, which is why
 * reports raised before login are kept (bounded) and sent afterwards.
 */
export class ReportQueue {
  private readonly entries = new Map<string, Entry>()
  private newAt: number[] = []
  private dropped = 0

  private readonly ctx: QueueContext

  constructor(ctx: QueueContext) {
    this.ctx = ctx
  }

  /** Adds a (already sieved) report. Message and stack are scrubbed and truncated here. */
  add(raw: RawReport): void {
    const message = truncate(scrubText(raw.message), MAX_MESSAGE_LENGTH)
    const stack = raw.stack === undefined ? undefined : truncate(scrubText(raw.stack), MAX_STACK_LENGTH)
    const fp = fingerprint(raw.kind, message, stack)
    const iso = new Date(this.ctx.now()).toISOString()

    const existing = this.entries.get(fp)
    if (existing !== undefined) {
      existing.unsent += 1
      existing.report.lastSeen = iso
      return
    }

    const now = this.ctx.now()
    this.newAt = this.newAt.filter((t) => now - t < 60_000)
    if (this.newAt.length >= NEW_FINGERPRINTS_PER_MINUTE) {
      this.dropped += 1
      return
    }
    this.newAt.push(now)

    if (this.entries.size >= MAX_TRACKED) this.evictOldest()
    this.entries.set(fp, {
      unsent: 1,
      sentAt: null,
      report: {
        fp,
        kind: raw.kind,
        message,
        stack,
        page: this.ctx.page(),
        pluginId: raw.pluginId,
        count: 1,
        firstSeen: iso,
        lastSeen: iso,
      },
    })
  }

  /** True when {@link drain} would return something. */
  hasPending(): boolean {
    return this.dropped > 0 || this.due().length > 0
  }

  /**
   * Takes the reports that are due: never sent, or last sent at least {@link REPEAT_INTERVAL_MS}
   * ago. Their `count` is the number of occurrences since the previous send.
   */
  drain(): { reports: ErrorReport[]; droppedByLimit: number } {
    const now = this.ctx.now()
    const reports = this.due().slice(0, MAX_BATCH_SIZE).map((entry) => {
      const out: ErrorReport = { ...entry.report, count: entry.unsent }
      entry.unsent = 0
      entry.sentAt = now
      entry.report.firstSeen = entry.report.lastSeen
      return out
    })
    const droppedByLimit = this.dropped
    this.dropped = 0
    return { reports, droppedByLimit }
  }

  /** Puts a drained batch back (the transport failed before anything was sent). */
  requeue(reports: ErrorReport[]): void {
    for (const report of reports) {
      const entry = this.entries.get(report.fp)
      if (entry === undefined) continue
      entry.unsent += report.count
      entry.sentAt = null
    }
  }

  private due(): Entry[] {
    const now = this.ctx.now()
    return [...this.entries.values()].filter(
      (e) => e.unsent > 0 && (e.sentAt === null || now - e.sentAt >= REPEAT_INTERVAL_MS),
    )
  }

  private evictOldest(): void {
    let oldestKey: string | null = null
    let oldest = Infinity
    for (const [key, entry] of this.entries) {
      const seen = Date.parse(entry.report.lastSeen)
      if (seen < oldest) {
        oldest = seen
        oldestKey = key
      }
    }
    if (oldestKey !== null) this.entries.delete(oldestKey)
  }
}
