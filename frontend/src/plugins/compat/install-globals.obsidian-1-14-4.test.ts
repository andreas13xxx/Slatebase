import { describe, it, expect, vi } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { Menu } from './menu'
import { WorkspaceShim } from './shims/workspace-shim'

installObsidianGlobals()
type Ctor = new (...a: unknown[]) => Record<string, unknown>
const g = (n: string): Ctor => (window.obsidian as unknown as Record<string, Ctor>)[n]!

describe('obsidian.d.ts 1.14.4 gaps', () => {
  it('TExternalFile extends TFile and has getRealPath()', () => {
    const f = new (g('TExternalFile'))() as { path: string; getRealPath(): string }
    f.path = 'x/y.txt'
    expect(f instanceof (g('TFile') as never)).toBe(true)
    expect(f.getRealPath()).toBe('x/y.txt')
  })

  it('Modal.onHistoryBack closes by default and is overridable', () => {
    const Modal = g('Modal')
    const m = new Modal({}) as { close(): void; onHistoryBack(): void }
    const close = vi.spyOn(m, 'close')
    m.onHistoryBack()
    expect(close).toHaveBeenCalled()
    class Own extends (Modal as never as new (a: unknown) => { onHistoryBack(): void }) {
      called = false
      onHistoryBack() { this.called = true }
    }
    const o = new Own({})
    o.onHistoryBack()
    expect(o.called).toBe(true)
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

  it('ensureSideLeaf maps primary->left and secondary->right', async () => {
    const ws = new WorkspaceShim()
    vi.spyOn(ws, 'getLeavesOfType').mockReturnValue([])
    const left = vi.spyOn(ws, 'getLeftLeaf').mockReturnValue({ setViewState: async () => {} } as never)
    const right = vi.spyOn(ws, 'getRightLeaf').mockReturnValue({ setViewState: async () => {} } as never)
    vi.spyOn(ws, 'revealLeaf').mockImplementation(() => {})
    await ws.ensureSideLeaf('v', 'primary')
    expect(left).toHaveBeenCalledTimes(1)
    await ws.ensureSideLeaf('v', 'secondary')
    expect(right).toHaveBeenCalledTimes(1)
  })
})
