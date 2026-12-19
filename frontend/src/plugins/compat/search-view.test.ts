import { describe, it, expect, vi, afterEach } from 'vitest'
import { createSearchViewClass, type SearchResultDom, type SearchVaultResponse, type SearchViewDeps, type SearchViewState } from './search-view'
import { WorkspaceShim } from './shims/workspace-shim'
import { ViewRegistry, WorkspaceSplit } from './view-registry'
import { resetLogDedup } from './log'
import { translateNow } from '../../i18n'

/** Stand-in for `obsidian.ItemView`: the two-child container the real class builds. */
class FakeItemView {
  leaf: unknown
  app: unknown
  containerEl = document.createElement('div')
  contentEl = document.createElement('div')
  constructor(leaf: { app?: unknown }) {
    this.leaf = leaf
    this.app = leaf.app
    this.containerEl.append(document.createElement('div'), this.contentEl)
  }
  onload(): void {}
  onunload(): void {}
  async onOpen(): Promise<void> {}
  async onClose(): Promise<void> {}
}

const SearchView = createSearchViewClass(FakeItemView)

function hit(line: number, matchLine: string, start: number, end: number, extra: Partial<{ before: string[]; after: string[] }> = {}) {
  return {
    line,
    matchText: matchLine.slice(start, end),
    matchLine,
    contextBefore: extra.before ?? [],
    contextAfter: extra.after ?? [],
    ranges: [{ start, end }],
  }
}

const RESPONSE: SearchVaultResponse = {
  totalHits: 3,
  truncated: false,
  results: [
    { filePath: 'b/Zebra.md', fileName: 'Zebra.md', hitCount: 1, hits: [hit(4, 'a zebra runs', 2, 7, { before: ['before line'], after: ['after line'] })] },
    { filePath: 'Apple.md', fileName: 'Apple.md', hitCount: 2, hits: [hit(1, '  an apple a day', 5, 10), hit(9, 'apple pie', 0, 5)] },
  ],
}

/** The members of the view these tests use. */
interface TestView {
  containerEl: HTMLElement
  searchComponent: { inputEl: HTMLInputElement }
  dom: SearchResultDom
  getViewType(): string
  getState(): SearchViewState
  setState(state: Partial<SearchViewState> | Record<string, unknown>): Promise<void>
  rebuildView(): void
  setCollapseAll(value: boolean): void
  setExtraContext(value: boolean): void
  setExplainSearch(value: boolean): void
  setSortOrder(order: string): void
  onKeyEnterInFocus(event?: Event): void
  onKeyShowMoreAfter(event?: Event): void
  onKeyShowMoreBefore(event?: Event): void
  onClose(): Promise<void>
}

interface Harness {
  view: TestView
  search: ReturnType<typeof vi.fn>
  openFileDirectly: ReturnType<typeof vi.fn>
}

function setup(response: SearchVaultResponse | Error = RESPONSE): Harness {
  const search = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  const openFileDirectly = vi.fn()
  const deps: SearchViewDeps = { search, resolveFile: (path) => ({ path }) }
  const view = new SearchView({ app: { workspace: { openFileDirectly } } }, deps) as unknown as Harness['view']
  document.body.append(view.containerEl)
  return { view, search, openFileDirectly }
}

const fileNames = (view: Harness['view']) => [...view.containerEl.querySelectorAll('.search-result-file-title .tree-item-inner')].map((el) => el.textContent)

describe('search view of a plugin-owned split', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    resetLogDedup()
  })

  it('is a search view with Obsidian\'s input and result tree', () => {
    const { view } = setup()
    expect(view.getViewType()).toBe('search')
    expect(view.searchComponent.inputEl).toBeInstanceOf(HTMLInputElement)
    expect(view.searchComponent.inputEl.isConnected).toBe(true)
    expect(view.dom.vChildren.children).toEqual([])
    expect(view.getState()).toEqual({ query: '', matchingCase: false, explainSearch: false, collapseAll: false, extraContext: false, sortOrder: 'alphabetical' })
  })

  it('setState with a query fills the input, searches and lists the files sorted by name', async () => {
    const { view, search } = setup()
    await view.setState({ query: 'apple', matchingCase: true })
    expect(view.searchComponent.inputEl.value).toBe('apple')
    expect(search).toHaveBeenCalledWith({ query: 'apple', caseSensitive: 'true', regex: 'false', contextLines: '2' })
    expect(fileNames(view)).toEqual(['Apple', 'Zebra'])
    expect(view.containerEl.querySelector('.search-results-info')?.textContent).toBe(`${translateNow('search.filesCount', { count: 2 })}, ${translateNow('search.hitsCount', { count: 3 })}`)
  })

  it('highlights each match in its line and keeps the match data a plugin reads', async () => {
    const { view } = setup()
    await view.setState({ query: 'apple' })
    const [apple] = view.dom.vChildren.children
    const [first] = apple.vChildren.children
    expect(first.content).toBe('an apple a day')
    expect(first.matches).toEqual([[3, 8]])
    expect(first.el.querySelector('.search-result-file-matched-text')?.textContent).toBe('apple')
    expect(apple.file).toEqual({ path: 'Apple.md' })
    expect(first.parent).toBe(apple)
    const eState: Record<string, unknown> = {}
    first.mutateEState(eState)
    expect(eState).toEqual({ line: 0 })
  })

  it('searches as the user types, once after a pause, and clears for an empty query', async () => {
    vi.useFakeTimers()
    try {
      const { view, search } = setup()
      const input = view.searchComponent.inputEl
      input.value = 'ap'
      input.dispatchEvent(new Event('input'))
      input.value = 'apple'
      input.dispatchEvent(new Event('input'))
      expect(search).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(300)
      expect(search).toHaveBeenCalledTimes(1)
      expect(search.mock.calls[0]?.[0]).toMatchObject({ query: 'apple' })
      expect(fileNames(view)).toHaveLength(2)

      input.value = ''
      input.dispatchEvent(new Event('input'))
      await vi.advanceTimersByTimeAsync(300)
      expect(fileNames(view)).toEqual([])
      expect(view.containerEl.querySelector('.search-results-info')?.textContent).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })

  it('the same state again does not search twice, a rebuild does', async () => {
    const { view, search } = setup()
    await view.setState({ query: 'apple' })
    await view.setState({ query: 'apple' })
    expect(search).toHaveBeenCalledTimes(1)
    view.rebuildView()
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2))
  })

  it('a slow answer to an older query does not replace the newer result', async () => {
    const answers: Array<(r: SearchVaultResponse) => void> = []
    const search = vi.fn(() => new Promise<SearchVaultResponse>((resolve) => { answers.push(resolve) }))
    const view = new SearchView({ app: {} }, { search, resolveFile: (path) => ({ path }) }) as unknown as Harness['view']
    const first = view.setState({ query: 'old' })
    const second = view.setState({ query: 'new' })
    answers[1]?.({ ...RESPONSE, results: [RESPONSE.results[0]!], totalHits: 1 })
    await second
    answers[0]?.(RESPONSE)
    await first
    expect(fileNames(view)).toEqual(['Zebra'])
  })

  it('shows a failed search in the view and in the console', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { view } = setup(new Error('boom'))
    await view.setState({ query: 'apple' })
    expect(error).toHaveBeenCalled()
    const info = view.containerEl.querySelector('.search-results-info')
    expect(info?.getAttribute('role')).toBe('alert')
    expect(info?.textContent).toBe(translateNow('searchEmbed.error'))
  })

  it('arrow keys walk the visible items, a collapsed file hides its matches', async () => {
    const { view } = setup()
    await view.setState({ query: 'apple' })
    const { dom } = view
    const [apple, zebra] = dom.vChildren.children
    dom.changeFocusedItem('forwards')
    expect(dom.focusedItem).toBe(apple)
    expect(apple.selfEl.classList.contains('is-selected')).toBe(true)
    dom.changeFocusedItem('forwards')
    expect(dom.focusedItem).toBe(apple.vChildren.children[0])
    dom.changeFocusedItem('backwards')
    expect(dom.focusedItem).toBe(apple)

    apple.setCollapse(true)
    dom.changeFocusedItem('forwards')
    expect(dom.focusedItem).toBe(zebra)
    dom.setFocusedItem(null)
    dom.changeFocusedItem('backwards')
    expect(dom.focusedItem).toBe(zebra.vChildren.children[0])
  })

  it('collapsing a file moves a focus on one of its matches up to the file', async () => {
    const { view } = setup()
    await view.setState({ query: 'apple' })
    const [apple] = view.dom.vChildren.children
    view.dom.setFocusedItem(apple.vChildren.children[1])
    apple.setCollapse(true)
    expect(view.dom.focusedItem).toBe(apple)
    expect(apple.el.classList.contains('is-collapsed')).toBe(true)
  })

  it('collapseAll collapses every file', async () => {
    const { view } = setup()
    await view.setState({ query: 'apple', collapseAll: true })
    expect(view.dom.vChildren.children.every((file) => file.collapsed)).toBe(true)
    view.setCollapseAll(false)
    expect(view.dom.vChildren.children.some((file) => file.collapsed)).toBe(false)
  })

  it('Enter opens the note of the focused item; a click does too', async () => {
    const { view, openFileDirectly } = setup()
    await view.setState({ query: 'apple' })
    view.onKeyEnterInFocus(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(openFileDirectly).not.toHaveBeenCalled()

    view.dom.changeFocusedItem('forwards')
    view.onKeyEnterInFocus(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(openFileDirectly).toHaveBeenLastCalledWith('Apple.md')

    view.dom.vChildren.children[1].vChildren.children[0].el.click()
    expect(openFileDirectly).toHaveBeenLastCalledWith('b/Zebra.md')
    expect(view.dom.focusedItem).toBe(view.dom.vChildren.children[1].vChildren.children[0])
  })

  it('the collapse icon toggles a file instead of opening it', async () => {
    const { view, openFileDirectly } = setup()
    await view.setState({ query: 'apple' })
    const [apple] = view.dom.vChildren.children
    apple.collapseEl.click()
    expect(apple.collapsed).toBe(true)
    expect(openFileDirectly).not.toHaveBeenCalled()
  })

  it('warns when a note cannot be opened', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const view = new SearchView({ app: {} }, { search: async () => RESPONSE, resolveFile: (path) => ({ path }) }) as unknown as Harness['view']
    await view.setState({ query: 'apple' })
    view.dom.changeFocusedItem('forwards')
    view.onKeyEnterInFocus()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Apple.md'))
  })

  it('Shift+arrow shows the context lines of the focused match, "more context" shows all', async () => {
    const { view } = setup()
    await view.setState({ query: 'zebra' })
    const zebraMatch = view.dom.vChildren.children[1].vChildren.children[0]
    expect(zebraMatch.el.querySelectorAll('.search-result-file-match-context')).toHaveLength(0)

    view.dom.setFocusedItem(zebraMatch)
    view.onKeyShowMoreAfter(new KeyboardEvent('keydown'))
    expect([...zebraMatch.el.querySelectorAll('.search-result-file-match-context')].map((el) => el.textContent)).toEqual(['after line'])
    view.onKeyShowMoreBefore(new KeyboardEvent('keydown'))
    expect(zebraMatch.el.querySelectorAll('.search-result-file-match-context')).toHaveLength(2)

    const other = view.dom.vChildren.children[0].vChildren.children[0]
    expect(other.el.querySelectorAll('.search-result-file-match-context')).toHaveLength(0)
    view.setExtraContext(true)
    expect(view.dom.vChildren.children[1].vChildren.children[0].el.querySelectorAll('.search-result-file-match-context')).toHaveLength(2)
  })

  it('cuts a very long line around the match and keeps the highlight in place', async () => {
    const long = `${'x'.repeat(300)}needle${'y'.repeat(300)}`
    const { view } = setup({
      totalHits: 1,
      truncated: false,
      results: [{ filePath: 'L.md', fileName: 'L.md', hitCount: 1, hits: [hit(1, long, 300, 306)] }],
    })
    await view.setState({ query: 'needle' })
    const [match] = view.dom.vChildren.children[0].vChildren.children
    expect(match.content.length).toBeLessThan(260)
    const [start, end] = match.matches[0]
    expect(match.content.slice(start, end)).toBe('needle')
  })

  it('sort orders follow Obsidian\'s names', async () => {
    const { view } = setup()
    await view.setState({ query: 'apple', sortOrder: 'alphabeticalReverse' })
    expect(fileNames(view)).toEqual(['Zebra', 'Apple'])
    view.setSortOrder('alphabetical')
    expect(fileNames(view)).toEqual(['Apple', 'Zebra'])
  })

  it('the match-case button and the clear button change the search', async () => {
    const { view, search } = setup()
    await view.setState({ query: 'apple' })
    const toggle = view.containerEl.querySelector<HTMLElement>('.input-right-decorator')
    toggle?.click()
    await vi.waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    expect(search.mock.calls[1]?.[0]).toMatchObject({ caseSensitive: 'true' })
    expect(toggle?.classList.contains('is-active')).toBe(true)

    const clear = view.containerEl.querySelector<HTMLElement>('.search-input-clear-button')
    expect(clear?.classList.contains('is-hidden')).toBe(false)
    clear?.click()
    expect(view.searchComponent.inputEl.value).toBe('')
    expect(fileNames(view)).toEqual([])
    expect(clear?.classList.contains('is-hidden')).toBe(true)
  })

  it('"explain search terms" is not drawn, and says so once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { view } = setup()
    await view.setState({ query: 'apple', explainSearch: true })
    view.setExplainSearch(true)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('ignores state keys it does not know and wrong types', async () => {
    const { view } = setup()
    await view.setState({ query: 5, matchingCase: 'yes', triggerBySelf: true } as never)
    expect(view.getState().query).toBe('')
    expect(view.getState().matchingCase).toBe(false)
  })

  it('closing the view drops the results and stops a pending search', async () => {
    const { view, search } = setup()
    await view.setState({ query: 'apple' })
    await view.onClose()
    expect(view.dom.vChildren.children).toEqual([])
    expect(search).toHaveBeenCalledTimes(1)
  })
})

describe('setViewState({ type: "search" }) in a plugin-owned split', () => {
  afterEach(() => {
    document.body.replaceChildren()
    vi.restoreAllMocks()
    resetLogDedup()
  })

  function leafSetup(withProvider: boolean) {
    ;(window as unknown as { obsidian: Record<string, unknown> }).obsidian = { ItemView: FakeItemView }
    const registry = new ViewRegistry()
    if (withProvider) registry.setSearchProvider(async () => RESPONSE)
    const workspace = new WorkspaceShim()
    workspace.setViewRegistry(registry, { vault: { getAbstractFileByPath: (path: string) => ({ path }) } })
    const leaf = workspace.createLeafInParent(new WorkspaceSplit({}, 'vertical'), 0)
    return { leaf }
  }

  it('opens a search view with the given state in the leaf', async () => {
    const { leaf } = leafSetup(true)
    await leaf.setViewState({ type: 'search', state: { query: 'apple', triggerBySelf: true } })
    const view = leaf.view as unknown as Harness['view']
    expect(view.getViewType()).toBe('search')
    expect(leaf.containerEl.contains(view.containerEl)).toBe(true)
    expect(view.containerEl.dataset['type']).toBe('search')
    expect(view.searchComponent.inputEl.value).toBe('apple')
    expect(fileNames(view)).toEqual(['Apple', 'Zebra'])
    expect(leaf.getViewState().type).toBe('search')
    expect((leaf.getViewState().state as { query: string }).query).toBe('apple')
  })

  it('a result is a TFile-resolvable path of the vault', async () => {
    const { leaf } = leafSetup(true)
    await leaf.setViewState({ type: 'search', state: { query: 'apple' } })
    const view = leaf.view as unknown as Harness['view']
    expect(view.dom.vChildren.children[0].file).toMatchObject({ path: 'Apple.md' })
  })

  it('detaching the leaf closes the view', async () => {
    const { leaf } = leafSetup(true)
    await leaf.setViewState({ type: 'search', state: { query: 'apple' } })
    const view = leaf.view as unknown as Harness['view']
    await leaf.detach()
    expect(view.containerEl.isConnected).toBe(false)
    expect(leaf.view).toBeNull()
  })

  it('warns instead of staying silent when no vault search is connected', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { leaf } = leafSetup(false)
    await leaf.setViewState({ type: 'search', state: { query: 'apple' } })
    expect(leaf.view).toBeNull()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no vault search'))
  })
})
