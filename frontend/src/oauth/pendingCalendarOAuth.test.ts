import { describe, it, expect, beforeEach } from 'vitest'
import {
  captureCalendarOAuthFromLocation, clearPendingCalendarOAuth, parseCalendarOAuthQuery, readPendingCalendarOAuth,
  storePendingCalendarOAuth, PENDING_CALENDAR_OAUTH_TTL_MS,
} from './pendingCalendarOAuth'

describe('pendingCalendarOAuth', () => {
  beforeEach(() => clearPendingCalendarOAuth())

  it('parses code, state and error and ignores empty or oversized values', () => {
    expect(parseCalendarOAuthQuery('?code=abc&state=xyz')).toEqual({ code: 'abc', state: 'xyz', error: null })
    expect(parseCalendarOAuthQuery('?error=access_denied&state=s')).toEqual({ code: null, state: 's', error: 'access_denied' })
    expect(parseCalendarOAuthQuery(`?code=${'x'.repeat(5000)}&state=`)).toEqual({ code: null, state: null, error: null })
  })

  it('captures only the callback path and cleans the address bar', () => {
    const calls: unknown[][] = []
    const history = { replaceState: (...args: unknown[]) => { calls.push(args) } }
    captureCalendarOAuthFromLocation({ pathname: '/other', search: '?code=a&state=b' }, history)
    expect(readPendingCalendarOAuth()).toBeNull()
    expect(calls).toHaveLength(0)

    captureCalendarOAuthFromLocation({ pathname: '/calendar-oauth/callback', search: '?code=a&state=b' }, history)
    expect(readPendingCalendarOAuth()).toEqual({ code: 'a', state: 'b', error: null })
    expect(calls).toEqual([[null, '', '/']])
  })

  it('drops a pending sign-in after ten minutes and can be cleared', () => {
    storePendingCalendarOAuth({ code: 'a', state: 'b', error: null }, 1000)
    expect(readPendingCalendarOAuth(1000 + PENDING_CALENDAR_OAUTH_TTL_MS - 1)).not.toBeNull()
    expect(readPendingCalendarOAuth(1000 + PENDING_CALENDAR_OAUTH_TTL_MS + 1)).toBeNull()
    expect(readPendingCalendarOAuth()).toBeNull()

    storePendingCalendarOAuth({ code: 'a', state: 'b', error: null })
    clearPendingCalendarOAuth()
    expect(readPendingCalendarOAuth()).toBeNull()
  })

  it('does not write to web storage', () => {
    storePendingCalendarOAuth({ code: 'a', state: 'b', error: null })
    expect(window.sessionStorage.length).toBe(0)
    expect(window.localStorage.length).toBe(0)
  })
})
