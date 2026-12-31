/** Longest message kept (characters). */
export const MAX_MESSAGE_LENGTH = 1024
/** Longest stack kept (characters). */
export const MAX_STACK_LENGTH = 4096

const BEARER = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi
const SECRET_PAIR = /\b(password|passwd|token|secret|csrf|authorization|api[_-]?key)(["']?\s*[=:]\s*)(["']?)[^\s"'&,;]+/gi
const LONG_HEX = /\b[0-9a-f]{32,}\b/gi
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'()<>]+/g
const QUERY_PART = /\?[^\s"'()<>]+/g
const PATH_CHAR = /[\w\-./%~]/
/**
 * Drops the query of a relative URL ("/api/x?token=1" becomes "/api/x"). Each `?` looks back a
 * bounded distance, so the cost stays linear (the former regex retried from every slash).
 */
function scrubRelativeQueries(text: string): string {
  return text.replace(QUERY_PART, (query: string, offset: number) => {
    let lo = offset
    while (lo > 0 && offset - lo < MAX_PATH_LOOKBACK && PATH_CHAR.test(text.charAt(lo - 1))) lo--
    const slash = text.slice(lo, offset).indexOf('/')
    const hasPath = slash !== -1 && slash < offset - lo - 1
    return hasPath ? '' : query
  })
}

const NOTE_EXTENSION = /\.(?:md|canvas|base)\b/gi
/** Characters that end a path when walking back from the extension. */
const PATH_STOP = new Set(['"', "'", '(', ')', '<', '>', ':', '\n'])
/** Longest path (characters) looked at before an extension; keeps the scan linear. */
const MAX_PATH_LOOKBACK = 256

/**
 * Replaces note paths (`.md`, `.canvas`, `.base`) with `<path>`.
 * It finds each extension and walks back a bounded distance, so the cost grows linearly with the
 * input (a regex for "paths with spaces" backtracked quadratically on 60 KB of `a/a/a/...`).
 * A path with a slash may hold spaces after its first segment ("Projects/Meeting notes 2024.md").
 * shortcut: a space in the FIRST segment ("My notes/a.md") leaves the word before it, and a bare
 * "My note.md" leaves everything but its last word; upgrade if reports show such names.
 */
function scrubNotePaths(text: string): string {
  let out = ''
  let cursor = 0
  NOTE_EXTENSION.lastIndex = 0
  for (let m = NOTE_EXTENSION.exec(text); m !== null; m = NOTE_EXTENSION.exec(text)) {
    const extStart = m.index
    if (extStart < cursor) continue
    let lo = extStart
    while (lo > cursor && extStart - lo < MAX_PATH_LOOKBACK && !PATH_STOP.has(text.charAt(lo - 1))) lo--
    const region = text.slice(lo, extStart)
    let sep = -1
    for (let i = 0; i < region.length; i++) {
      const c = region.charAt(i)
      if (c === '/' || c === '\\') { sep = i; break }
    }
    let from = 0
    const scanTo = sep === -1 ? region.length : sep
    for (let i = scanTo - 1; i >= 0; i--) {
      if (/\s/.test(region.charAt(i))) { from = i + 1; break }
    }
    out += text.slice(cursor, lo + from) + '<path>'
    cursor = extStart + m[0].length
  }
  return out + text.slice(cursor)
}

/**
 * Second scrubbing layer: the browser already scrubs, but the server never trusts it.
 * Removes tokens, secrets, e-mail addresses, URL queries and note names.
 */
export function scrubText(text: string): string {
  return scrubNotePaths(scrubRelativeQueries(text
    .replace(BEARER, 'Bearer <token>')
    .replace(SECRET_PAIR, '$1$2$3<redacted>')
    .replace(URL_IN_TEXT, (url) => scrubUrl(url))))
    .replace(EMAIL, '<email>')
    .replace(LONG_HEX, '<hex>')
}

/** Reduces a URL to its path (no origin, query or fragment, no note names). */
export function scrubUrl(url: string): string {
  let path: string
  try {
    path = new URL(url, 'http://localhost').pathname
  } catch {
    path = url.split(/[?#]/)[0] ?? ''
  }
  return scrubNotePaths(path)
}

/** Scrubs and truncates a string. */
export function cleanText(text: string, max: number): string {
  const scrubbed = scrubText(text)
  return scrubbed.length <= max ? scrubbed : `${scrubbed.slice(0, max)}…`
}
