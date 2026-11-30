/**
 * Keeps an OAuth authorization request across the login.
 *
 * An MCP client opens `/connect?client_id=…&redirect_uri=…` in the browser. The page needs a
 * signed-in user, and the login can reload the app, so the request is moved out of the URL into
 * `sessionStorage` (tab-local, gone with the tab, 10 minutes) and the address bar is cleaned. It
 * holds only the public request parameters, never a token. The server validates everything again
 * when the user decides, so tampering with the stored copy gains nothing.
 *
 * @module oauth/pendingConnect
 */
import type { AuthorizeParams } from './oauthApi'

export const CONNECT_PATH = '/connect'
export const PENDING_CONNECT_KEY = 'slatebase:pending-oauth-connect'
export const PENDING_CONNECT_TTL_MS = 10 * 60 * 1000

const REQUIRED = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method'] as const
const OPTIONAL = ['scope', 'state', 'resource'] as const
const MAX_VALUE_LENGTH = 2048

/** Picks the known parameters out of a query string; null if a required one is missing or oversized. */
export function parseConnectQuery(search: string): AuthorizeParams | null {
  const query = new URLSearchParams(search)
  const out: Record<string, string> = {}
  for (const key of REQUIRED) {
    const value = query.get(key)
    if (value === null || value === '' || value.length > MAX_VALUE_LENGTH) return null
    out[key] = value
  }
  for (const key of OPTIONAL) {
    const value = query.get(key)
    if (value !== null && value !== '' && value.length <= MAX_VALUE_LENGTH) out[key] = value
  }
  return out as unknown as AuthorizeParams
}

export function storePendingConnect(
  params: AuthorizeParams,
  now: number = Date.now(),
  storage: Pick<Storage, 'setItem'> = window.sessionStorage,
): void {
  try {
    storage.setItem(PENDING_CONNECT_KEY, JSON.stringify({ params, savedAt: now }))
  } catch {
    // Without storage the request cannot survive a login; the client simply has to start again.
  }
}

/** Reads the waiting request, or null if there is none, it expired, or it is malformed. */
export function readPendingConnect(
  now: number = Date.now(),
  storage: Pick<Storage, 'getItem' | 'removeItem'> = window.sessionStorage,
): AuthorizeParams | null {
  let raw: string | null
  try {
    raw = storage.getItem(PENDING_CONNECT_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const data = JSON.parse(raw) as { params?: unknown; savedAt?: unknown }
    if (typeof data.savedAt !== 'number' || now - data.savedAt > PENDING_CONNECT_TTL_MS || now < data.savedAt - 1000) {
      clearPendingConnect(storage)
      return null
    }
    if (typeof data.params !== 'object' || data.params === null) return null
    const query = new URLSearchParams(
      Object.entries(data.params as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'),
    )
    return parseConnectQuery(query.toString())
  } catch {
    clearPendingConnect(storage)
    return null
  }
}

export function clearPendingConnect(storage: Pick<Storage, 'removeItem'> = window.sessionStorage): void {
  try {
    storage.removeItem(PENDING_CONNECT_KEY)
  } catch {
    // ignore
  }
}

/**
 * Captures `/connect?…` from the address bar once, before the first render, and cleans the URL.
 * Anything else is ignored. An unusable request is dropped (the page then shows nothing to decide).
 */
export function captureConnectFromLocation(
  location: Pick<Location, 'pathname' | 'search'> = window.location,
  history: Pick<History, 'replaceState'> = window.history,
): void {
  if (location.pathname !== CONNECT_PATH) return
  const params = parseConnectQuery(location.search)
  if (params !== null) storePendingConnect(params)
  history.replaceState(null, '', '/')
}
