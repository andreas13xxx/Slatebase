import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render } from '@testing-library/react'
import { RealtimeProvider } from './RealtimeProvider'
import { CLIENT_ID } from '../api'
import type { SseEventData, UseEventSourceOptions } from '../state/useEventSource'

let emit: UseEventSourceOptions['onEvent'] = () => undefined

vi.mock('../state/useEventSource', () => ({
  useEventSource: (options: UseEventSourceOptions) => {
    emit = options.onEvent
  },
}))

const showToast = vi.fn()
vi.mock('./ToastNotification', () => ({
  showToast: (...args: unknown[]) => showToast(...args),
}))

function vaultChange(payload: Record<string, unknown>): SseEventData {
  return {
    type: 'vault:change',
    payload: { vaultId: 'v1', action: 'saved', path: 'a.md', userId: 'u1', username: 'alice', ...payload },
    timestamp: new Date().toISOString(),
  }
}

describe('RealtimeProvider vault:change', () => {
  const onVaultChange = vi.fn()

  beforeEach(() => {
    onVaultChange.mockClear()
    showToast.mockClear()
    render(
      <RealtimeProvider enabled handlers={{ onVaultChange }} getTicket={async () => ({ ticket: 't' })}>
        <div />
      </RealtimeProvider>,
    )
  })

  it('skips the echo of its own write', () => {
    emit('vault:change', vaultChange({ originId: CLIENT_ID }))
    expect(onVaultChange).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
  })

  it('handles a change made by another window of the same user', () => {
    emit('vault:change', vaultChange({ originId: 'other-window' }))
    expect(onVaultChange).toHaveBeenCalledTimes(1)
  })

  it('handles a change without an origin', () => {
    emit('vault:change', vaultChange({ originId: null }))
    expect(onVaultChange).toHaveBeenCalledTimes(1)
  })
})
