import { beforeEach, describe, expect, it } from 'vitest'
import { findNoiseRule, getNoiseStats, resetNoiseStats } from './noise-rules'
import type { NoiseEnv, RawReport } from './types'

const up: NoiseEnv = { online: () => true, serverRestarting: () => false }
const offline: NoiseEnv = { online: () => false, serverRestarting: () => false }
const restarting: NoiseEnv = { online: () => true, serverRestarting: () => true }
const report = (over: Partial<RawReport>): RawReport => ({ kind: 'error', message: 'm', ...over })

describe('noise rules', () => {
  beforeEach(() => resetNoiseStats())

  it.each(['FILE_NOT_FOUND', 'VAULT_NOT_FOUND', 'NOT_FOUND', 'UNAUTHORIZED', 'FORBIDDEN', 'RATE_LIMITED', 'CHAT_RATE_LIMITED', 'ACCESS_DENIED'])(
    'drops expected API code %s',
    (code) => {
      expect(findNoiseRule(report({ code }), up)).toBe('api-expected-code')
    },
  )

  it('drops answers without JSON body and status 404/401/429', () => {
    expect(findNoiseRule(report({ message: 'Request failed with status 404' }), up)).toBe('api-expected-code')
    expect(findNoiseRule(report({ message: 'Request failed with status 429' }), up)).toBe('api-expected-code')
  })

  it('keeps real failures', () => {
    expect(findNoiseRule(report({ code: 'INTERNAL_ERROR' }), up)).toBeNull()
    expect(findNoiseRule(report({ code: 'VALIDATION_ERROR' }), up)).toBeNull()
    expect(findNoiseRule(report({ message: 'Request failed with status 500' }), up)).toBeNull()
    expect(findNoiseRule(report({ message: 'Request failed with status 4040' }), up)).toBeNull()
    expect(findNoiseRule(report({ message: 'Cannot read properties of undefined' }), up)).toBeNull()
  })

  it('drops aborted requests and ResizeObserver loops', () => {
    expect(findNoiseRule(report({ message: 'AbortError: The operation was aborted' }), up)).toBe('abort')
    expect(findNoiseRule(report({ message: 'ResizeObserver loop completed with undelivered notifications.' }), up)).toBe('resize-observer')
  })

  it('drops extension-only stacks and bare "Script error."', () => {
    expect(findNoiseRule(report({ stack: 'at f (chrome-extension://a/x.js:1:1)' }), up)).toBe('extension-or-foreign-script')
    expect(findNoiseRule(report({ message: 'Script error.' }), up)).toBe('extension-or-foreign-script')
    expect(findNoiseRule(report({ message: 'Script error.', stack: 'at f (https://h/a.js:1:1)' }), up)).toBeNull()
  })

  it('drops network failures only while offline or restarting', () => {
    const r = report({ message: 'TypeError: Failed to fetch' })
    expect(findNoiseRule(r, up)).toBeNull()
    expect(findNoiseRule(r, offline)).toBe('network-down')
    expect(findNoiseRule(r, restarting)).toBe('network-down')
  })

  it('drops realtime errors only while the connection is down', () => {
    const r = report({ message: 'EventSource connection error' })
    expect(findNoiseRule(r, up)).toBeNull()
    expect(findNoiseRule(r, restarting)).toBe('realtime-reconnect')
  })

  it('counts drops per rule', () => {
    findNoiseRule(report({ code: 'NOT_FOUND' }), up)
    findNoiseRule(report({ code: 'NOT_FOUND' }), up)
    expect(getNoiseStats()).toEqual({ 'api-expected-code': 2 })
  })
})
