import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import React, { useReducer } from 'react'
import { SearchPanel } from './SearchPanel'
import { SearchContext } from '../state/searchContext'
import { AppContext, type AppContextValue } from '../state'
import { initialSearchState, searchReducer, type SearchState, type SearchFileResult } from '../state/searchState'
import type { VaultInfo } from '../types'

const apiClient = {
  searchVault: vi.fn(),
  searchMultiVault: vi.fn(),
  replaceInVault: vi.fn(),
  getGraphMeta: vi.fn().mockResolvedValue({ tags: [], propertyKeys: [] }),
} as unknown as AppContextValue['apiClient']

const appContext = { state: {}, dispatch: vi.fn(), apiClient } as unknown as AppContextValue

const file = (name: string, mtime: number, line: string, ranges: Array<{ start: number; end: number }>): SearchFileResult => ({
  filePath: `Notes/${name}`,
  fileName: name,
  hitCount: ranges.length,
  mtime,
  ctime: mtime,
  hits: [{ line: 3, matchText: line.slice(ranges[0]!.start, ranges[0]!.end), contextBefore: ['before line'], contextAfter: ['after line'], matchLine: line, ranges }],
})

/** Renders the panel with a REAL reducer, so toolbar clicks change what is shown. */
function renderPanel(overrides: Partial<SearchState> = {}, hasWriteAccess = false) {
  function Harness() {
    const [state, dispatch] = useReducer(searchReducer, { ...initialSearchState, ...overrides })
    return (
      <AppContext.Provider value={appContext}>
        <SearchContext.Provider value={{ state, dispatch }}>
          <SearchPanel
            vaults={[{ id: 'v1', name: 'V', permission: 'owner' }] as VaultInfo[]}
            selectedVaultId="v1"
            hasWriteAccess={hasWriteAccess}
            onNavigateToResult={vi.fn()}
          />
        </SearchContext.Provider>
      </AppContext.Provider>
    )
  }
  return render(<Harness />)
}

const results = [
  file('b.md', 100, 'work on monday', [{ start: 0, end: 4 }, { start: 8, end: 14 }]),
  file('a.md', 300, 'meeting work', [{ start: 8, end: 12 }]),
]
const base: Partial<SearchState> = { query: 'work monday', results, totalHits: 3 }

const fileNames = () => [...document.querySelectorAll('.search-panel__file-name')].map((e) => e.textContent)

describe('SearchPanel — result tools', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sorts by relevance first, then by the chosen order', () => {
    renderPanel(base)
    expect(screen.getByLabelText('Sortierung')).toHaveProperty('value', 'relevance')
    expect(fileNames()).toEqual(['b.md', 'a.md'])
    fireEvent.change(screen.getByLabelText('Sortierung'), { target: { value: 'name-asc' } })
    expect(fileNames()).toEqual(['a.md', 'b.md'])
    fireEvent.change(screen.getByLabelText('Sortierung'), { target: { value: 'mtime-asc' } })
    expect(fileNames()).toEqual(['b.md', 'a.md'])
  })

  it('highlights every match range the server reported', () => {
    renderPanel({ ...base, sortOrder: 'name-asc' })
    const marks = [...document.querySelectorAll('.search-panel__highlight')].map((m) => m.textContent)
    expect(marks).toEqual(['work', 'work', 'monday'])
  })

  it('collapses all groups and lets one be opened again', () => {
    renderPanel(base)
    fireEvent.click(screen.getByLabelText('Ergebnisse einklappen'))
    expect(document.querySelectorAll('.search-panel__hit')).toHaveLength(0)
    fireEvent.click(screen.getByTitle('Notes/a.md'))
    expect(document.querySelectorAll('.search-panel__hit')).toHaveLength(1)
  })

  it('shows the context lines on request', () => {
    renderPanel(base)
    expect(screen.queryByText('before line')).toBeNull()
    fireEvent.click(screen.getByLabelText('Mehr Kontext anzeigen'))
    expect(screen.getAllByText('before line')).toHaveLength(2)
  })

  it('explains the parsed query', () => {
    renderPanel({
      ...base,
      parsedQuery: { kind: 'or', children: [{ kind: 'text', value: 'work', phrase: false }, { kind: 'file', op: 'tag', value: 'x' }] },
    })
    fireEvent.click(screen.getByLabelText('Suchbegriffe erklären'))
    const note = screen.getByRole('note')
    expect(within(note).getByText('Mindestens eine dieser Bedingungen:')).toBeTruthy()
    expect(within(note).getByText('Enthält „work“')).toBeTruthy()
    expect(within(note).getByText('Hat das Tag #x')).toBeTruthy()
  })

  it('"Alle ersetzen" replaces only in the files the search found', async () => {
    const replaceInVault = vi.mocked((apiClient as unknown as { replaceInVault: ReturnType<typeof vi.fn> }).replaceInVault)
    replaceInVault.mockResolvedValue({ totalReplacements: 1, fileCount: 1, files: [], failed: [] })
    renderPanel({ ...base, replacement: 'x' }, true)
    fireEvent.click(screen.getByLabelText('Ersetzen-Bereich umschalten'))
    fireEvent.click(screen.getByLabelText('Alle ersetzen'))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByText('Ersetzen'))
    await vi.waitFor(() => expect(replaceInVault).toHaveBeenCalled())
    expect(replaceInVault.mock.calls[0]![1]).toMatchObject({ paths: ['Notes/b.md', 'Notes/a.md'] })
  })

  it('copies the results as Markdown links in the shown order', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    renderPanel({ ...base, sortOrder: 'name-asc' })
    fireEvent.click(screen.getByLabelText('Suchergebnisse kopieren'))
    expect(writeText).toHaveBeenCalledWith('- [[Notes/a]]\n- [[Notes/b]]')
  })
})
