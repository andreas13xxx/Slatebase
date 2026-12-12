// Backend tap — mirrors the server's own errors into the error report store

import type { IErrorReportService } from './types.js'

/** API error codes that describe an expected situation, not a defect. */
const EXPECTED_CODES = new Set([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'FORBIDDEN',
  'ACCESS_DENIED',
  'NOT_FOUND',
  'RATE_LIMITED',
  'CHAT_RATE_LIMITED',
  'CSRF_INVALID',
  'FEATURE_DISABLED',
])

/** Messages of the error reporting itself: never mirrored (they would feed themselves). */
const SELF_MESSAGES = /^(?:Storing error reports failed|Error report)/

/**
 * `warn` lines that are real problems. Starts empty on purpose: the server warns about many
 * expected things (log-only rate limits, retries). Add a pattern here when a warning turns out
 * to matter.
 */
const WARN_ALLOW_LIST: readonly RegExp[] = []

/** True for log lines that describe an expected situation (a 4xx answer, a known client error). */
export function isExpectedIssue(message: string, meta?: object): boolean {
  if (SELF_MESSAGES.test(message)) return true
  const fields = (meta ?? {}) as { status?: unknown; statusCode?: unknown; code?: unknown }
  const status = typeof fields.status === 'number' ? fields.status : typeof fields.statusCode === 'number' ? fields.statusCode : undefined
  if (status !== undefined && status >= 400 && status < 500) return true
  if (typeof fields.code === 'string' && (EXPECTED_CODES.has(fields.code) || fields.code.endsWith('_NOT_FOUND'))) return true
  return false
}

/**
 * Creates the sink for `AppLogger.setIssueSink`. Every `error` (and each `warn` on the allow list)
 * is stored while `isEnabled()` is true, except lines about expected situations.
 */
export function createBackendTap(
  service: IErrorReportService,
  isEnabled: () => boolean,
): (level: 'warn' | 'error', message: string, meta?: object) => void {
  return (level, message, meta) => {
    // The feature service may not exist yet while the server is still starting.
    let on: boolean
    try {
      on = isEnabled()
    } catch {
      return
    }
    if (!on) return
    if (level === 'warn' && !WARN_ALLOW_LIST.some((re) => re.test(message))) return
    if (isExpectedIssue(message, meta)) return
    service.recordBackend(level, message, meta)
  }
}
