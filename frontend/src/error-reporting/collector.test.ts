import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installCollector, reportFromConsoleArgs, SELF_TAG, type CollectorHandle } from './collector'
import { resetNoiseStats } from './noise-rules'
import { ReportQueue } from './queue'
import type { NoiseEnv } from './types'

const env: NoiseEnv = { online: () => true, serverRestarting: () => false }

describe('installCollector', () => {
  let queue: ReportQueue
  let handle: CollectorHandle
  let origError: typeof console.error
  let origWarn: typeof console.warn
  let seenError: ReturnType<typeof vi.fn>
  let seenWarn: ReturnType<typeof vi.fn>

  beforeEach(() => {
    resetNoiseStats()
    origError = console.error
    origWarn = console.warn
    seenError = vi.fn()
    seenWarn = vi.fn()
    console.error = seenError as unknown as typeof console.error
    console.warn = seenWarn as unknown as typeof console.warn
    queue = new ReportQueue({ page: () => '/', now: () => Date.now() })
    handle = installCollector({ queue, env })
  })

  afterEach(() => {
    handle.uninstall()
    console.error = origError
    console.warn = origWarn
  })

  it('still calls the original console functions', () => {
    console.error('a')
    console.warn('b')
    expect(seenError).toHaveBeenCalledWith('a')
    expect(seenWarn).toHaveBeenCalledWith('b')
  })

  it('collects errors and warnings, never log/info/debug', () => {
    console.error('real error')
    console.warn('real warning')
    console.log('chatter')
    console.info('chatter')
    console.debug('chatter')
    const kinds = queue.drain().reports.map((r) => r.kind).sort()
    expect(kinds).toEqual(['error', 'warn'])
  })

  it('sieves expected API errors', () => {
    console.error('Load failed', { code: 'FILE_NOT_FOUND', message: 'File not found' })
    expect(queue.drain().reports).toHaveLength(0)
  })

  it('keeps unexpected API errors', () => {
    console.error('Save failed', { code: 'INTERNAL_ERROR', message: 'oops' })
    expect(queue.drain().reports).toHaveLength(1)
  })

  it('ignores its own messages', () => {
    console.warn(`${SELF_TAG} could not send`)
    expect(queue.drain().reports).toHaveLength(0)
  })

  it('collects unhandled rejections and window errors', () => {
    const rejection = new Event('unhandledrejection') as PromiseRejectionEvent
    Object.defineProperty(rejection, 'reason', { value: new Error('late failure') })
    window.dispatchEvent(rejection)
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }))
    const reports = queue.drain().reports
    expect(reports.map((r) => r.kind).sort()).toEqual(['error', 'rejection'])
  })

  it('restores the console on uninstall', () => {
    handle.uninstall()
    expect(console.error).toBe(seenError)
    expect(console.warn).toBe(seenWarn)
    handle = installCollector({ queue, env })
  })
})

describe('reportFromConsoleArgs', () => {
  it('takes stack from an Error and code from an API error', () => {
    const err = new Error('x')
    const report = reportFromConsoleArgs('error', ['ctx', err, { code: 'NOT_FOUND', message: 'n' }])
    expect(report.stack).toBe(err.stack)
    expect(report.code).toBe('NOT_FOUND')
    expect(report.message).toContain('ctx')
  })
})
