import { describe, it, expect, afterEach } from 'vitest'
import { findTabHeaderEl, findTabTitleEl, findTabIconEl } from './tab-header-dom'
import { ViewRegistry, WorkspaceLeaf, WorkspaceTabs } from './view-registry'

function mountTab(path: string, active = false): HTMLElement {
  const tab = document.createElement('div')
  tab.className = `tab-bar-tab${active ? ' tab-bar-tab--active' : ''}`
  tab.setAttribute('aria-label', path)
  tab.innerHTML = '<span class="tab-bar-tab-icon"></span><span class="tab-bar-tab-label"></span>'
  document.body.appendChild(tab)
  return tab
}

describe('tab-header-dom', () => {
  afterEach(() => { document.body.innerHTML = '' })

  it('finds the tab by path and prefers the active one', () => {
    mountTab('a.md')
    const active = mountTab('a.md', true)
    expect(findTabHeaderEl('a.md')).toBe(active)
    expect(findTabHeaderEl('missing.md')).toBeNull()
    expect(findTabHeaderEl(null)).toBeNull()
  })

  it('finds title and icon inside a tab', () => {
    const tab = mountTab('a.md')
    expect(findTabTitleEl(tab)).toBe(tab.querySelector('.tab-bar-tab-label'))
    expect(findTabIconEl(tab)).toBe(tab.querySelector('.tab-bar-tab-icon'))
  })

  it('leaf.tabHeaderEl returns the real tab for a plugin view and a placeholder otherwise', () => {
    const registry = new ViewRegistry()
    const leaf = new WorkspaceLeaf({}, registry, 'main')
    leaf.view = { getViewType: () => 'my-view' } as unknown as WorkspaceLeaf['view']
    const placeholder = leaf.tabHeaderEl
    expect(placeholder).toBeInstanceOf(HTMLElement)
    expect(placeholder.isConnected).toBe(false)

    const tab = mountTab('__view::my-view', true)
    expect(leaf.tabHeaderEl).toBe(tab)
    expect(leaf.tabHeaderInnerTitleEl).toBe(tab.querySelector('.tab-bar-tab-label'))
    expect(leaf.tabHeaderInnerIconEl).toBe(tab.querySelector('.tab-bar-tab-icon'))
  })
})

describe('resizeHandleEl', () => {
  afterEach(() => { document.body.innerHTML = '' })

  function mountSplit(): { a: HTMLElement; b: HTMLElement; handle: HTMLElement } {
    document.body.innerHTML = `<div class="pane-split" data-split-id="s1">
      <div class="pane-split-cell"><div data-pane-id="a"></div></div>
      <div class="pane-split-handle"></div>
      <div class="pane-split-cell"><div data-pane-id="b"></div></div></div>`
    return {
      a: document.querySelector('[data-pane-id="a"]')!,
      b: document.querySelector('[data-pane-id="b"]')!,
      handle: document.querySelector('.pane-split-handle')!,
    }
  }

  it('finds the divider after the first cell and before the last', async () => {
    const { handle } = mountSplit()
    const { findResizeHandleEl } = await import('./tab-header-dom')
    expect(findResizeHandleEl('a')).toBe(handle)
    expect(findResizeHandleEl('b')).toBe(handle)
    expect(findResizeHandleEl('missing')).toBeNull()
  })

  it('a layout item exposes the real handle, a leaf uses its group, others get a listenable element', () => {
    const { handle } = mountSplit()
    const group = new WorkspaceTabs()
    group.id = 'a'
    const leaf = new WorkspaceLeaf({})
    leaf.parent = group
    expect(group.resizeHandleEl).toBe(handle)
    expect(leaf.resizeHandleEl).toBe(handle)
    const lone = new WorkspaceTabs()
    expect(lone.resizeHandleEl).toBeInstanceOf(HTMLElement)
    expect(() => lone.resizeHandleEl.addEventListener('dblclick', () => {})).not.toThrow()
    expect(lone.resizeHandleEl).toBe(lone.resizeHandleEl)
  })
})
