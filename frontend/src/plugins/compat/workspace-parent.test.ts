import { describe, it, expect, vi } from 'vitest'
import { WorkspaceItem, WorkspaceParent } from './view-registry'

describe('WorkspaceParent child mutation', () => {
  it('insertChild inserts at the index and sets the parent', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parent = new WorkspaceParent()
    const a = new WorkspaceItem()
    const b = new WorkspaceItem()
    parent.insertChild(0, a)
    parent.insertChild(0, b)
    expect(parent.children).toEqual([b, a])
    expect(a.parent).toBe(parent)
  })

  it('removeChild removes and clears the parent; unknown child is a no-op', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parent = new WorkspaceParent()
    const a = new WorkspaceItem()
    parent.insertChild(0, a)
    parent.removeChild(new WorkspaceItem())
    expect(parent.children).toHaveLength(1)
    parent.removeChild(a)
    expect(parent.children).toHaveLength(0)
    expect(a.parent).toBeNull()
  })

  it('replaceChild swaps the child at the index', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parent = new WorkspaceParent()
    const a = new WorkspaceItem()
    const b = new WorkspaceItem()
    parent.insertChild(0, a)
    parent.replaceChild(0, b)
    expect(parent.children).toEqual([b])
    expect(b.parent).toBe(parent)
    expect(a.parent).toBeNull()
  })
})
