/** Kind of a collected report. */
export type ReportKind = 'error' | 'warn' | 'rejection' | 'boundary'

/** A report as the collector sees it, before sieving and scrubbing. */
export interface RawReport {
  kind: ReportKind
  message: string
  stack?: string | undefined
  /** API error code (`FILE_NOT_FOUND`, ...) when the reported value was an `{ code, message }` object. */
  code?: string | undefined
  /** Plugin that was running when the report was created, when known. */
  pluginId?: string | undefined
}

/** A scrubbed, de-duplicated report as it is sent to the backend. */
export interface ErrorReport {
  /** Fingerprint: same value = same error. */
  fp: string
  kind: ReportKind
  message: string
  stack?: string | undefined
  /** Page path without query or fragment. */
  page: string
  pluginId?: string | undefined
  /** Occurrences since the last time this fingerprint was sent. */
  count: number
  firstSeen: string
  lastSeen: string
}

/** One transmission to `POST /api/v1/error-reports`. */
export interface ErrorReportBatch {
  /** Random per page load; not the login session. */
  session: string
  version: string
  browser: string
  reports: ErrorReport[]
  /** New fingerprints dropped by the per-minute limit since the last batch. */
  droppedByLimit: number
}

/** Facts about the environment that decide whether a report is noise. */
export interface NoiseEnv {
  online(): boolean
  /** True while the server is restarting or the realtime connection is re-connecting. */
  serverRestarting(): boolean
}

/** One entry of the noise table. */
export interface NoiseRule {
  id: string
  /** True when the report is noise and should be dropped. */
  test(report: RawReport, env: NoiseEnv): boolean
}
