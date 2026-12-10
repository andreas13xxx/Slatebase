import { describe, it, expect } from 'vitest'
import type { DirectoryTree } from '../../types'
import { filterExplorerChildren, isExplorerFilterActive } from './explorer-name-filter'

function file(path: string): DirectoryTree {
  return { name: path.split('/').pop() ?? path, type: 'file', path }
}

function dir(path: string, children: DirectoryTree[]): DirectoryTree {
  return { name: path.split('/').pop() ?? path, type: 'directory', path, children }
}

const tree: DirectoryTree[] = [
  dir('Projekte', [
    dir('Projekte/Übersicht', [file('Projekte/Übersicht/Plan.md'), file('Projekte/Übersicht/Notiz.md')]),
    file('Projekte/Todo.md'),
  ]),
  dir('Archiv', [file('Archiv/Alt.md')]),
  file('Readme.md'),
]

describe('isExplorerFilterActive', () => {
  it('treats blank text as no filter', () => {
    expect(isExplorerFilterActive('')).toBe(false)
    expect(isExplorerFilterActive('   ')).toBe(false)
    expect(isExplorerFilterActive('a')).toBe(true)
  })
})

describe('filterExplorerChildren', () => {
  it('returns the entries untouched for an empty query', () => {
    const result = filterExplorerChildren(tree, '  ')
    expect(result.children).toBe(tree)
    expect(result.expandedFolders).toEqual([])
  })

  it('keeps matching files with their parent folders and reports the parents as expanded', () => {
    const result = filterExplorerChildren(tree, 'plan')
    expect(result.children.map((c) => c.path)).toEqual(['Projekte'])
    const sub = result.children[0]?.children?.[0]
    expect(sub?.path).toBe('Projekte/Übersicht')
    expect(sub?.children?.map((c) => c.path)).toEqual(['Projekte/Übersicht/Plan.md'])
    expect(result.expandedFolders).toEqual(['Projekte/Übersicht', 'Projekte'])
  })

  it('ignores case', () => {
    expect(filterExplorerChildren(tree, 'README').children.map((c) => c.path)).toEqual(['Readme.md'])
  })

  it('ignores accents in both directions', () => {
    expect(filterExplorerChildren(tree, 'ubersicht').children.map((c) => c.path)).toEqual(['Projekte'])
    expect(filterExplorerChildren(tree, 'ÜBERSICHT').children.map((c) => c.path)).toEqual(['Projekte'])
  })

  it('keeps the whole content of a folder whose own name matches, without expanding it', () => {
    const result = filterExplorerChildren(tree, 'archiv')
    expect(result.children.map((c) => c.path)).toEqual(['Archiv'])
    expect(result.children[0]?.children).toHaveLength(1)
    expect(result.expandedFolders).toEqual([])
  })

  it('returns nothing when no name matches', () => {
    const result = filterExplorerChildren(tree, 'zzz')
    expect(result.children).toEqual([])
    expect(result.expandedFolders).toEqual([])
  })

  it('does not mutate the input', () => {
    const before = JSON.stringify(tree)
    filterExplorerChildren(tree, 'plan')
    expect(JSON.stringify(tree)).toBe(before)
  })
})
