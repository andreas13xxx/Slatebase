import { describe, it, expect, vi } from 'vitest'
import { createBookmarksInternalPluginStub, createGraphInternalPluginStub, createSwitcherInternalPluginStub, ensureInstanceEvents } from './internal-plugin-stubs'
import { setActiveVaultShimRef } from './shims/vault-shim'
import type { IVaultShim } from './types'
import { favoritesStore } from '../../state/favoritesStore'

interface BookmarkItem { type: string; path?: string; subpath?: string; query?: string; title?: string }
interface BookmarksInstance {
  items: BookmarkItem[]
  on: (event: string, cb: () => void) => unknown
  addItem: (item: BookmarkItem) => void
  removeItem: (item: BookmarkItem) => void
  getBookmarks: () => BookmarkItem[]
  getItemTitle: (item: BookmarkItem) => string
}

type GraphViews = { localgraph: (leaf: unknown) => { engine: { constructor: { prototype: object } } }; graph: (leaf: unknown) => unknown }

describe('internal plugin stubs', () => {
  it('graph: localgraph() returns a view whose engine has a patchable prototype', () => {
    const views = createGraphInternalPluginStub()['views'] as GraphViews
    const view = views.localgraph({})
    const proto = view.engine.constructor.prototype as Record<string, unknown>
    expect(typeof proto['onNodeHover']).toBe('function')
    expect(typeof proto['onNodeUnhover']).toBe('function')
    expect(views.graph({})).toBeTruthy()
  })

  it('switcher: instance.QuickSwitcherModal is a class with an open() prototype method', () => {
    const instance = createSwitcherInternalPluginStub()['instance'] as { QuickSwitcherModal: { prototype: Record<string, unknown> } }
    expect(typeof instance.QuickSwitcherModal.prototype['open']).toBe('function')
  })

  it('bookmarks: instance has events and an empty item list', () => {
    const plugin = ensureInstanceEvents('bookmarks', createBookmarksInternalPluginStub() as { instance: { on: (e: string, cb: () => void) => unknown; items: unknown[] } })
    expect(typeof plugin.instance.on('changed', () => {})).toBe('object')
    expect(plugin.instance.items).toEqual([])
  })

  it('bookmarks: items, add/remove and the changed event follow the bookmark store', () => {
    setActiveVaultShimRef({ getRenderContext: () => ({ vaultId: 'bm-test' }) } as unknown as IVaultShim)
    try {
      const plugin = createBookmarksInternalPluginStub() as { enabled: boolean; instance: BookmarksInstance }
      const bm = plugin.instance
      let changes = 0
      bm.on('changed', () => { changes++ })
      bm.addItem({ type: 'file', path: 'Notes/a.md' })
      bm.addItem({ type: 'file', path: 'Notes/a.md', subpath: '#Intro' })
      bm.addItem({ type: 'search', query: 'tag:#x' })
      expect(changes).toBe(3)
      expect(plugin.enabled).toBe(true)
      expect(bm.getBookmarks().map((i) => bm.getItemTitle(i))).toEqual(['a', 'a#Intro', 'tag:#x'])
      expect(bm.items[1]).toMatchObject({ type: 'file', path: 'Notes/a.md', subpath: '#Intro' })
      bm.removeItem({ type: 'file', path: 'Notes/a.md', subpath: '#Intro' })
      expect(bm.getBookmarks()).toHaveLength(2)
      expect(changes).toBe(4)
    } finally {
      for (const e of favoritesStore.getForVault('bm-test')) favoritesStore.removeById('bm-test', e.id)
      setActiveVaultShimRef(null)
    }
  })

  it('bookmarks: without an open vault the list is empty and writes warn', () => {
    setActiveVaultShimRef(null)
    const bm = (createBookmarksInternalPluginStub() as { instance: BookmarksInstance }).instance
    expect(bm.items).toEqual([])
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    bm.addItem({ type: 'file', path: 'x.md' })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('ensureInstanceEvents: adds working on/trigger to an instance without them, once', () => {
    const plugin = ensureInstanceEvents('x', { instance: { options: {} } }) as { instance: { on: (e: string, cb: (v: number) => void) => unknown; trigger: (e: string, v: number) => void; options: object } }
    let got = 0
    plugin.instance.on('changed', (v) => { got = v })
    plugin.instance.trigger('changed', 7)
    expect(got).toBe(7)
    expect(Object.keys(plugin.instance)).toEqual(['options'])
  })
})
