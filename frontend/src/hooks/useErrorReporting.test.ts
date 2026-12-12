import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useErrorReporting } from './useErrorReporting'

describe('useErrorReporting', () => {
  const original = console.error

  afterEach(() => {
    console.error = original
  })

  it('does not hook the console while disabled', () => {
    renderHook(() => useErrorReporting(false, vi.fn()))
    expect(console.error).toBe(original)
  })

  it('hooks the console while enabled and restores it on unmount', () => {
    const { unmount } = renderHook(() => useErrorReporting(true, vi.fn()))
    expect(console.error).not.toBe(original)
    unmount()
    expect(console.error).toBe(original)
  })

  it('stops when the feature is switched off', () => {
    const { rerender } = renderHook(({ on }) => useErrorReporting(on, vi.fn()), { initialProps: { on: true } })
    expect(console.error).not.toBe(original)
    rerender({ on: false })
    expect(console.error).toBe(original)
  })
})
