import { describe, expect, it, vi } from 'vitest'
import { isHttpUrl } from './safeRedirect'
import {
  CONNECT_PATH,
  PENDING_CONNECT_KEY,
  PENDING_CONNECT_TTL_MS,
  captureConnectFromLocation,
  clearPendingConnect,
  parseConnectQuery,
  readPendingConnect,
  storePendingConnect,
} from './pendingConnect'

const QUERY = new URLSearchParams({
  client_id: 'abc',
  redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
  response_type: 'code',
  code_challenge: 'x'.repeat(43),
  code_challenge_method: 'S256',
  scope: 'mcp:read mcp:write',
  state: 'st',
}).toString()

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v) },
    removeItem: (k: string) => { data.delete(k) },
    data,
  }
}

describe('parseConnectQuery', () => {
  it('keeps the known parameters and drops everything else', () => {
    const parsed = parseConnectQuery(`?${QUERY}&evil=1&__proto__=x`)
    expect(parsed).toMatchObject({ client_id: 'abc', response_type: 'code', code_challenge_method: 'S256', scope: 'mcp:read mcp:write', state: 'st' })
    expect(parsed).not.toHaveProperty('evil')
  })

  it('rejects a request with a missing, empty or oversized required parameter', () => {
    expect(parseConnectQuery('')).toBeNull()
    expect(parseConnectQuery(QUERY.replace('client_id=abc', 'client_id='))).toBeNull()
    expect(parseConnectQuery(QUERY.replace(/code_challenge_method=S256&?/, ''))).toBeNull()
    expect(parseConnectQuery(QUERY.replace('https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback', 'a'.repeat(3000)))).toBeNull()
  })
})

describe('pending request across the login', () => {
  it('survives within ten minutes and is gone after that', () => {
    const storage = memoryStorage()
    const params = parseConnectQuery(QUERY)!
    storePendingConnect(params, 1_000, storage)
    expect(readPendingConnect(1_000 + PENDING_CONNECT_TTL_MS - 1, storage)).toMatchObject({ client_id: 'abc' })
    expect(readPendingConnect(1_000 + PENDING_CONNECT_TTL_MS + 1, storage)).toBeNull()
    expect(storage.data.has(PENDING_CONNECT_KEY)).toBe(false)
  })

  it('re-validates what comes out of storage', () => {
    const storage = memoryStorage()
    storage.setItem(PENDING_CONNECT_KEY, JSON.stringify({ params: { client_id: 'abc' }, savedAt: Date.now() }))
    expect(readPendingConnect(Date.now(), storage)).toBeNull()
    storage.setItem(PENDING_CONNECT_KEY, 'not json')
    expect(readPendingConnect(Date.now(), storage)).toBeNull()
  })

  it('can be cleared', () => {
    const storage = memoryStorage()
    storePendingConnect(parseConnectQuery(QUERY)!, Date.now(), storage)
    clearPendingConnect(storage)
    expect(readPendingConnect(Date.now(), storage)).toBeNull()
  })
})

describe('captureConnectFromLocation', () => {
  it('stores a /connect request and cleans the address bar', () => {
    sessionStorage.clear()
    const history = { replaceState: vi.fn() }
    captureConnectFromLocation({ pathname: CONNECT_PATH, search: `?${QUERY}` }, history)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(readPendingConnect()).toMatchObject({ client_id: 'abc' })
    sessionStorage.clear()
  })

  it('ignores every other path and leaves the address alone', () => {
    sessionStorage.clear()
    const history = { replaceState: vi.fn() }
    captureConnectFromLocation({ pathname: '/', search: `?${QUERY}` }, history)
    expect(history.replaceState).not.toHaveBeenCalled()
    expect(readPendingConnect()).toBeNull()
  })

  it('drops an unusable request but still cleans the address bar', () => {
    sessionStorage.clear()
    const history = { replaceState: vi.fn() }
    captureConnectFromLocation({ pathname: CONNECT_PATH, search: '?client_id=abc' }, history)
    expect(history.replaceState).toHaveBeenCalledWith(null, '', '/')
    expect(readPendingConnect()).toBeNull()
  })
})

describe('isHttpUrl', () => {
  it('follows only http(s) addresses', () => {
    expect(isHttpUrl('https://claude.ai/api/mcp/auth_callback?code=1')).toBe(true)
    expect(isHttpUrl('http://localhost:3118/callback')).toBe(true)
    expect(isHttpUrl('javascript:alert(1)')).toBe(false)
    expect(isHttpUrl('data:text/html,hi')).toBe(false)
    expect(isHttpUrl('not a url')).toBe(false)
  })
})
