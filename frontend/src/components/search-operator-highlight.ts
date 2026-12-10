/**
 * Client-side highlighting of the search input's syntax for the shadow overlay.
 * Follows the backend parser (`backend/src/search/query-expression.ts`): operators with their
 * values, `OR`, parentheses, negation, `/regex/` and `[key:value]`. It only colours text —
 * every character of the query appears in exactly one segment, in order.
 */

// ─── Types ───────────────────────────────────────────────────────────────────

/** Segment type for visual rendering. */
export type HighlightSegmentType = 'operator-keyword' | 'operator-value' | 'operator-negation' | 'freetext'

/** A single segment of highlighted text. */
export interface HighlightedSegment {
  text: string
  type: HighlightSegmentType
}

// ─── Constants ───────────────────────────────────────────────────────────────

/** Operator keyword at the current position (must match the backend's list). */
const KEYWORD = /^(path|file|tag|property|line|section|block|content|task-todo|task-done|task|match-case|ignore-case):/

// ─── Public API ──────────────────────────────────────────────────────────────

/**
 * Parses a query string into highlighted segments for visual rendering.
 * Segments cover the entire string without gaps.
 */
export function highlightSearchQuery(query: string): HighlightedSegment[] {
  const segments: HighlightedSegment[] = []
  const push = (text: string, type: HighlightSegmentType) => {
    if (text === '') return
    const last = segments[segments.length - 1]
    if (last && last.type === type && type === 'freetext') last.text += text
    else segments.push({ text, type })
  }

  let i = 0
  let afterNegation = false
  while (i < query.length) {
    const ch = query[i]!
    // A term starts after whitespace, `(` or a negation `-`.
    const atWordStart = i === 0 || afterNegation || /[\s(]/.test(query[i - 1]!)
    afterNegation = false

    if (ch === '(' || ch === ')') { push(ch, 'operator-keyword'); i++; continue }

    if (atWordStart && query.startsWith('OR', i) && (i + 2 >= query.length || /[\s(]/.test(query[i + 2]!))) {
      push('OR', 'operator-keyword')
      i += 2
      continue
    }

    if (atWordStart && ch === '-' && i + 1 < query.length && !/\s/.test(query[i + 1]!)) {
      push('-', 'operator-negation')
      i++
      afterNegation = true
      continue
    }

    if (atWordStart) {
      const kw = KEYWORD.exec(query.slice(i))
      if (kw) {
        push(kw[0], 'operator-keyword')
        i += kw[0].length
        const value = readValue(query, i)
        push(value, 'operator-value')
        i += value.length
        continue
      }
      if (ch === '/' || ch === '[' || ch === '"') {
        const value = ch === '/' ? readRegex(query, i) : ch === '[' ? readBracket(query, i) : ''
        if (value !== '') {
          push(value, 'operator-value')
          i += value.length
          continue
        }
      }
    }

    push(ch, 'freetext')
    i++
  }
  return segments
}

/** An operator's value: a quoted string, a `/regex/` or a word; a `(` group is left to the caller. */
function readValue(s: string, start: number): string {
  if (s[start] === '"') {
    let i = start + 1
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1
    return s.slice(start, Math.min(i + 1, s.length))
  }
  if (s[start] === '/') {
    const re = readRegex(s, start)
    if (re !== '') return re
  }
  let i = start
  while (i < s.length && !/[\s()]/.test(s[i]!)) i++
  return s.slice(start, i)
}

/** `/…/` with a closing slash, else ''. */
function readRegex(s: string, start: number): string {
  let i = start + 1
  while (i < s.length && s[i] !== '/') i += s[i] === '\\' ? 2 : 1
  if (i >= s.length || i === start + 1) return ''
  return s.slice(start, i + 1)
}

/** `[key]` / `[key:value]`, not `[[link]]` or `[text](url)`, else ''. */
function readBracket(s: string, start: number): string {
  if (s[start + 1] === '[') return ''
  const close = s.indexOf(']', start + 1)
  if (close < 0 || s[close + 1] === '(' || s[close + 1] === '[') return ''
  const body = s.slice(start + 1, close)
  if (body.trim() === '' || body.includes('[')) return ''
  return s.slice(start, close + 1)
}
