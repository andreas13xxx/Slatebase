// ─── Regex Safety Heuristic ───────────────────────────────────────────────────

import RE2 from 're2'
import { hasNestedQuantifier } from '@slatebase/shared-contracts'
import { RegexValidationError, RegexTooLongError } from './errors.js'

/** Maximum regex pattern length (characters), shared by search and replace. */
export const MAX_REGEX_LENGTH = 1000

/**
 * Validates a user-supplied regex pattern before it is ever compiled against
 * real content: length, JavaScript regex syntax, and that RE2 (linear time) can run it.
 *
 * @throws RegexTooLongError - pattern exceeds MAX_REGEX_LENGTH
 * @throws RegexValidationError - invalid syntax, or a pattern RE2 does not support
 */
export function validateRegexPattern(pattern: string): void {
  if (pattern.length > MAX_REGEX_LENGTH) {
    throw new RegexTooLongError(pattern.length)
  }

  try {
    new RegExp(pattern)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new RegexValidationError(pattern, reason)
  }

  // The pattern runs on RE2 (linear time), so it must compile there. RE2 makes the old
  // nested-quantifier heuristic redundant: no pattern can backtrack catastrophically.
  try {
    new RE2(pattern)
  } catch (error) {
    throw new RegexValidationError(pattern, unsupportedRegexReason(error))
  }
}

/** The one message for a pattern the server's linear-time engine (RE2) cannot run. */
function unsupportedRegexReason(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error)
  return `Not supported by the server's safe regex engine (no lookahead, lookbehind or backreferences): ${reason}`
}

/** The nested-quantifier heuristic lives in shared-contracts so the Bases engine uses the same check. */
export { hasNestedQuantifier }

/**
 * Compiles a user-supplied pattern on RE2, which matches in linear time. A native `RegExp`
 * backtracks, so one pattern like `(a|aa)+$` would block the single Node event loop for every user. The result has the `RegExp` surface
 * used here (`exec`, `test`, `lastIndex`, `String.replace`).
 *
 * @throws RegexValidationError when the pattern is invalid or not supported by RE2
 */
export function compileUserRegex(source: string, flags: string): RegExp {
  try {
    new RegExp(source, flags)
  } catch (error) {
    throw new RegexValidationError(source, error instanceof Error ? error.message : String(error))
  }
  try {
    return new RE2(source, flags) as unknown as RegExp
  } catch (error) {
    throw new RegexValidationError(source, unsupportedRegexReason(error))
  }
}
