import { describe, it, expect, vi } from 'vitest'
import { buildTabContextMenuItems } from './tab-context-menu'
import type { TabEntry } from '../state/tabState'

const copyNoteAsMarkdown = vi.hoisted(() => vi.fn())
vi.mock('../utils/copyNoteAsMarkdown', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/copyNoteAsMarkdown')>()),
  copyNoteAsMarkdown,
}))

function makeTab(filePath: string): TabEntry {
  return {
    id: `v::${filePath}`, vaultId: 'v', filePath, fileName: filePath, mode: 'reading', lastEditMode: 'live-preview',
    isBinary: false, content: '---\na: 1\n---\nx', editBuffer: null, loading: false, error: null, pinned: false,
  }
}

describe('tab context menu: Copy as Markdown', () => {
  it('is offered for a Markdown note and copies that tab', () => {
    const tab = makeTab('a.md')
    const item = buildTabContextMenuItems(tab, false, vi.fn()).find((i) => i.id === 'copy-markdown')
    expect(item).toBeDefined()
    item?.run?.()
    expect(copyNoteAsMarkdown).toHaveBeenCalledWith(tab)
  })

  it('is not offered for other files', () => {
    const items = buildTabContextMenuItems(makeTab('a.canvas'), false, vi.fn())
    expect(items.find((i) => i.id === 'copy-markdown')).toBeUndefined()
  })
})
