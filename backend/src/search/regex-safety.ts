// ─── Regex Safety Heuristic ───────────────────────────────────────────────────

import RE2 from 're2'
import { hasNestedQuantifier } from '@slatebase/shared-contracts'
import { RegexValidationError, RegexTooLongError } from './errors.js'

/** Maximum regex pattern length (characters), shared by search and replace. */
export const MAX_REGEX_LENGTH = 1000

/**
 * Validates a user-supplied regex pattern before it is ever compiled against
 * real content: length, JavaScript regex syntax, and the nested-quantifier
 * ReDoS heuristic (see hasNestedQuantifier below).
 *
 * @throws RegexTooLongError - pattern exceeds MAX_REGEX_LENGTH
 * @throws RegexValidationError - invalid syntax, or a catastrophic-backtracking shape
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

  // The pattern runs on RE2 (linear time), so it must compile there: no lookahead, lookbehind or backreferences.
  try {
    new RE2(pattern)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new RegexValidationError(
      pattern,
      `Not supported by the server's safe regex engine (no lookahead, lookbehind or backreferences): ${reason}`,
    )
  }

  if (hasNestedQuantifier(pattern)) {
    throw new RegexValidationError(
      pattern,
      'Pattern contains a nested quantifier (e.g. (a+)+) that can cause catastrophic backtracking',
    )
  }
}

/** The nested-quantifier heuristic lives in shared-contracts so the Bases engine uses the same check. */
export { hasNestedQuantifier }

/**
 * Compiles a user-supplied pattern on RE2, which matches in linear time. A native `RegExp`
 * backtracks, so one pattern like `(a|aa)+$` (which the nested-quantifier heuristic cannot see)
 * would block the single Node event loop for every user. The result has the `RegExp` surface
 * used here (`exec`, `test`, `lastIndex`, `String.replace`).
 *
 * @throws RegexValidationError when the pattern is invalid or not supported by RE2
 */
export function compileUserRegex(source: string, flags: string): RegExp {
  try {
    new RegExp(source, flags)
    return new RE2(source, flags) as unknown as RegExp
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new RegexValidationError(source, reason)
  }
}
