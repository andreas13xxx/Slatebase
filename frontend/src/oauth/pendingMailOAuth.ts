/**
 * Keeps a mail-account sign-in across the page load the provider's redirect causes.
 *
 * Google/Microsoft send the browser back to `/mail-oauth/callback?code=…&state=…`. The page
 * needs the signed-in app, so the two values are moved out of the address bar into
 * module memory (10 minutes) before the first render. It is deliberately not written to
 * web storage: the one-time code stays out of anything that outlives the page. `state` is single-use on the
 * server and bound to the user who started it; the code alone is useless without the server's
 * PKCE verifier.
 *
 * @module oauth/pendingMailOAuth
 */

export const MAIL_OAUTH_CALLBACK_PATH = '/mail-oauth/callback'
export const PENDING_MAIL_OAUTH_TTL_MS = 10 * 60 * 1000
const MAX_LENGTH = 4096

export interface PendingMailOAuth {
  /** Absent when the provider reported an error (for example the user pressed "cancel"). */
  code: string | null
  state: string | null
  /** The provider's short error identifier, if any. */
  error: string | null
}

/** Picks the known parameters out of a query string. */
export function parseMailOAuthQuery(search: string): PendingMailOAuth {
  const query = new URLSearchParams(search)
  const pick = (key: string): string | null => {
    const value = query.get(key)
    return value !== null && value !== '' && value.length <= MAX_LENGTH ? value : null
  }
  return { code: pick('code'), state: pick('state'), error: pick('error') }
}

let waiting: { pending: PendingMailOAuth; savedAt: number } | null = null

export function storePendingMailOAuth(pending: PendingMailOAuth, now: number = Date.now()): void {
  waiting = { pending, savedAt: now }
}

export function clearPendingMailOAuth(): void {
  waiting = null
}

/** Reads the waiting sign-in, or null if there is none or it expired. */
export function readPendingMailOAuth(now: number = Date.now()): PendingMailOAuth | null {
  if (waiting === null) return null
  if (now - waiting.savedAt > PENDING_MAIL_OAUTH_TTL_MS || now < waiting.savedAt - 1000) {
    waiting = null
    return null
  }
  const { code, state, error } = waiting.pending
  return code === null && state === null && error === null ? null : waiting.pending
}

/** Captures `/mail-oauth/callback?…` once, before the first render, and cleans the address bar. */
export function captureMailOAuthFromLocation(
  location: Pick<Location, 'pathname' | 'search'> = window.location,
  history: Pick<History, 'replaceState'> = window.history,
): void {
  if (location.pathname !== MAIL_OAUTH_CALLBACK_PATH) return
  storePendingMailOAuth(parseMailOAuthQuery(location.search))
  history.replaceState(null, '', '/')
}
