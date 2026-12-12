import { describe, expect, it, vi } from 'vitest'
import { createElectronWindowStub, installElectronWindowStub } from './electron-window-stub'

describe('electron window stub', () => {
  it('describes a plain, not maximized window', () => {
    const win = createElectronWindowStub().remote.getCurrentWindow() as { isMaximized(): boolean; isFocused(): boolean }
    expect(win.isMaximized()).toBe(false)
    expect(win.isFocused()).toBe(true)
  })

  it('warns once for a window call it cannot serve and returns undefined', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const win = createElectronWindowStub().remote.getCurrentWindow() as { setTitle(t: string): unknown }
    expect(win.setTitle('x')).toBeUndefined()
    win.setTitle('y')
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('setTitle'))).toHaveLength(1)
    warn.mockRestore()
  })

  it('does not replace an existing window.electron', () => {
    const existing = { remote: {} }
    ;(window as unknown as { electron?: unknown }).electron = existing
    installElectronWindowStub()
    expect((window as unknown as { electron: unknown }).electron).toBe(existing)
    delete (window as unknown as { electron?: unknown }).electron
    installElectronWindowStub()
    expect((window as unknown as { electron?: unknown }).electron).toBeDefined()
    delete (window as unknown as { electron?: unknown }).electron
  })
})
