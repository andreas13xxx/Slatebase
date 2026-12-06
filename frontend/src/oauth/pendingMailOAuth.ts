/**
 * Keeps a mail-account sign-in across the page load the provider's redirect causes.
 *
 * Google/Microsoft send the browser back to `/mail-oauth/callback?code=…&state=…`. The page
 * needs the signed-in app, so the two values are moved out of the address bar into
 * `sessionStorage` (tab-local, 10 minutes) before the first render. `state` is single-use on the
 * server and bound to the user who started it; the code alone is useless without the server's
 * PKCE verifier.
 *
 * @module oauth/pendingMailOAuth
 */

export const MAIL_OAUTH_CALLBACK_PATH = '/mail-oauth/callback'
export const PENDING_MAIL_OAUTH_KEY = 'slatebase:pending-mail-oauth'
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

export function storePendingMailOAuth(
  pending: PendingMailOAuth,
  now: number = Date.now(),
  storage: Pick<Storage, 'setItem'> = window.sessionStorage,
): void {
  try {
    storage.setItem(PENDING_MAIL_OAUTH_KEY, JSON.stringify({ pending, savedAt: now }))
  } catch {
    // Without storage the sign-in cannot survive the reload; the user starts it again.
  }
}

export function clearPendingMailOAuth(storage: Pick<Storage, 'removeItem'> = window.sessionStorage): void {
  try {
    storage.removeItem(PENDING_MAIL_OAUTH_KEY)
  } catch {
    // ignore
  }
}

/** Reads the waiting sign-in, or null if there is none, it expired, or it is malformed. */
export function readPendingMailOAuth(
  now: number = Date.now(),
  storage: Pick<Storage, 'getItem' | 'removeItem'> = window.sessionStorage,
): PendingMailOAuth | null {
  let raw: string | null
  try {
    raw = storage.getItem(PENDING_MAIL_OAUTH_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const data = JSON.parse(raw) as { pending?: Partial<Record<keyof PendingMailOAuth, unknown>>; savedAt?: unknown }
    if (typeof data.savedAt !== 'number' || now - data.savedAt > PENDING_MAIL_OAUTH_TTL_MS || now < data.savedAt - 1000) {
      clearPendingMailOAuth(storage)
      return null
    }
    const str = (v: unknown): string | null => (typeof v === 'string' && v.length <= MAX_LENGTH ? v : null)
    const pending = { code: str(data.pending?.code), state: str(data.pending?.state), error: str(data.pending?.error) }
    return pending.code === null && pending.state === null && pending.error === null ? null : pending
  } catch {
    clearPendingMailOAuth(storage)
    return null
  }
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
