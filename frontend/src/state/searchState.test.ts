import { describe, it, expect, vi } from 'vitest'
import { initialSearchState, searchReducer, sortSearchResults, relevanceTerms, resultsAsMarkdown, type SearchFileResult } from './searchState'
import { performMultiVaultSearch, type ISearchApiClient } from './searchActions'

const r = (filePath: string, mtime?: number, ctime?: number): SearchFileResult => ({
  filePath,
  fileName: filePath.split('/').pop()!,
  hits: [],
  hitCount: 0,
  ...(mtime !== undefined ? { mtime } : {}),
  ...(ctime !== undefined ? { ctime } : {}),
})

describe('sortSearchResults', () => {
  const list = [r('b/Note 10.md', 1, 30), r('a/Note 2.md', 3, 10), r('c/x.md')]
  const order = (o: Parameters<typeof sortSearchResults>[1]) => sortSearchResults(list, o).map((f) => f.filePath)

  it('sorts names naturally (2 before 10)', () => {
    expect(order('name-asc')).toEqual(['a/Note 2.md', 'b/Note 10.md', 'c/x.md'])
    expect(order('name-desc')).toEqual(['c/x.md', 'b/Note 10.md', 'a/Note 2.md'])
  })

  it('sorts by time and puts files without a timestamp last', () => {
    expect(order('mtime-desc')).toEqual(['a/Note 2.md', 'b/Note 10.md', 'c/x.md'])
    expect(order('mtime-asc')).toEqual(['b/Note 10.md', 'a/Note 2.md', 'c/x.md'])
    expect(order('ctime-desc')).toEqual(['b/Note 10.md', 'a/Note 2.md', 'c/x.md'])
  })

  it('does not mutate the input', () => {
    sortSearchResults(list, 'name-desc')
    expect(list[0]!.filePath).toBe('b/Note 10.md')
  })
})

describe('sortSearchResults — relevance', () => {
  const hit = (matchLine: string) => ({ line: 1, matchText: '', contextBefore: [], contextAfter: [], matchLine })
  const f = (filePath: string, lines: string[]): SearchFileResult => ({
    filePath,
    fileName: filePath.split('/').pop()!,
    hits: lines.map(hit),
    hitCount: lines.length,
  })
  const q = { kind: 'text', value: 'Café', phrase: false } as const
  const order = (list: SearchFileResult[], node: Parameters<typeof sortSearchResults>[2] = q) =>
    sortSearchResults(list, 'relevance', node).map((x) => x.filePath)

  it('ranks a name match above any number of body hits, exact name first', () => {
    const body = f('a/Notes.md', Array(30).fill('cafe here'))
    const contains = f('b/My cafe trip.md', ['cafe'])
    const prefix = f('c/Cafe menu.md', ['cafe'])
    const exact = f('d/café.md', ['cafe'])
    expect(order([body, contains, prefix, exact])).toEqual(['d/café.md', 'c/Cafe menu.md', 'b/My cafe trip.md', 'a/Notes.md'])
  })

  it('prefers more hits, a heading hit, and more matched words; ties by name', () => {
    expect(order([f('a.md', ['cafe']), f('b.md', ['cafe', 'cafe'])])).toEqual(['b.md', 'a.md'])
    expect(order([f('a.md', ['cafe in text']), f('b.md', ['## cafe'])])).toEqual(['b.md', 'a.md'])
    const two = { kind: 'and', children: [q, { kind: 'text', value: 'tea', phrase: false }] } as const
    expect(order([f('a.md', ['cafe']), f('b.md', ['cafe', 'tea'])], two)).toEqual(['b.md', 'a.md'])
    expect(order([f('b.md', ['cafe']), f('a.md', ['cafe'])])).toEqual(['a.md', 'b.md'])
  })

  it('ignores words under "not" and falls back to the hit count without a parsed query', () => {
    const neg = { kind: 'not', child: q } as const
    expect(relevanceTerms(neg)).toEqual([])
    expect(order([f('a.md', ['x']), f('b.md', ['x', 'x'])], null)).toEqual(['b.md', 'a.md'])
  })
})

describe('resultsAsMarkdown', () => {
  it('drops .md and keeps other extensions', () => {
    expect(resultsAsMarkdown([r('a/b.md'), r('img.png')])).toBe('- [[a/b]]\n- [[img.png]]')
  })
})

describe('searchReducer — view options', () => {
  it('toggles view options and sets the sort order', () => {
    let s = searchReducer(initialSearchState, { type: 'TOGGLE_VIEW_OPTION', payload: 'showContext' })
    expect(s.showContext).toBe(true)
    s = searchReducer(s, { type: 'SET_SORT_ORDER', payload: 'ctime-asc' })
    expect(s.sortOrder).toBe('ctime-asc')
  })

  it('keeps the view options when results are cleared', () => {
    const s = searchReducer({ ...initialSearchState, collapsed: true }, { type: 'CLEAR_RESULTS' })
    expect(s.collapsed).toBe(true)
    expect(s.parsedQuery).toBeNull()
  })
})

describe('performMultiVaultSearch', () => {
  it('maps the per-vault response into vaultResults and a flat list', async () => {
    const dispatch = vi.fn()
    const api: ISearchApiClient = {
      searchVault: vi.fn(),
      replaceInVault: vi.fn(),
      searchMultiVault: vi.fn().mockResolvedValue({
        vaults: [{ vaultId: 'v1', vaultName: 'One', results: [r('a.md')], totalHits: 1 }],
        totalHits: 1,
        truncated: false,
        parsedQuery: { kind: 'text', value: 'x', phrase: false },
      }),
    }
    await performMultiVaultSearch(dispatch, api, { query: 'x', caseSensitive: false, regex: false })
    expect(dispatch).toHaveBeenLastCalledWith({
      type: 'SEARCH_SUCCESS',
      payload: expect.objectContaining({
        results: [r('a.md')],
        vaultResults: { v1: [r('a.md')] },
        parsedQuery: { kind: 'text', value: 'x', phrase: false },
      }),
    })
  })
})
