import { describe, it, expect, vi, afterEach } from 'vitest'
import { buildExplorerSortMenu, buildExplorerSortMenuItems, changeExplorerSortOrder } from './explorer-sort-menu'
import { _reset, setExplorerSortHooks } from '../../state/explorerSortStore'
import * as menuBridge from '../../plugins/compat/plugin-menu-bridge'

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

describe('plugin sort menu', () => {
  const t = ((key: string) => key) as Parameters<typeof buildExplorerSortMenu>[0]

  afterEach(() => {
    vi.restoreAllMocks()
    _reset()
  })

  it('shows one entry per sort order while no plugin replaced onHeaderMenu', () => {
    vi.spyOn(menuBridge, 'buildExplorerHeaderMenuItems').mockReturnValue(null)
    expect(buildExplorerSortMenu(t, 'alphabetical')).toHaveLength(6)
  })

  it('shows the menu a plugin built through onHeaderMenu', () => {
    const pluginItems = [{ id: 'p', label: 'Custom order' }]
    vi.spyOn(menuBridge, 'buildExplorerHeaderMenuItems').mockReturnValue(pluginItems)
    expect(buildExplorerSortMenu(t, 'alphabetical')).toBe(pluginItems)
  })

  it('gives a chosen order to a plugin that wrapped setSortOrder instead of storing it', () => {
    const chooseOrder = vi.fn().mockReturnValue(true)
    setExplorerSortHooks({ sortChildren: (_, sorted) => sorted, chooseOrder })
    changeExplorerSortOrder(t, 'byModifiedTime')
    expect(chooseOrder).toHaveBeenCalledWith('byModifiedTime')
  })
})
