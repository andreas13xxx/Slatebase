/** Longest message kept (characters). */
export const MAX_MESSAGE_LENGTH = 1024
/** Longest stack kept (characters). */
export const MAX_STACK_LENGTH = 4096

const BEARER = /Bearer\s+[A-Za-z0-9._~+/=-]+/gi
const SECRET_PAIR = /\b(password|passwd|token|secret|csrf|authorization|api[_-]?key)(["']?\s*[=:]\s*)(["']?)[^\s"'&,;]+/gi
const LONG_HEX = /\b[0-9a-f]{32,}\b/gi
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g
const URL_IN_TEXT = /\b(?:https?|wss?):\/\/[^\s"'()<>]+/g
const RELATIVE_QUERY = /(\/[\w\-./%~]+)\?[^\s"'()<>]+/g
const NOTE_FILE = /[^\s"'()<>]*\.(?:md|canvas|base)\b/gi

/**
 * Removes what must never leave the browser: tokens, secrets, e-mail addresses, URL queries and
 * the names of notes. Applied to every message and stack before queueing.
 */
export function scrubText(text: string): string {
  return text
    .replace(BEARER, 'Bearer <token>')
    .replace(SECRET_PAIR, '$1$2$3<redacted>')
    .replace(URL_IN_TEXT, (url) => scrubUrl(url))
    .replace(RELATIVE_QUERY, '$1')
    .replace(NOTE_FILE, '<path>')
    .replace(EMAIL, '<email>')
    .replace(LONG_HEX, '<hex>')
}

/** Cuts a URL down to origin-less path: no query, no fragment, no note names. */
export function scrubUrl(url: string): string {
  let path: string
  try {
    path = new URL(url, 'http://localhost').pathname
  } catch {
    path = url.split(/[?#]/)[0] ?? ''
  }
  return path.replace(NOTE_FILE, '<path>')
}

/** Truncates text to `max` characters, marking the cut. */
export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}
