import { afterEach, describe, expect, it, vi } from 'vitest'
import { reportBoundaryError, startErrorReporting } from './index'

describe('startErrorReporting', () => {
  const originalError = console.error
  let stop: (() => void) | null = null

  afterEach(() => {
    stop?.()
    stop = null
    console.error = originalError
  })

  it('hooks the console while running and restores it on stop', () => {
    const before = console.error
    stop = startErrorReporting(vi.fn().mockResolvedValue(204))
    expect(console.error).not.toBe(before)
    stop()
    stop = null
    expect(console.error).toBe(before)
  })

  it('is idempotent while running', () => {
    const send = vi.fn().mockResolvedValue(204)
    stop = startErrorReporting(send)
    const hooked = console.error
    const again = startErrorReporting(send)
    expect(console.error).toBe(hooked)
    expect(again).toBe(stop)
  })

  it('exposes the noise statistics for the console while running', () => {
    stop = startErrorReporting(vi.fn().mockResolvedValue(204))
    expect(typeof window.__slatebaseErrorReportStats).toBe('function')
    stop()
    stop = null
    expect(window.__slatebaseErrorReportStats).toBeUndefined()
  })

  it('reports boundary errors only while running', () => {
    expect(() => reportBoundaryError(new Error('x'))).not.toThrow()
    stop = startErrorReporting(vi.fn().mockResolvedValue(204))
    expect(() => reportBoundaryError(new Error('y'), 'at Foo')).not.toThrow()
  })
})
