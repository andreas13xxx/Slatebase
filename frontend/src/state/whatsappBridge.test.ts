import { describe, expect, it, vi } from 'vitest'
import { dispatchWhatsAppUpdate, onWhatsAppUpdate } from './whatsappBridge'

describe('whatsappBridge', () => {
  it('passes an update to every subscriber until it unsubscribes', () => {
    const a = vi.fn()
    const b = vi.fn()
    const offA = onWhatsAppUpdate(a)
    onWhatsAppUpdate(b)()
    dispatchWhatsAppUpdate({ kind: 'message', chatId: 'c@s.whatsapp.net' })
    offA()
    dispatchWhatsAppUpdate({ kind: 'status' })
    expect(a).toHaveBeenCalledTimes(1)
    expect(a).toHaveBeenCalledWith({ kind: 'message', chatId: 'c@s.whatsapp.net' })
    expect(b).not.toHaveBeenCalled()
  })
})
