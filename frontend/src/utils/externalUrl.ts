import { followObsidianUri } from '../deep-link/obsidianLinkBridge'

/**
 * Whether `url` is an absolute http(s) URL (case-insensitive, surrounding
 * whitespace ignored). Everything else (`javascript:`, `data:`, `vbscript:`,
 * relative vault paths, ...) is not safe to hand to `window.open`.
 */
export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim())
}

/**
 * Opens `url` in a new tab with `noopener,noreferrer`, but only when it is an
 * http(s) URL. An `obsidian://` link is not opened by the browser at all: the
 * app follows it itself (`followObsidianUri`: open the note, or ask before it
 * runs an action). Returns whether the URL was dealt with; callers decide what
 * to do with other values (route as internal link, or ignore).
 */
export function openExternalUrl(url: string): boolean {
  if (followObsidianUri(url)) return true
  if (!isHttpUrl(url)) return false
  window.open(url.trim(), '_blank', 'noopener,noreferrer')
  return true
}
