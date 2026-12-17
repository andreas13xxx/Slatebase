import { describe, it, expect, vi } from 'vitest'
import { WorkspaceShim } from './workspace-shim'
import { ViewRegistry } from '../view-registry'
import type { DirectoryTree } from '../../../types'

const tree: DirectoryTree = {
  name: '', path: '', type: 'directory',
  children: [
    { name: 'a', path: 'a', type: 'directory', children: [{ name: 'Note.md', path: 'a/Note.md', type: 'file' }] },
    { name: 'b', path: 'b', type: 'directory', children: [{ name: 'Note.md', path: 'b/Note.md', type: 'file' }] },
  ],
} as unknown as DirectoryTree

function setup(app: unknown = {}) {
  const ws = new WorkspaceShim()
  ws.setDirectoryTree(tree)
  const open = vi.fn()
  ws.setOnOpenFile(open)
  ws.setViewRegistry(new ViewRegistry(), app)
  return { ws, open }
}

describe('WorkspaceShim.openLinkText', () => {
  it('prefers the file next to the source note and drops the #heading part', async () => {
    const { ws, open } = setup()
    await ws.openLinkText('Note#Intro', 'b/other.md')
    expect(open).toHaveBeenCalledWith('b/Note.md')
  })

  it('creates the note when the link points nowhere, then opens it', async () => {
    const createNewNote = vi.fn(async () => ({ path: 'Fresh.md' }))
    const { ws, open } = setup({ fileManager: { createNewNote } })
    await ws.openLinkText('Fresh', 'a/x.md')
    expect(createNewNote).toHaveBeenCalledWith({ name: 'Fresh', sourcePath: 'a/x.md' })
    expect(open).toHaveBeenCalledWith('Fresh.md')
  })

  it('does nothing for an empty link', async () => {
    const { ws, open } = setup()
    await ws.openLinkText('  ', 'a/x.md')
    expect(open).not.toHaveBeenCalled()
  })
})

describe('WorkspaceShim.getLeafById / duplicateLeaf / handleLinkContextMenu', () => {
  it('finds a leaf by its id and answers null for an unknown one', () => {
    const { ws } = setup()
    const leaf = ws.getLeaf(true)
    expect(ws.getLeafById(leaf.id)).toBe(leaf)
    expect(ws.getLeafById('nope')).toBeNull()
  })

  it('duplicateLeaf opens a copy with the same view state in a new leaf', async () => {
    const { ws } = setup()
    const original = ws.getLeaf(true)
    const state = { type: 'empty', state: { x: 1 } }
    vi.spyOn(original, 'getViewState').mockReturnValue(state)
    const set = vi.spyOn(Object.getPrototypeOf(original), 'setViewState').mockResolvedValue(undefined)
    const copy = await ws.duplicateLeaf(original, 'tab')
    expect(copy).not.toBe(original)
    expect(set).toHaveBeenCalledWith(state)
  })

  it('handleLinkContextMenu adds the open entries and reports that it did', () => {
    const { ws } = setup()
    const titles: string[] = []
    const menu = { addItem: (cb: (i: unknown) => void) => cb({ setTitle: (t: string) => titles.push(t), setIcon: () => {}, onClick: () => {} }) }
    expect(ws.handleLinkContextMenu(menu, 'Note', 'a/x.md')).toBe(true)
    expect(titles).toHaveLength(2)
  })
})
