import { describe, it, expect, vi } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { Menu } from './menu'
import { WorkspaceShim } from './shims/workspace-shim'

installObsidianGlobals()
type Ctor = new (...a: unknown[]) => Record<string, unknown>
const g = (n: string): Ctor => (window.obsidian as unknown as Record<string, Ctor>)[n]!

describe('obsidian.d.ts 1.14.4 gaps', () => {
  it('TExternalFile extends TFile; getRealPath() is an honest stub returning an empty string', () => {
    const f = new (g('TExternalFile'))() as { path: string; getRealPath(): string }
    f.path = 'x/y.txt'
    expect(f instanceof (g('TFile') as never)).toBe(true)
    expect(f.getRealPath()).toBe('')
  })

  it('Modal.onHistoryBack closes by default', () => {
    const m = new (g('Modal'))({}) as { close(): void; onHistoryBack(): void }
    const close = vi.spyOn(m, 'close')
    m.onHistoryBack()
    expect(close).toHaveBeenCalled()
  })

  it('Menu.onHistoryBack closes the menu', () => {
    const menu = new Menu()
    const close = vi.spyOn(menu, 'close')
    menu.onHistoryBack()
    expect(close).toHaveBeenCalled()
  })

  it('PopoverSuggest.onHistoryBack closes the popover', () => {
    const p = new (g('PopoverSuggest'))({}) as { close(): void; onHistoryBack(): void }
    const close = vi.spyOn(p, 'close')
    p.onHistoryBack()
    expect(close).toHaveBeenCalled()
  })

  it('PopoverSuggest scope starts with an Escape handler in scope.keys that plugins can replace', () => {
    const p = new (g('PopoverSuggest'))({}) as { close(): void; scope: { keys: Array<{ key: string | null; func: () => unknown }> } }
    const escape = p.scope.keys.find((k) => k.key === 'Escape')
    expect(escape).toBeDefined()
    const close = vi.spyOn(p, 'close')
    escape!.func()
    expect(close).toHaveBeenCalled()
  })

  it('PopoverSuggest default Escape handler consumes the key', () => {
    const p = new (g('PopoverSuggest'))({}) as { scope: { handleKey(e: KeyboardEvent): boolean } }
    expect(p.scope.handleKey(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true)
  })

  describe('ensureSideLeaf side mapping', () => {
    function setup(existing: unknown[] = []) {
      const ws = new WorkspaceShim()
      vi.spyOn(ws, 'getLeavesOfType').mockReturnValue(existing as never)
      const left = vi.spyOn(ws, 'getLeftLeaf').mockReturnValue({ setViewState: async () => {} } as never)
      const right = vi.spyOn(ws, 'getRightLeaf').mockReturnValue({ setViewState: async () => {} } as never)
      vi.spyOn(ws, 'revealLeaf').mockImplementation(() => {})
      return { ws, left, right }
    }

    it.each(['left', 'primary'] as const)('%s creates the leaf in the left sidebar', async (side) => {
      const { ws, left, right } = setup()
      await ws.ensureSideLeaf('v', side)
      expect(left).toHaveBeenCalledTimes(1)
      expect(right).not.toHaveBeenCalled()
    })

    it.each(['right', 'secondary'] as const)('%s creates the leaf in the right sidebar', async (side) => {
      const { ws, left, right } = setup()
      await ws.ensureSideLeaf('v', side)
      expect(right).toHaveBeenCalledTimes(1)
      expect(left).not.toHaveBeenCalled()
    })

    it.each([
      ['primary', 'left-sidebar'],
      ['left', 'left-sidebar'],
      ['secondary', 'right-sidebar'],
      ['right', 'right-sidebar'],
    ] as const)('%s reuses an existing leaf in %s', async (side, location) => {
      const leaf = { location }
      const { ws, left, right } = setup([leaf])
      expect(await ws.ensureSideLeaf('v', side)).toBe(leaf)
      expect(left).not.toHaveBeenCalled()
      expect(right).not.toHaveBeenCalled()
    })
  })
})
