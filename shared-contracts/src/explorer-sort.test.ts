import { describe, it, expect } from 'vitest'
import type { DirectoryTree } from './vault.js'
import { isExplorerSortOrder, sortExplorerEntries } from './explorer-sort.js'

const file = (name: string, mtime?: number, ctime?: number): DirectoryTree => ({
  name, type: 'file', path: name, ...(mtime !== undefined && { mtime }), ...(ctime !== undefined && { ctime }),
})
const dir = (name: string): DirectoryTree => ({ name, type: 'directory', path: name, children: [] })
const names = (entries: DirectoryTree[]): string[] => entries.map((entry) => entry.name)

const entries = [file('b.md', 20, 3), dir('Zeta'), file('A.md', 10, 2), dir('alpha'), file('c.md', 30, 1)]

describe('sortExplorerEntries', () => {
  it('keeps folders on top and sorts names case-insensitively', () => {
    expect(names(sortExplorerEntries(entries, 'alphabetical'))).toEqual(['alpha', 'Zeta', 'A.md', 'b.md', 'c.md'])
  })

  it('reverses folders and files for alphabeticalReverse', () => {
    expect(names(sortExplorerEntries(entries, 'alphabeticalReverse'))).toEqual(['Zeta', 'alpha', 'c.md', 'b.md', 'A.md'])
  })

  it('puts the most recently modified file first, the oldest first when reversed', () => {
    expect(names(sortExplorerEntries(entries, 'byModifiedTime'))).toEqual(['alpha', 'Zeta', 'c.md', 'b.md', 'A.md'])
    expect(names(sortExplorerEntries(entries, 'byModifiedTimeReverse'))).toEqual(['alpha', 'Zeta', 'A.md', 'b.md', 'c.md'])
  })

  it('sorts by creation time with its own field', () => {
    expect(names(sortExplorerEntries(entries, 'byCreatedTime'))).toEqual(['alpha', 'Zeta', 'b.md', 'A.md', 'c.md'])
    expect(names(sortExplorerEntries(entries, 'byCreatedTimeReverse'))).toEqual(['alpha', 'Zeta', 'c.md', 'A.md', 'b.md'])
  })

  it('treats a missing time as the oldest and breaks ties by name', () => {
    const list = [file('z.md'), file('a.md'), file('m.md', 5)]
    expect(names(sortExplorerEntries(list, 'byModifiedTime'))).toEqual(['m.md', 'a.md', 'z.md'])
  })

  it('does not change its input', () => {
    const copy = [...entries]
    sortExplorerEntries(entries, 'byModifiedTime')
    expect(entries).toEqual(copy)
  })
})

describe('isExplorerSortOrder', () => {
  it('accepts the known orders only', () => {
    expect(isExplorerSortOrder('byModifiedTime')).toBe(true)
    expect(isExplorerSortOrder('custom')).toBe(false)
    expect(isExplorerSortOrder(undefined)).toBe(false)
  })
})
