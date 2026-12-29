import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { RealtimeProvider } from './RealtimeProvider'
import { onWhatsAppUpdate } from '../state/whatsappBridge'
import type { SseEventData, UseEventSourceOptions } from '../state/useEventSource'

let emit: UseEventSourceOptions['onEvent'] = () => undefined

vi.mock('../state/useEventSource', () => ({
  useEventSource: (options: UseEventSourceOptions) => {
    emit = options.onEvent
  },
}))

const update = (payload: Record<string, unknown>): SseEventData => ({ type: 'whatsapp:update', payload, timestamp: new Date().toISOString() })

describe('RealtimeProvider whatsapp:update', () => {
  const listener = vi.fn()
  let off: () => void

  beforeEach(() => {
    listener.mockClear()
    off = onWhatsAppUpdate(listener)
    render(
      <RealtimeProvider enabled handlers={{}} getTicket={async () => ({ ticket: 't' })}>
        <div />
      </RealtimeProvider>,
    )
  })
  afterEach(() => off())

  it('passes a message update with its chat to the bridge', () => {
    emit('whatsapp:update', update({ kind: 'message', chatId: 'c@s.whatsapp.net' }))
    expect(listener).toHaveBeenCalledWith({ kind: 'message', chatId: 'c@s.whatsapp.net' })
  })

  it('passes a status update without a chat, and drops an unknown kind', () => {
    emit('whatsapp:update', update({ kind: 'status' }))
    expect(listener).toHaveBeenCalledWith({ kind: 'status' })
    listener.mockClear()
    emit('whatsapp:update', update({ kind: 'bogus' }))
    expect(listener).not.toHaveBeenCalled()
  })
})
