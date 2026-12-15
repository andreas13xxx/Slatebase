import { describe, it, expect, vi, afterEach } from 'vitest'
import { registerDialogHost, showPromptDialog, showConfirmDialog, hasDialogHost, type DialogRequest } from './dialogBridge'

describe('dialogBridge', () => {
  afterEach(() => vi.restoreAllMocks())

  it('falls back to the native dialogs without a host', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('abc')
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    expect(hasDialogHost()).toBe(false)
    expect(await showPromptDialog({ title: 'T' })).toBe('abc')
    expect(await showConfirmDialog({ message: 'M' })).toBe(true)
  })

  it('hands requests to the host and resolves with its answer', async () => {
    const seen: DialogRequest[] = []
    const unregister = registerDialogHost((r) => {
      seen.push(r)
      if (r.kind === 'confirm') r.resolve(false)
      if (r.kind === 'prompt') r.resolve('typed')
    })
    expect(await showConfirmDialog({ message: 'M' })).toBe(false)
    expect(await showPromptDialog({ title: 'T' })).toBe('typed')
    expect(seen.map((r) => r.kind)).toEqual(['confirm', 'prompt'])
    unregister()
    expect(hasDialogHost()).toBe(false)
  })
})
