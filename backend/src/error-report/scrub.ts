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
// A note path may hold spaces after the first slash ("Projects/Meeting notes 2024.md").
// shortcut: a space in the FIRST segment ("My notes/a.md") still leaves the word before it, and a
// bare "My note.md" keeps only its last word hidden; upgrade if reports show such names.
const NOTE_FILE = /[^\s"'()<>:\\/]+(?:[\\/][^"'()<>:\\/\n]+)*?[\\/][^"'()<>:\\/\n]*?\.(?:md|canvas|base)\b|[^\s"'()<>]*\.(?:md|canvas|base)\b/gi

/**
 * Second scrubbing layer: the browser already scrubs, but the server never trusts it.
 * Removes tokens, secrets, e-mail addresses, URL queries and note names.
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

/** Reduces a URL to its path (no origin, query or fragment, no note names). */
export function scrubUrl(url: string): string {
  let path: string
  try {
    path = new URL(url, 'http://localhost').pathname
  } catch {
    path = url.split(/[?#]/)[0] ?? ''
  }
  return path.replace(NOTE_FILE, '<path>')
}

/** Scrubs and truncates a string. */
export function cleanText(text: string, max: number): string {
  const scrubbed = scrubText(text)
  return scrubbed.length <= max ? scrubbed : `${scrubbed.slice(0, max)}…`
}
