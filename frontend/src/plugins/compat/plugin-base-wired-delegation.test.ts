/**
 * A plugin subclass may override addCommand() and reach the real registration through
 * `super.addCommand()` (Operon does). The base methods therefore delegate to the implementation
 * PluginProvider stores in `__slatebaseWired`, instead of warning that the plugin was created
 * outside PluginProvider.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { findFileViewMatch, registerExtensionsForPlugin, unregisterExtensionsForPlugin, unregisterAllFileViewMatchersForPlugin } from './file-view-registry'

type PluginCtor = new (app: unknown, manifest: unknown) => {
  addCommand(cmd: { id: string }): unknown
  registerExtensions(exts: string[], viewType: string): void
}

describe('Plugin base delegation to wired implementations', () => {
  let Plugin: PluginCtor
  beforeEach(() => {
    installObsidianGlobals()
    Plugin = (window as unknown as { obsidian: { Plugin: PluginCtor } }).obsidian.Plugin
  })

  it('super.addCommand() from a subclass override reaches the wired registration', () => {
    const wiredAdd = vi.fn((cmd: { id: string }) => ({ ...cmd, registered: true }))
    class Sub extends Plugin {
      addCommand(cmd: { id: string }): unknown { return super.addCommand(cmd) }
    }
    const instance = new Sub({}, { id: 'sub' })
    Object.defineProperty(instance, '__slatebaseWired', { value: { addCommand: wiredAdd } })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(instance.addCommand({ id: 'x' })).toEqual({ id: 'x', registered: true })
    expect(wiredAdd).toHaveBeenCalledTimes(1)
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('still warns when the plugin was built without the loader', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    new Plugin({}, { id: 'bare' }).addCommand({ id: 'x' })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('extension file view matchers', () => {
  it('report the real view type, not the internal registry key', () => {
    registerExtensionsForPlugin(['table'], 'my-table-view', 'p1')
    expect(findFileViewMatch('a/b.table', '')?.viewType).toBe('my-table-view')
    unregisterExtensionsForPlugin('p1')
    unregisterAllFileViewMatchersForPlugin('p1')
    expect(findFileViewMatch('a/b.table', '')).toBeNull()
  })
})
