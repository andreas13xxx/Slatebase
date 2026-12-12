import { isExtensionOnlyStack } from './fingerprint'
import type { NoiseEnv, NoiseRule, RawReport } from './types'

/**
 * API error codes that describe an expected situation, not a defect: an item that may be missing
 * (404), a session or right the user does not have (401/403) and a limit that was hit (429).
 * `VALIDATION_ERROR` and `INTERNAL_ERROR` are NOT listed: the app sent something invalid, or the
 * server failed.
 */
const EXPECTED_CODES = new Set([
  'NOT_FOUND',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ACCESS_DENIED',
  'ACCOUNT_SUSPENDED',
  'RATE_LIMITED',
  'CHAT_RATE_LIMITED',
  'CSRF_INVALID',
])

/** `ApiClient` message for an answer without a JSON body. */
const EXPECTED_STATUS = /Request failed with status (?:401|403|404|410|429)\b/

const NETWORK_FAILURE = /Failed to fetch|NetworkError|Load failed|network request failed/i
const ABORT = /\bAbortError\b|The (?:operation|user aborted a request)|signal is aborted|The operation was aborted/i
const RESIZE_OBSERVER = /ResizeObserver loop/i

/**
 * The noise table. A rule only drops what it recognises with certainty; everything else is sent.
 * Add a rule as one entry plus a test in `noise-rules.test.ts`.
 */
export const NOISE_RULES: readonly NoiseRule[] = [
  {
    // 404/410 (an optional file, a deleted note), 401/403/429 (handled elsewhere): expected.
    id: 'api-expected-code',
    test: (r) =>
      (r.code !== undefined && (EXPECTED_CODES.has(r.code) || r.code.endsWith('_NOT_FOUND'))) ||
      EXPECTED_STATUS.test(r.message),
  },
  {
    id: 'abort',
    test: (r) => ABORT.test(r.message),
  },
  {
    id: 'resize-observer',
    test: (r) => RESIZE_OBSERVER.test(r.message),
  },
  {
    // Browser extensions throw into the page; so does cross-origin "Script error." without a stack.
    id: 'extension-or-foreign-script',
    test: (r) =>
      (r.stack !== undefined && isExtensionOnlyStack(r.stack)) ||
      (r.message === 'Script error.' && r.stack === undefined),
  },
  {
    // Device offline or server restarting: a failed fetch says nothing about our code.
    id: 'network-down',
    test: (r, env) => NETWORK_FAILURE.test(r.message) && (!env.online() || env.serverRestarting()),
  },
  {
    id: 'realtime-reconnect',
    test: (r, env) => /EventSource|\bSSE\b/i.test(r.message) && (!env.online() || env.serverRestarting()),
  },
]

/** How often each rule dropped a report since the page loaded (to spot rules that are too broad). */
const dropCounts = new Map<string, number>()

/** Returns the id of the first rule that classifies the report as noise, or `null` to send it. */
export function findNoiseRule(report: RawReport, env: NoiseEnv): string | null {
  for (const rule of NOISE_RULES) {
    if (rule.test(report, env)) {
      dropCounts.set(rule.id, (dropCounts.get(rule.id) ?? 0) + 1)
      return rule.id
    }
  }
  return null
}

/** Drop counts per rule id. */
export function getNoiseStats(): Record<string, number> {
  return Object.fromEntries(dropCounts)
}

/** Resets the counters (tests). */
export function resetNoiseStats(): void {
  dropCounts.clear()
}
