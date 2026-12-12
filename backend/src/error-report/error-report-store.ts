// ErrorReportStore — append-only daily JSONL of error reports plus a per-day summary

import { createHash } from 'node:crypto'
import { appendFile, mkdir, readdir, readFile, stat, unlink } from 'node:fs/promises'
import path from 'node:path'
import { AsyncMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import { readJsonFile, writeJsonFileAtomic } from '../shared/json-file-store.js'
import { compareSemver } from '../shared/semver.js'
import { cleanText, MAX_MESSAGE_LENGTH, MAX_STACK_LENGTH } from './scrub.js'
import type {
  BatchContext,
  DaySummary,
  IErrorReportService,
  IncomingReport,
  StoredReport,
  SummaryEntry,
  SummaryQuery,
} from './types.js'

/** Default size limit per day (5 MB). Beyond it lines are only counted. */
export const DEFAULT_DAILY_LIMIT_BYTES = 5 * 1024 * 1024
/** At most this many fingerprints are tracked per day. */
const MAX_FINGERPRINTS_PER_DAY = 2000
/** The summary file is written at most this often. */
const SUMMARY_FLUSH_MS = 5000

const FILE_NAME = /^(\d{4}-\d{2}-\d{2})\.(jsonl|summary\.json)$/
const NUMERIC_VERSION = /^\d+(?:\.\d+)*$/

/** Options for {@link ErrorReportStore}. */
export interface ErrorReportStoreOptions {
  /** Directory the files live in (`<dataDir>/error-reports`). */
  dir: string
  dailyLimitBytes?: number
  /** Clock, replaceable in tests. */
  now?: () => Date
}

type Resolved = Record<string, string>

/** Stable fingerprint for a backend message (numbers and ids removed). */
function backendFingerprint(level: string, message: string): string {
  const normalized = message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/\d+/g, 'N')
  return createHash('sha256').update(`backend|${level}|${normalized}`).digest('hex').slice(0, 12)
}

function isNewer(version: string, than: string): boolean {
  return NUMERIC_VERSION.test(version) && NUMERIC_VERSION.test(than) && compareSemver(version, than) > 0
}

/**
 * Filesystem store for error reports.
 *
 * `YYYY-MM-DD.jsonl` is append-only (one {@link StoredReport} per line). `YYYY-MM-DD.summary.json`
 * aggregates the same day by fingerprint; it is kept in memory and written at most every few
 * seconds. `resolved.json` remembers the version an error was marked fixed in.
 */
export class ErrorReportStore implements IErrorReportService {
  private readonly dir: string
  private readonly limit: number
  private readonly now: () => Date
  private readonly mutex = new AsyncMutex()
  private readonly summaries = new Map<string, DaySummary>()
  private readonly sizes = new Map<string, number>()
  private readonly dirty = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null

  constructor(options: ErrorReportStoreOptions) {
    this.dir = options.dir
    this.limit = options.dailyLimitBytes ?? DEFAULT_DAILY_LIMIT_BYTES
    this.now = options.now ?? (() => new Date())
  }

  async recordBatch(reports: readonly IncomingReport[], ctx: BatchContext): Promise<void> {
    const ts = this.now().toISOString()
    const lines: StoredReport[] = reports.map((r) => ({
      ts,
      source: 'frontend',
      kind: r.kind,
      fp: r.fp,
      count: Math.max(1, Math.floor(r.count)),
      message: cleanText(r.message, MAX_MESSAGE_LENGTH),
      stack: r.stack === undefined ? undefined : cleanText(r.stack, MAX_STACK_LENGTH),
      page: r.page === undefined ? undefined : cleanText(r.page, 512),
      version: cleanText(ctx.version, 64),
      browser: cleanText(ctx.browser, 64),
      pluginId: r.pluginId === undefined ? undefined : cleanText(r.pluginId, 128),
      userId: ctx.userId,
      session: cleanText(ctx.session, 64),
    }))
    await this.append(lines, ctx.droppedByLimit)
  }

  recordBackend(level: 'error' | 'warn', message: string, meta?: object): void {
    const text = cleanText(meta === undefined ? message : `${message} ${safeJson(meta)}`, MAX_MESSAGE_LENGTH)
    const line: StoredReport = {
      ts: this.now().toISOString(),
      source: 'backend',
      kind: level === 'error' ? 'error' : 'warn',
      fp: backendFingerprint(level, message),
      count: 1,
      message: text,
    }
    // Never log from here: the logger feeds this method, a failure would loop.
    this.append([line], 0).catch(() => undefined)
  }

  async summarize(query: SummaryQuery): Promise<SummaryEntry[]> {
    const dates = this.recentDates(query.days)
    const resolved = await this.readResolved()
    const merged = new Map<string, Omit<SummaryEntry, 'resolved'>>()

    for (const date of dates) {
      const day = await this.loadSummary(date)
      for (const [fp, entry] of Object.entries(day.entries)) {
        const into = merged.get(fp)
        if (into === undefined) {
          merged.set(fp, { ...entry, versions: [...entry.versions], sources: [...entry.sources], pluginIds: [...entry.pluginIds] })
          continue
        }
        into.count += entry.count
        if (entry.firstSeen < into.firstSeen) into.firstSeen = entry.firstSeen
        if (entry.lastSeen >= into.lastSeen) {
          into.lastSeen = entry.lastSeen
          into.sample = entry.sample
          into.message = entry.message
        }
        for (const v of entry.versions) if (!into.versions.includes(v)) into.versions.push(v)
        for (const s of entry.sources) if (!into.sources.includes(s)) into.sources.push(s)
        for (const p of entry.pluginIds) if (!into.pluginIds.includes(p)) into.pluginIds.push(p)
      }
    }

    const out: SummaryEntry[] = []
    for (const [fp, entry] of merged) {
      const fixedIn = resolved[fp] ?? null
      const reappeared = fixedIn !== null && entry.versions.some((v) => isNewer(v, fixedIn))
      if (fixedIn !== null && !reappeared && !query.includeResolved) continue
      if (query.sinceVersion !== undefined && !entry.versions.some((v) => isNewer(v, query.sinceVersion as string))) continue
      out.push({ ...entry, resolved: fixedIn })
    }
    out.sort((a, b) => b.count - a.count || (a.lastSeen < b.lastSeen ? 1 : -1))
    return out.slice(0, query.limit)
  }

  async samples(fp: string, days: number, limit: number): Promise<StoredReport[]> {
    const found: StoredReport[] = []
    for (const date of this.recentDates(days)) {
      let content: string
      try {
        content = await readFile(path.join(this.dir, `${date}.jsonl`), 'utf-8')
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') continue
        throw err
      }
      const lines = content.split('\n')
      for (let i = lines.length - 1; i >= 0 && found.length < limit; i--) {
        const line = lines[i]
        if (line === undefined || line === '') continue
        try {
          const parsed = JSON.parse(line) as StoredReport
          if (parsed.fp === fp) found.push(parsed)
        } catch {
          // A torn line (crash during append) is skipped.
        }
      }
      if (found.length >= limit) break
    }
    return found
  }

  async setResolved(fp: string, version: string | null): Promise<void> {
    await this.mutex.runExclusive(async () => {
      const resolved = await this.readResolved()
      if (version === null) delete resolved[fp]
      else resolved[fp] = version
      await writeJsonFileAtomic(path.join(this.dir, 'resolved.json'), resolved)
    })
  }

  async purge(retentionDays: number): Promise<number> {
    return this.mutex.runExclusive(async () => {
      let names: string[]
      try {
        names = await readdir(this.dir)
      } catch (err: unknown) {
        if (isNodeError(err) && err.code === 'ENOENT') return 0
        throw err
      }
      const cutoff = new Date(this.now().getTime() - retentionDays * 86_400_000).toISOString().slice(0, 10)
      let removed = 0
      for (const name of names) {
        const match = FILE_NAME.exec(name)
        const date = match?.[1]
        if (date === undefined || date >= cutoff) continue
        await unlink(path.join(this.dir, name))
        this.summaries.delete(date)
        this.sizes.delete(date)
        this.dirty.delete(date)
        removed += 1
      }
      return removed
    })
  }

  /** Writes pending summaries now (also called on shutdown). */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    await this.mutex.runExclusive(async () => {
      for (const date of [...this.dirty]) {
        const summary = this.summaries.get(date)
        if (summary !== undefined) await writeJsonFileAtomic(path.join(this.dir, `${date}.summary.json`), summary)
        this.dirty.delete(date)
      }
    })
  }

  // ─── internals ─────────────────────────────────────────────────────────────

  private async append(lines: readonly StoredReport[], droppedByLimit: number): Promise<void> {
    if (lines.length === 0 && droppedByLimit === 0) return
    await this.mutex.runExclusive(async () => {
      await mkdir(this.dir, { recursive: true })
      const date = this.now().toISOString().slice(0, 10)
      const summary = await this.loadSummary(date)
      let size = await this.sizeOf(date)

      for (const line of lines) {
        const text = `${JSON.stringify(line)}\n`
        const bytes = Buffer.byteLength(text)
        if (size + bytes > this.limit) {
          summary.truncated = true
        } else {
          await appendFile(path.join(this.dir, `${date}.jsonl`), text, 'utf-8')
          size += bytes
        }
        this.fold(summary, line)
      }
      summary.droppedByLimit += droppedByLimit
      this.sizes.set(date, size)
      this.dirty.add(date)
      this.scheduleFlush()
    })
  }

  private fold(summary: DaySummary, line: StoredReport): void {
    const existing = summary.entries[line.fp]
    if (existing === undefined) {
      if (Object.keys(summary.entries).length >= MAX_FINGERPRINTS_PER_DAY) {
        summary.droppedByLimit += line.count
        return
      }
      summary.entries[line.fp] = {
        fp: line.fp,
        kind: line.kind,
        message: line.message,
        count: line.count,
        firstSeen: line.ts,
        lastSeen: line.ts,
        versions: line.version === undefined ? [] : [line.version],
        sources: [line.source],
        pluginIds: line.pluginId === undefined ? [] : [line.pluginId],
        sample: line,
      }
      return
    }
    existing.count += line.count
    existing.lastSeen = line.ts
    existing.sample = line
    if (line.version !== undefined && !existing.versions.includes(line.version)) existing.versions.push(line.version)
    if (!existing.sources.includes(line.source)) existing.sources.push(line.source)
    if (line.pluginId !== undefined && !existing.pluginIds.includes(line.pluginId)) existing.pluginIds.push(line.pluginId)
  }

  private scheduleFlush(): void {
    if (this.timer !== null) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.flush().catch(() => undefined)
    }, SUMMARY_FLUSH_MS)
    this.timer.unref?.()
  }

  private async loadSummary(date: string): Promise<DaySummary> {
    const cached = this.summaries.get(date)
    if (cached !== undefined) return cached
    const empty: DaySummary = { date, truncated: false, droppedByLimit: 0, entries: {} }
    const loaded = await readJsonFile<DaySummary>(path.join(this.dir, `${date}.summary.json`), empty, (raw) =>
      typeof raw === 'object' && raw !== null && typeof (raw as DaySummary).entries === 'object' ? (raw as DaySummary) : null,
    )
    this.summaries.set(date, loaded)
    return loaded
  }

  private async sizeOf(date: string): Promise<number> {
    const known = this.sizes.get(date)
    if (known !== undefined) return known
    let size = 0
    try {
      size = (await stat(path.join(this.dir, `${date}.jsonl`))).size
    } catch (err: unknown) {
      if (!(isNodeError(err) && err.code === 'ENOENT')) throw err
    }
    this.sizes.set(date, size)
    return size
  }

  private async readResolved(): Promise<Resolved> {
    return readJsonFile<Resolved>(path.join(this.dir, 'resolved.json'), {}, (raw) =>
      typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Resolved) : null,
    )
  }

  private recentDates(days: number): string[] {
    const out: string[] = []
    const base = this.now().getTime()
    for (let i = 0; i < Math.max(1, days); i++) {
      out.push(new Date(base - i * 86_400_000).toISOString().slice(0, 10))
    }
    return out
  }
}

function safeJson(value: object): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    return ''
  }
}
