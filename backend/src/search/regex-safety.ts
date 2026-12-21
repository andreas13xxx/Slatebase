// ─── Regex Safety Heuristic ───────────────────────────────────────────────────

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

  if (hasNestedQuantifier(pattern)) {
    throw new RegexValidationError(
      pattern,
      'Pattern contains a nested quantifier (e.g. (a+)+) that can cause catastrophic backtracking',
    )
  }
}

/** The nested-quantifier heuristic lives in shared-contracts so the Bases engine uses the same check. */
export { hasNestedQuantifier }
