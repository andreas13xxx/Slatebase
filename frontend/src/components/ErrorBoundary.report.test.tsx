import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ErrorBoundary } from './ErrorBoundary'
import { startErrorReporting } from '../error-reporting'

function Boom(): never {
  throw new Error('render exploded')
}

describe('ErrorBoundary reporting', () => {
  let stop: (() => void) | null = null
  afterEach(() => {
    stop?.()
    stop = null
    vi.restoreAllMocks()
  })

  it('reports a render error to the error reporting while it runs, and still shows the fallback', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const send = vi.fn().mockResolvedValue(204)
    stop = startErrorReporting(send)
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toBeTruthy()

    window.dispatchEvent(new Event('pagehide'))
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    const batch = send.mock.calls[0]?.[0] as { reports: Array<{ kind: string; message: string }> }
    expect(batch.reports.some((r) => r.kind === 'boundary' && r.message.includes('render exploded'))).toBe(true)
  })

  it('works without error reporting', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toBeTruthy()
  })
})
