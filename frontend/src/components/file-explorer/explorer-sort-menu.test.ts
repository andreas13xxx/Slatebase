import { describe, it, expect, vi } from 'vitest'
import { buildExplorerSortMenuItems } from './explorer-sort-menu'

const labels = {
  alphabetical: 'A', alphabeticalReverse: 'B', byModifiedTime: 'C',
  byModifiedTimeReverse: 'D', byCreatedTime: 'E', byCreatedTimeReverse: 'F',
}

describe('buildExplorerSortMenuItems', () => {
  it('lists every order and checks the current one', () => {
    const items = buildExplorerSortMenuItems(labels, 'byModifiedTime', vi.fn())
    expect(items.map((item) => item.label)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(items.filter((item) => item.checked).map((item) => item.id)).toEqual(['explorer-sort-byModifiedTime'])
  })

  it('reports a chosen order, but not the one already active', () => {
    const onSelect = vi.fn()
    const items = buildExplorerSortMenuItems(labels, 'alphabetical', onSelect)
    items[0]?.run?.()
    expect(onSelect).not.toHaveBeenCalled()
    items[4]?.run?.()
    expect(onSelect).toHaveBeenCalledWith('byCreatedTime')
  })
})
