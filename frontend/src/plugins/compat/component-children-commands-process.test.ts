/**
 * Three gaps real plugins hit (PDF++, Periodic Notes, Terminal):
 * - `MarkdownView.currentMode` is a Component, so `_children` exists and addChild works on it;
 * - `app.commands.removeCommand(id)` takes the command out of the CommandRegistry;
 * - the plugin sandbox's `process` is an EventEmitter (addListener/on/once/off/emit).
 */
import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { installObsidianGlobals } from './install-globals'
import { CommandRegistry } from './command-registry'
import { createCommandManager } from './shims/app-shim'

describe('MarkdownView.currentMode', () => {
  it('is a Component with an iterable _children that follows addChild/removeChild', () => {
    installObsidianGlobals()
    const obs = window.obsidian as Record<string, new (...a: unknown[]) => Record<string, unknown>>
    const EditView = obs['MarkdownEditView'] as unknown as new (v: unknown) => {
      _children: unknown[]
      addChild<T>(c: T): T
      removeChild<T>(c: T): T
    }
    const mode = new EditView({ app: null })
    expect(mode instanceof (obs['Component'] as unknown as new () => object)).toBe(true)
    expect([...mode._children]).toEqual([])
    const child = { load: vi.fn(), unload: vi.fn() }
    mode.addChild(child)
    expect(mode._children).toEqual([child])
    mode.removeChild(child)
    expect(mode._children).toEqual([])
    expect(child.unload).toHaveBeenCalledTimes(1)
  })
})

describe('app.commands.removeCommand', () => {
  it('removes the command from the registry', () => {
    const registry = new CommandRegistry()
    registry.addCommand('periodic-notes', { id: 'open-daily', name: 'Open daily', callback: () => {} })
    const manager = createCommandManager(registry)
    expect(manager.findCommand('periodic-notes:open-daily')).toBeDefined()
    manager.removeCommand('periodic-notes:open-daily')
    expect(manager.findCommand('periodic-notes:open-daily')).toBeUndefined()
  })
})

describe('sandbox process shim', () => {
  function loadProcess(): Record<string, (...a: unknown[]) => unknown> {
    const filePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'plugin-loader.ts')
    const source = readFileSync(filePath, 'utf-8')
    const tpl = source.match(/const wrappedBundle = `([\s\S]*?)`;\r?\n\s*const blob/)
    if (!tpl) throw new Error('wrappedBundle template not found')
    const rendered = new Function('pluginId', 'bundle', `return \`${tpl[1]}\`;`)('t', '') as string
    const start = rendered.indexOf("if (typeof process === 'undefined')")
    const end = rendered.indexOf('// Emscripten output')
    return new Function(`${rendered.slice(start, end)}\nreturn process;`)() as Record<string, (...a: unknown[]) => unknown>
  }

  it('registers, fires once-listeners once, and removes listeners', () => {
    const proc = loadProcess()
    const on = vi.fn()
    const once = vi.fn()
    expect(proc['addListener']!('exit', on)).toBe(proc)
    proc['once']!('exit', once)
    expect(proc['listenerCount']!('exit')).toBe(2)
    expect(proc['emit']!('exit', 1)).toBe(true)
    proc['emit']!('exit', 2)
    expect(on).toHaveBeenCalledTimes(2)
    expect(once).toHaveBeenCalledTimes(1)
    expect(once).toHaveBeenCalledWith(1)
    proc['removeListener']!('exit', on)
    expect(proc['emit']!('exit')).toBe(false)
  })
})

describe('scopeForPlugin scopedChildren', () => {
  it('runs the child method as the plugin even when called later, outside any plugin context', async () => {
    const { scopeForPlugin, getCurrentPluginId } = await import('./plugin-execution-context')
    const seen: Array<string | null> = []
    const ws = { leftRibbon: { addRibbonItemButton: () => { seen.push(getCurrentPluginId()) } } }
    const scoped = scopeForPlugin(ws, 'terminal', [], { leftRibbon: ['addRibbonItemButton'] })
    await Promise.resolve()
    scoped.leftRibbon.addRibbonItemButton()
    expect(seen).toEqual(['terminal'])
    expect(scoped.leftRibbon).toBe(scoped.leftRibbon)
  })
})
