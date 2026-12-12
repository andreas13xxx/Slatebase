/** Where a report came from. */
export type ReportSource = 'frontend' | 'backend'

/** Kind of a report. `rejection` and `boundary` only occur in the browser. */
export type ReportKind = 'error' | 'warn' | 'rejection' | 'boundary'

/** One line of `data/error-reports/YYYY-MM-DD.jsonl`. */
export interface StoredReport {
  /** Server time the report was received (ISO 8601). */
  ts: string
  source: ReportSource
  kind: ReportKind
  /** Fingerprint: same value = same error. */
  fp: string
  /** Occurrences this line stands for. */
  count: number
  message: string
  stack?: string | undefined
  page?: string | undefined
  version?: string | undefined
  browser?: string | undefined
  pluginId?: string | undefined
  userId?: string | undefined
  /** Random per page load, not the login session. */
  session?: string | undefined
}

/** Aggregate of one fingerprint (per day in `*.summary.json`, merged over days for readers). */
export interface SummaryEntry {
  fp: string
  kind: ReportKind
  message: string
  count: number
  firstSeen: string
  lastSeen: string
  versions: string[]
  sources: ReportSource[]
  pluginIds: string[]
  /** The most recent report with this fingerprint. */
  sample: StoredReport
  /** Version the error was marked as fixed in, `null` while it is open. */
  resolved: string | null
}

/** `data/error-reports/YYYY-MM-DD.summary.json`. */
export interface DaySummary {
  date: string
  /** True once the daily size limit was reached and lines were counted but not stored. */
  truncated: boolean
  /** New fingerprints the browsers dropped because of their per-minute limit. */
  droppedByLimit: number
  entries: Record<string, Omit<SummaryEntry, 'resolved'>>
}

/** Metadata that comes with a batch from the browser. */
export interface BatchContext {
  userId: string
  session: string
  version: string
  browser: string
  droppedByLimit: number
}

/** A report as the browser sends it (already validated). */
export interface IncomingReport {
  fp: string
  kind: ReportKind
  message: string
  stack?: string | undefined
  page?: string | undefined
  pluginId?: string | undefined
  count: number
}

/** Filter for {@link IErrorReportService.summarize}. */
export interface SummaryQuery {
  /** Look back this many days (including today). */
  days: number
  /** Only entries last seen in a version newer than this one. */
  sinceVersion?: string | undefined
  includeResolved: boolean
  limit: number
}

/** Collects and reads error reports. */
export interface IErrorReportService {
  /** Stores a batch from the browser. Text is scrubbed again here. */
  recordBatch(reports: readonly IncomingReport[], ctx: BatchContext): Promise<void>
  /** Stores one backend log line (`error`, or an allowed `warn`). Never throws. */
  recordBackend(level: 'error' | 'warn', message: string, meta?: object): void
  /** Open and resolved fingerprints merged over the last days, most frequent first. */
  summarize(query: SummaryQuery): Promise<SummaryEntry[]>
  /** Up to `limit` stored lines of one fingerprint, newest first. */
  samples(fp: string, days: number, limit: number): Promise<StoredReport[]>
  /** Marks a fingerprint as fixed in `version`, or reopens it with `null`. */
  setResolved(fp: string, version: string | null): Promise<void>
  /** Deletes files older than `retentionDays`. Returns the number of files removed. */
  purge(retentionDays: number): Promise<number>
}
