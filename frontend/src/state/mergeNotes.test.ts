import { describe, it, expect, vi } from 'vitest'
import { mergeNotes, MergeNotesError } from './mergeNotes'
import type { TabEntry } from './tabState'
import type { IApiClient } from '../api'

function tab(filePath: string, over: Partial<TabEntry> = {}): TabEntry {
  return {
    id: `v::${filePath}`, vaultId: 'v', filePath, fileName: filePath.split('/').pop() ?? filePath,
    mode: 'source', content: 'saved', editBuffer: null, loading: false, isBinary: false,
    ...over,
  } as TabEntry
}

function setup(serverContent: Record<string, string>) {
  const fetchFileContent = vi.fn(async (_v: string, path: string) => ({ content: serverContent[path] ?? '', isBinary: false }))
  const saveFile = vi.fn().mockResolvedValue(undefined)
  const deleteContent = vi.fn().mockResolvedValue(undefined)
  const tabDispatch = vi.fn()
  const apiClient = { fetchFileContent, saveFile, deleteContent } as unknown as IApiClient
  return { apiClient, fetchFileContent, saveFile, deleteContent, tabDispatch }
}

describe('mergeNotes', () => {
  it('uses the unsaved editor text of the open source tab', async () => {
    const m = setup({ 'b.md': 'B' })
    await mergeNotes({ apiClient: m.apiClient, vaultId: 'v', sourcePath: 'a.md', targetPath: 'b.md', tabs: [tab('a.md', { editBuffer: 'unsaved' })], tabDispatch: m.tabDispatch })
    expect(m.saveFile).toHaveBeenCalledWith('v', 'b.md', 'B\n\nunsaved')
    expect(m.deleteContent).toHaveBeenCalledWith('v', 'a.md')
    expect(m.tabDispatch).toHaveBeenCalledWith({ type: 'CLOSE_TABS_BY_PATH', payload: { pathPrefix: 'a.md' } })
  })

  it('reads the source from the server when it is not open', async () => {
    const m = setup({ 'a.md': 'A', 'b.md': 'B' })
    await mergeNotes({ apiClient: m.apiClient, vaultId: 'v', sourcePath: 'a.md', targetPath: 'b.md', tabs: [], tabDispatch: m.tabDispatch })
    expect(m.saveFile).toHaveBeenCalledWith('v', 'b.md', 'B\n\nA')
  })

  it('refreshes an open, clean target tab', async () => {
    const m = setup({ 'a.md': 'A', 'b.md': 'B' })
    await mergeNotes({ apiClient: m.apiClient, vaultId: 'v', sourcePath: 'a.md', targetPath: 'b.md', tabs: [tab('b.md')], tabDispatch: m.tabDispatch })
    expect(m.tabDispatch).toHaveBeenCalledWith({ type: 'TAB_CONTENT_LOADED', payload: { tabId: 'v::b.md', content: 'B\n\nA', isBinary: false } })
  })

  it('refuses a target with unsaved edits and changes nothing', async () => {
    const m = setup({ 'a.md': 'A' })
    await expect(mergeNotes({ apiClient: m.apiClient, vaultId: 'v', sourcePath: 'a.md', targetPath: 'b.md', tabs: [tab('b.md', { editBuffer: 'dirty' })], tabDispatch: m.tabDispatch }))
      .rejects.toBeInstanceOf(MergeNotesError)
    expect(m.saveFile).not.toHaveBeenCalled()
    expect(m.deleteContent).not.toHaveBeenCalled()
  })

  it('refuses merging a note with itself', async () => {
    const m = setup({})
    await expect(mergeNotes({ apiClient: m.apiClient, vaultId: 'v', sourcePath: 'a.md', targetPath: 'a.md', tabs: [], tabDispatch: m.tabDispatch }))
      .rejects.toBeInstanceOf(MergeNotesError)
  })
})
