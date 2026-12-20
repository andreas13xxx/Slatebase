import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ClipboardManager, inlineTitleElFor } from './markdown-view-members'
import { resetLogDedup } from './log'

describe('inlineTitleElFor', () => {
  beforeEach(() => resetLogDedup())

  it('returns one detached .inline-title element per view while no editor shows the note', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const view = { file: { path: 'a.md' } }
    const el = inlineTitleElFor(view)
    expect(el).toBeInstanceOf(HTMLElement)
    expect(el.classList.contains('inline-title')).toBe(true)
    expect(el.parentElement).toBeNull()
    expect(inlineTitleElFor(view)).toBe(el)
    expect(inlineTitleElFor({ file: null })).not.toBe(el)
    expect(debug).toHaveBeenCalledTimes(1)
    debug.mockRestore()
  })
})

describe('ClipboardManager', () => {
  beforeEach(() => resetLogDedup())

  it('keeps info and app, and exposes patchable prototype methods', () => {
    const info = { app: { id: 'app' } }
    const manager = new ClipboardManager(info)
    expect(manager.info).toBe(info)
    expect(manager.app).toBe(info.app)
    const proto = Object.getPrototypeOf(manager) as Record<string, unknown>
    for (const name of ['handleDragOver', 'handleDrop', 'handlePaste', 'insertFiles']) {
      expect(typeof proto[name]).toBe('function')
    }
  })

  it('warns when a method is called directly', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const manager = new ClipboardManager(null)
    expect(manager.handleDrop({})).toBe(false)
    await manager.insertFiles([])
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})
