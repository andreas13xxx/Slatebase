import { describe, it, expect, beforeEach } from 'vitest'
import {
  captureMailOAuthFromLocation, clearPendingMailOAuth, parseMailOAuthQuery, readPendingMailOAuth,
  storePendingMailOAuth, PENDING_MAIL_OAUTH_TTL_MS,
} from './pendingMailOAuth'

describe('pendingMailOAuth', () => {
  beforeEach(() => window.sessionStorage.clear())

  it('parses code, state and error and ignores empty or oversized values', () => {
    expect(parseMailOAuthQuery('?code=abc&state=xyz')).toEqual({ code: 'abc', state: 'xyz', error: null })
    expect(parseMailOAuthQuery('?error=access_denied&state=s')).toEqual({ code: null, state: 's', error: 'access_denied' })
    expect(parseMailOAuthQuery(`?code=${'x'.repeat(5000)}&state=`)).toEqual({ code: null, state: null, error: null })
  })

  it('captures only the callback path and cleans the address bar', () => {
    const calls: unknown[][] = []
    const history = { replaceState: (...args: unknown[]) => { calls.push(args) } }
    captureMailOAuthFromLocation({ pathname: '/other', search: '?code=a&state=b' }, history)
    expect(readPendingMailOAuth()).toBeNull()
    expect(calls).toHaveLength(0)

    captureMailOAuthFromLocation({ pathname: '/mail-oauth/callback', search: '?code=a&state=b' }, history)
    expect(readPendingMailOAuth()).toEqual({ code: 'a', state: 'b', error: null })
    expect(calls).toEqual([[null, '', '/']])
  })

  it('drops a pending sign-in after ten minutes and can be cleared', () => {
    storePendingMailOAuth({ code: 'a', state: 'b', error: null }, 1000)
    expect(readPendingMailOAuth(1000 + PENDING_MAIL_OAUTH_TTL_MS - 1)).not.toBeNull()
    expect(readPendingMailOAuth(1000 + PENDING_MAIL_OAUTH_TTL_MS + 1)).toBeNull()
    expect(readPendingMailOAuth()).toBeNull()

    storePendingMailOAuth({ code: 'a', state: 'b', error: null })
    clearPendingMailOAuth()
    expect(readPendingMailOAuth()).toBeNull()
  })

  it('ignores corrupt storage', () => {
    window.sessionStorage.setItem('slatebase:pending-mail-oauth', '{not json')
    expect(readPendingMailOAuth()).toBeNull()
  })
})
