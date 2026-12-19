/**
 * Obsidian's `search` view for a leaf in a plugin's own split.
 *
 * Plugins such as Floating Search open `leaf.setViewState({ type: 'search' })` in a leaf they
 * built themselves (a modal, a popover) and then drive the view: they read the input
 * (`searchComponent.inputEl`), walk the result tree (`dom.vChildren`, `dom.focusedItem`,
 * `dom.changeFocusedItem()`), call `onKeyEnterInFocus()` and take `getState()`/`setState()`.
 * Slatebase's own search lives in a side panel (`SearchPanel`), so without this view such a
 * leaf stays empty. A leaf in the main area or a sidebar keeps opening that panel
 * (`native-views.ts`); only a plugin-owned split gets this view.
 *
 * The data comes from the same server search as the panel (`ViewRegistry.setSearchProvider`).
 * Known gaps, each logged where a plugin can hit it: live refresh on vault changes, "explain
 * search terms", and opening a result at its line (a result opens its note).
 *
 * @module search-view
 */

import { translateNow } from '../../i18n'
import { sortSearchResults } from '../../state/searchState'
import type { SearchFileResult, SearchHit, SearchQueryNode, SearchSortOrder } from '../../state/searchState'
import { debugOnce, warnOnce } from './log'

/** Response of the single-vault search endpoint (the part this view reads). */
export interface SearchVaultResponse {
  results: SearchFileResult[]
  totalHits: number
  truncated: boolean
  parsedQuery?: SearchQueryNode
}

/** Runs a search in the vault the plugins run in (`IApiClient.searchVault` for the active vault). */
export type SearchProvider = (params: Record<string, string>) => Promise<SearchVaultResponse>

/** Resolves a vault path to the `TFile` plugins expect (an instance of `obsidian.TFile`). */
export type SearchFileResolver = (path: string) => unknown

/** The state `getState()` returns and `setState()` accepts (Obsidian's search view state). */
export interface SearchViewState {
  query: string
  matchingCase: boolean
  explainSearch: boolean
  collapseAll: boolean
  extraContext: boolean
  sortOrder: string
}

const DEFAULT_STATE: SearchViewState = {
  query: '',
  matchingCase: false,
  explainSearch: false,
  collapseAll: false,
  extraContext: false,
  sortOrder: 'alphabetical',
}

/** Obsidian's sort names mapped to Slatebase's. */
const SORT_ORDERS: Readonly<Record<string, SearchSortOrder>> = {
  alphabetical: 'name-asc',
  alphabeticalReverse: 'name-desc',
  byModifiedTime: 'mtime-desc',
  byModifiedTimeReverse: 'mtime-asc',
  byCreatedTime: 'ctime-desc',
  byCreatedTimeReverse: 'ctime-asc',
}

/** Wait after the last keystroke before searching. */
const SEARCH_DEBOUNCE_MS = 250
/** Context lines requested around each hit; shown only for "more context" (state or Shift+arrow). */
const CONTEXT_LINES = 2
/** Longest match line shown; a longer line is cut around its first match. */
const MAX_LINE_LENGTH = 240

/** A matching line of a file (Obsidian's `SearchResultItem`). */
export interface SearchMatchItem {
  el: HTMLElement
  selfEl: HTMLElement
  parent: SearchFileItem
  /** The text of the matching line. */
  content: string
  /** `[start, end]` offsets of every match inside `content`. */
  matches: Array<[number, number]>
  collapsible: false
  /** Fills the ephemeral state a plugin passes on when it opens the match. */
  mutateEState(eState: Record<string, unknown>): void
}

/** A file with matches (Obsidian's `SearchResultFileMatches`). */
export interface SearchFileItem {
  el: HTMLElement
  containerEl: HTMLElement
  selfEl: HTMLElement
  collapseEl: HTMLElement
  file: unknown
  parent: SearchResultDom
  collapsible: true
  collapsed: boolean
  setCollapse(collapsed: boolean): void
  vChildren: { children: SearchMatchItem[] }
  result: { content: Array<[number, number]>; properties: unknown[] }
}

/** Any item the keyboard focus can sit on. */
export type SearchItem = SearchFileItem | SearchMatchItem

function isFileItem(item: SearchItem): item is SearchFileItem {
  return 'file' in item
}

/** The vault path of the file an item belongs to. */
function itemPath(item: SearchItem, pathOf: Map<unknown, string>): string | null {
  const fileItem = isFileItem(item) ? item : item.parent
  return pathOf.get(fileItem.file) ?? null
}

function setIconOn(el: HTMLElement, icon: string): void {
  const setIcon = (window as unknown as { obsidian?: { setIcon?: (target: HTMLElement, name: string) => void } }).obsidian?.setIcon
  setIcon?.(el, icon)
}

/** A match line that fits the view, with every match range moved along. */
function fitLine(hit: SearchHit): { text: string; ranges: Array<[number, number]> } {
  const full = hit.matchLine
  const lead = full.length - full.trimStart().length
  let text = full.trim()
  let ranges = (hit.ranges ?? []).map((r): [number, number] => [r.start - lead, r.end - lead])
    .filter(([start, end]) => end > 0 && start < text.length)
    .map(([start, end]): [number, number] => [Math.max(0, start), Math.min(text.length, end)])
  if (text.length > MAX_LINE_LENGTH) {
    const anchor = Math.max(0, (ranges[0]?.[0] ?? 0) - 40)
    const cut = text.slice(anchor, anchor + MAX_LINE_LENGTH)
    ranges = ranges
      .map(([start, end]): [number, number] => [start - anchor, end - anchor])
      .filter(([start, end]) => end > 0 && start < cut.length)
      .map(([start, end]): [number, number] => [Math.max(0, start), Math.min(cut.length, end)])
    text = (anchor > 0 ? '…' : '') + cut + (anchor + MAX_LINE_LENGTH < full.trim().length ? '…' : '')
    if (anchor > 0) ranges = ranges.map(([start, end]): [number, number] => [start + 1, end + 1])
  }
  return { text, ranges }
}

/** Writes `text` into `el`, wrapping each range in Obsidian's matched-text span. */
function renderHighlighted(el: HTMLElement, text: string, ranges: Array<[number, number]>): void {
  let pos = 0
  for (const [start, end] of ranges) {
    if (start < pos) continue
    if (start > pos) el.append(text.slice(pos, start))
    const span = document.createElement('span')
    span.className = 'search-result-file-matched-text'
    span.textContent = text.slice(start, end)
    el.append(span)
    pos = end
  }
  if (pos < text.length) el.append(text.slice(pos))
}

/** Makes a div act as a button for the keyboard too (Enter and Space click it). */
function makeButton(el: HTMLElement, onActivate: () => void): void {
  el.setAttribute('role', 'button')
  el.tabIndex = 0
  el.addEventListener('click', onActivate)
  el.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onActivate()
  })
}

/** The result tree of a search view (Obsidian's `SearchResultDOM`). */
export class SearchResultDom {
  /** `.search-results-children`, the element the file items live in. */
  readonly el: HTMLElement
  readonly vChildren: { children: SearchFileItem[] } = { children: [] }
  focusedItem: SearchItem | null = null
  /** Notified when the focus moves (the view scrolls the item into sight). */
  onFocusChange: ((item: SearchItem | null) => void) | null = null

  constructor() {
    this.el = document.createElement('div')
    this.el.className = 'search-results-children'
  }

  /** Called by Obsidian when the result list finished building; a plugin patches it. */
  stopLoader(): void {}

  /** Items the arrow keys visit, in screen order. */
  visibleItems(): SearchItem[] {
    const items: SearchItem[] = []
    for (const file of this.vChildren.children) {
      items.push(file)
      if (!file.collapsed) items.push(...file.vChildren.children)
    }
    return items
  }

  /** Moves the focus one visible item; from nothing it starts at the first (forwards) or last (backwards) item. */
  changeFocusedItem(direction: 'forwards' | 'backwards'): void {
    const items = this.visibleItems()
    if (items.length === 0) return
    const current = this.focusedItem ? items.indexOf(this.focusedItem) : -1
    let next: number
    if (current < 0) next = direction === 'forwards' ? 0 : items.length - 1
    else next = Math.min(items.length - 1, Math.max(0, current + (direction === 'forwards' ? 1 : -1)))
    this.setFocusedItem(items[next] ?? null)
  }

  setFocusedItem(item: SearchItem | null): void {
    if (this.focusedItem === item) return
    this.focusedItem?.selfEl.classList.remove('is-selected')
    this.focusedItem = item
    item?.selfEl.classList.add('is-selected')
    this.onFocusChange?.(item)
  }

  /** Removes every result. */
  clear(): void {
    this.focusedItem = null
    this.vChildren.children = []
    this.el.replaceChildren()
  }
}

interface ViewBase {
  containerEl: HTMLElement
  contentEl: HTMLElement
  app: unknown
  leaf: unknown
}

/** What the view needs from the plugin context. */
export interface SearchViewDeps {
  search: SearchProvider
  resolveFile: SearchFileResolver
}

/**
 * Builds the search view class on top of the plugin API's `ItemView` (`window.obsidian.ItemView`,
 * or a stand-in in tests), so `instanceof ItemView`, `registerDomEvent` and the load/unload chain work.
 */
export function createSearchViewClass(Base: new (leaf: unknown) => ViewBase): new (leaf: unknown, deps: SearchViewDeps) => ViewBase & Record<string, unknown> {
  class SearchView extends Base {
    private readonly deps: SearchViewDeps
    private state: SearchViewState = { ...DEFAULT_STATE }
    readonly dom = new SearchResultDom()
    readonly searchComponent: { inputEl: HTMLInputElement; getValue(): string; setValue(value: string): void }
    private readonly infoEl: HTMLElement
    private readonly caseButtonEl: HTMLElement
    private readonly clearButtonEl: HTMLElement
    private readonly pathOf = new Map<unknown, string>()
    private response: SearchVaultResponse | null = null
    private searchSeq = 0
    private timer: ReturnType<typeof setTimeout> | undefined
    private lastKey = ''
    private moreContext = new WeakMap<SearchMatchItem, { before: boolean; after: boolean }>()
    private hitOf = new WeakMap<SearchMatchItem, SearchHit>()

    constructor(leaf: unknown, deps: SearchViewDeps) {
      super(leaf)
      this.deps = deps
      this.contentEl.classList.add('search-view-content')

      const row = document.createElement('div')
      row.className = 'search-row'
      const inputContainer = document.createElement('div')
      inputContainer.className = 'search-input-container'
      const inputEl = document.createElement('input')
      inputEl.type = 'search'
      inputEl.enterKeyHint = 'search'
      inputEl.spellcheck = false
      inputEl.placeholder = translateNow('search.placeholder')
      inputEl.setAttribute('aria-label', translateNow('search.inputAriaLabel'))
      this.clearButtonEl = document.createElement('div')
      this.clearButtonEl.className = 'search-input-clear-button'
      this.clearButtonEl.setAttribute('aria-label', translateNow('settingsUi.clearSearch'))
      makeButton(this.clearButtonEl, () => {
        this.setQuery('')
        inputEl.focus()
      })
      this.caseButtonEl = document.createElement('div')
      this.caseButtonEl.className = 'input-right-decorator clickable-icon'
      this.caseButtonEl.setAttribute('aria-label', translateNow('search.caseSensitive'))
      this.caseButtonEl.textContent = 'Aa'
      makeButton(this.caseButtonEl, () => this.setMatchingCase(!this.state.matchingCase))
      inputContainer.append(inputEl, this.clearButtonEl)
      row.append(inputContainer, this.caseButtonEl)

      this.infoEl = document.createElement('div')
      this.infoEl.className = 'search-results-info'
      const results = document.createElement('div')
      results.className = 'search-results-container'
      results.append(this.infoEl, this.dom.el)
      this.contentEl.append(row, results)

      this.searchComponent = {
        inputEl,
        getValue: () => inputEl.value,
        setValue: (value: string) => { inputEl.value = value },
      }
      inputEl.addEventListener('input', () => {
        this.state.query = inputEl.value
        this.syncControls()
        this.scheduleSearch()
      })
      this.dom.onFocusChange = (item) => {
        const el = item?.selfEl
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
      }
      this.syncControls()
    }

    getViewType(): string { return 'search' }
    getDisplayText(): string { return translateNow('search.inputAriaLabel') }
    getIcon(): string { return 'search' }

    async onOpen(): Promise<void> {
      this.renderInfo()
    }

    async onClose(): Promise<void> {
      clearTimeout(this.timer)
      this.searchSeq++
      this.dom.clear()
    }

    getState(): SearchViewState {
      return { ...this.state }
    }

    /** Applies a state a plugin hands over (keys it does not know are ignored) and searches when it changed the results. */
    async setState(state: Partial<SearchViewState> | null | undefined, _result?: unknown): Promise<void> {
      const next = { ...this.state }
      if (state && typeof state === 'object') {
        if (typeof state.query === 'string') next.query = state.query
        if (typeof state.matchingCase === 'boolean') next.matchingCase = state.matchingCase
        if (typeof state.explainSearch === 'boolean') next.explainSearch = state.explainSearch
        if (typeof state.collapseAll === 'boolean') next.collapseAll = state.collapseAll
        if (typeof state.extraContext === 'boolean') next.extraContext = state.extraContext
        if (typeof state.sortOrder === 'string') next.sortOrder = state.sortOrder
      }
      this.state = next
      if (next.explainSearch) this.warnExplain()
      this.searchComponent.setValue(next.query)
      this.syncControls()
      clearTimeout(this.timer)
      await this.startSearch()
    }

    getQuery(): string { return this.state.query }

    setQuery(query: string): void {
      this.state.query = query
      this.searchComponent.setValue(query)
      this.syncControls()
      clearTimeout(this.timer)
      void this.startSearch()
    }

    setMatchingCase(value: boolean): void {
      this.state.matchingCase = value
      this.syncControls()
      void this.startSearch()
    }

    setCollapseAll(value: boolean): void {
      this.state.collapseAll = value
      for (const file of this.dom.vChildren.children) file.setCollapse(value)
    }

    setExtraContext(value: boolean): void {
      this.state.extraContext = value
      this.renderResults()
    }

    setExplainSearch(value: boolean): void {
      this.state.explainSearch = value
      if (value) this.warnExplain()
    }

    setSortOrder(order: string): void {
      this.state.sortOrder = order
      this.renderResults()
    }

    /** Re-runs the search and redraws the result list. */
    rebuildView(): void {
      void this.startSearch(true)
    }

    focus(): void {
      this.searchComponent.inputEl.focus()
    }

    /** Shift+ArrowDown: shows the lines after the focused match. */
    onKeyShowMoreAfter(event?: Event): void {
      this.showMore('after', event)
    }

    /** Shift+ArrowUp: shows the lines before the focused match. */
    onKeyShowMoreBefore(event?: Event): void {
      this.showMore('before', event)
    }

    /** Enter on the focused item: opens its note. */
    onKeyEnterInFocus(event?: Event): void {
      const item = this.dom.focusedItem
      if (!item) return
      event?.preventDefault?.()
      const path = itemPath(item, this.pathOf)
      if (path) this.openPath(path)
    }

    // ── search ────────────────────────────────────────────────────────────

    private scheduleSearch(): void {
      clearTimeout(this.timer)
      this.timer = setTimeout(() => { void this.startSearch() }, SEARCH_DEBOUNCE_MS)
    }

    private async startSearch(force = false): Promise<void> {
      const query = this.state.query.trim()
      const key = `${query}\u0000${this.state.matchingCase}`
      if (!force && key === this.lastKey && this.response) {
        this.renderResults()
        return
      }
      this.lastKey = key
      const seq = ++this.searchSeq
      if (query === '') {
        this.response = null
        this.dom.clear()
        this.renderInfo()
        return
      }
      this.infoEl.textContent = translateNow('search.searching')
      try {
        const response = await this.deps.search({
          query,
          caseSensitive: String(this.state.matchingCase),
          regex: 'false',
          contextLines: String(CONTEXT_LINES),
        })
        if (seq !== this.searchSeq) return
        this.response = response
        this.renderResults()
      } catch (err) {
        if (seq !== this.searchSeq) return
        console.error('[SearchView] The search failed:', err)
        this.response = null
        this.dom.clear()
        this.infoEl.textContent = translateNow('searchEmbed.error')
        this.infoEl.setAttribute('role', 'alert')
      }
    }

    private warnExplain(): void {
      warnOnce('search-view::explain', '[SearchView] "Explain search terms" is not drawn in a plugin-owned search view; the results are unaffected.')
    }

    // ── rendering ─────────────────────────────────────────────────────────

    private syncControls(): void {
      this.caseButtonEl.classList.toggle('is-active', this.state.matchingCase)
      this.clearButtonEl.classList.toggle('is-hidden', this.state.query === '')
    }

    private renderInfo(): void {
      this.infoEl.removeAttribute('role')
      const response = this.response
      if (!response) {
        this.infoEl.textContent = ''
        return
      }
      this.infoEl.textContent = response.results.length === 0
        ? translateNow('search.noResults')
        : `${translateNow('search.filesCount', { count: response.results.length })}, ${translateNow('search.hitsCount', { count: response.totalHits })}${response.truncated ? '+' : ''}`
    }

    private renderResults(): void {
      const response = this.response
      this.dom.clear()
      this.pathOf.clear()
      this.renderInfo()
      if (!response) return
      const order = SORT_ORDERS[this.state.sortOrder] ?? 'name-asc'
      for (const result of sortSearchResults(response.results, order, response.parsedQuery ?? null)) {
        this.dom.vChildren.children.push(this.renderFile(result))
      }
      this.dom.stopLoader()
    }

    private renderFile(result: SearchFileResult): SearchFileItem {
      const file = this.deps.resolveFile(result.filePath)
      this.pathOf.set(file, result.filePath)

      const el = document.createElement('div')
      el.className = 'tree-item search-result'
      const selfEl = document.createElement('div')
      selfEl.className = 'tree-item-self search-result-file-title is-clickable'
      const collapseEl = document.createElement('div')
      collapseEl.className = 'tree-item-icon collapse-icon'
      setIconOn(collapseEl, 'chevron-down')
      const inner = document.createElement('div')
      inner.className = 'tree-item-inner'
      inner.textContent = result.fileName.replace(/\.md$/i, '')
      const flairOuter = document.createElement('div')
      flairOuter.className = 'tree-item-flair-outer'
      const flair = document.createElement('span')
      flair.className = 'tree-item-flair'
      flair.textContent = String(result.hitCount)
      flairOuter.append(flair)
      selfEl.append(collapseEl, inner, flairOuter)
      const matchesEl = document.createElement('div')
      matchesEl.className = 'search-result-file-matches'
      el.append(selfEl, matchesEl)

      const item: SearchFileItem = {
        el,
        containerEl: el,
        selfEl,
        collapseEl,
        file,
        parent: this.dom,
        collapsible: true,
        collapsed: false,
        setCollapse: (collapsed: boolean) => {
          item.collapsed = collapsed
          el.classList.toggle('is-collapsed', collapsed)
          matchesEl.hidden = collapsed
          if (collapsed && this.dom.focusedItem && !isFileItem(this.dom.focusedItem) && this.dom.focusedItem.parent === item) this.dom.setFocusedItem(item)
        },
        vChildren: { children: [] },
        result: { content: [], properties: [] },
      }
      for (const hit of result.hits) item.vChildren.children.push(this.renderMatch(item, matchesEl, hit))
      selfEl.addEventListener('click', (event) => {
        this.dom.setFocusedItem(item)
        if ((event.target as HTMLElement | null)?.closest('.collapse-icon')) {
          item.setCollapse(!item.collapsed)
          return
        }
        this.openPath(result.filePath)
      })
      item.setCollapse(this.state.collapseAll)
      this.dom.el.append(el)
      return item
    }

    private renderMatch(parent: SearchFileItem, container: HTMLElement, hit: SearchHit): SearchMatchItem {
      const el = document.createElement('div')
      el.className = 'search-result-file-match tappable'
      const { text, ranges } = fitLine(hit)
      const item: SearchMatchItem = {
        el,
        selfEl: el,
        parent,
        content: text,
        matches: ranges,
        collapsible: false,
        mutateEState: (eState) => { eState['line'] = Math.max(0, hit.line - 1) },
      }
      this.hitOf.set(item, hit)
      this.drawMatch(item)
      el.addEventListener('click', () => {
        this.dom.setFocusedItem(item)
        const path = this.pathOf.get(parent.file)
        if (path) this.openPath(path)
      })
      container.append(el)
      return item
    }

    /** Draws a match line, with its context lines when "more context" applies to it. */
    private drawMatch(item: SearchMatchItem): void {
      const hit = this.hitOf.get(item)
      const extra = this.moreContext.get(item)
      item.el.replaceChildren()
      const before = this.state.extraContext || extra?.before ? hit?.contextBefore ?? [] : []
      const after = this.state.extraContext || extra?.after ? hit?.contextAfter ?? [] : []
      for (const line of before) item.el.append(this.contextLine(line))
      const lineEl = document.createElement('div')
      lineEl.className = 'search-result-file-match-line'
      renderHighlighted(lineEl, item.content, item.matches)
      item.el.append(lineEl)
      for (const line of after) item.el.append(this.contextLine(line))
    }

    private contextLine(text: string): HTMLElement {
      const el = document.createElement('div')
      el.className = 'search-result-file-match-context'
      el.textContent = text.trim()
      return el
    }

    private showMore(side: 'before' | 'after', event?: Event): void {
      event?.preventDefault?.()
      const item = this.dom.focusedItem
      if (!item || isFileItem(item)) return
      const flags = this.moreContext.get(item) ?? { before: false, after: false }
      flags[side] = true
      this.moreContext.set(item, flags)
      this.drawMatch(item)
    }

    private openPath(path: string): void {
      const workspace = (this.app as { workspace?: { openFileDirectly?: (filePath: string) => void } } | null)?.workspace
      if (typeof workspace?.openFileDirectly !== 'function') {
        console.warn(`[SearchView] Cannot open "${path}": the workspace has no way to open a note.`)
        return
      }
      debugOnce('search-view::open-note', '[SearchView] A result opens its note; the line of the match is not scrolled to.')
      workspace.openFileDirectly(path)
    }
  }
  return SearchView as unknown as new (leaf: unknown, deps: SearchViewDeps) => ViewBase & Record<string, unknown>
}

let cachedBase: unknown = null
let cachedClass: ReturnType<typeof createSearchViewClass> | null = null

/**
 * A search view for `leaf`, or `null` when the plugin API (`window.obsidian.ItemView`) is not installed.
 * The class is built once per `ItemView` class, since plugins extend and patch it.
 */
export function createSearchView(leaf: unknown, deps: SearchViewDeps): (ViewBase & Record<string, unknown>) | null {
  const Base = (window as unknown as { obsidian?: { ItemView?: new (leaf: unknown) => ViewBase } }).obsidian?.ItemView
  if (!Base) return null
  if (cachedBase !== Base || !cachedClass) {
    cachedClass = createSearchViewClass(Base)
    cachedBase = Base
  }
  return new cachedClass(leaf, deps)
}
