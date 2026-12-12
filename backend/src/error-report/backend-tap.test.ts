import { describe, expect, it, vi } from 'vitest'
import { createBackendTap, isExpectedIssue } from './backend-tap.js'
import type { IErrorReportService } from './types.js'

function setup(enabled: () => boolean = () => true) {
  const recordBackend = vi.fn()
  const tap = createBackendTap({ recordBackend } as unknown as IErrorReportService, enabled)
  return { tap, recordBackend }
}

describe('createBackendTap', () => {
  it('mirrors errors while the feature is on', () => {
    const { tap, recordBackend } = setup()
    tap('error', 'Save failed', { vaultId: 'v' })
    expect(recordBackend).toHaveBeenCalledWith('error', 'Save failed', { vaultId: 'v' })
  })

  it('ignores everything while the feature is off', () => {
    const { tap, recordBackend } = setup(() => false)
    tap('error', 'Save failed')
    expect(recordBackend).not.toHaveBeenCalled()
  })

  it('ignores warnings (the allow list is empty)', () => {
    const { tap, recordBackend } = setup()
    tap('warn', 'Rate limit would block')
    expect(recordBackend).not.toHaveBeenCalled()
  })

  it('survives a feature service that does not exist yet', () => {
    const { tap, recordBackend } = setup(() => { throw new ReferenceError('not initialised') })
    expect(() => tap('error', 'early')).not.toThrow()
    expect(recordBackend).not.toHaveBeenCalled()
  })

  it('skips expected situations and its own messages', () => {
    const { tap, recordBackend } = setup()
    tap('error', 'Request failed', { status: 404 })
    tap('error', 'Request failed', { code: 'VAULT_NOT_FOUND' })
    tap('error', 'Storing error reports failed', { error: 'x' })
    expect(recordBackend).not.toHaveBeenCalled()
  })
})

describe('isExpectedIssue', () => {
  it('treats 4xx and expected codes as expected, 5xx and unknown codes as real', () => {
    expect(isExpectedIssue('x', { statusCode: 429 })).toBe(true)
    expect(isExpectedIssue('x', { code: 'VALIDATION_ERROR' })).toBe(true)
    expect(isExpectedIssue('x', { status: 500 })).toBe(false)
    expect(isExpectedIssue('x', { code: 'INTERNAL_ERROR' })).toBe(false)
    expect(isExpectedIssue('x')).toBe(false)
  })
})
