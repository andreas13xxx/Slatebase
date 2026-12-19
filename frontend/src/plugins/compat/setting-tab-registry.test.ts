import { afterEach, describe, expect, it, vi } from 'vitest'
import { PluginSettingTab } from './setting-tab'
import { SettingTabRegistry, addAppSettingTab, pluginSettingTabs, removeAppSettingTab } from './setting-tab-registry'
import { AppShim } from './shims/app-shim'

function makeTab(id: string): PluginSettingTab {
  return new PluginSettingTab({} as never, { manifest: { id, name: id } } as never)
}

describe('SettingTabRegistry and app.setting.pluginTabs', () => {
  afterEach(() => {
    pluginSettingTabs.length = 0
  })

  it('registers tabs into the array every AppShim exposes as app.setting.pluginTabs', () => {
    const registry = new SettingTabRegistry()
    const tab = makeTab('smart-connections')
    registry.register('smart-connections', tab)

    const stub = {} as never
    const shim = new AppShim({ vault: stub, workspace: stub, metadataCache: stub, pluginId: 'other-plugin' })
    expect(shim.setting.pluginTabs.find(t => (t as PluginSettingTab).id === 'smart-connections')).toBe(tab)
  })

  it('replaces a plugin\'s earlier tab instead of accumulating duplicates', () => {
    const registry = new SettingTabRegistry()
    registry.register('a', makeTab('a'))
    const second = makeTab('a')
    registry.register('a', second)
    expect(pluginSettingTabs).toEqual([second])
  })

  it('drops a tab on remove() and all tabs on clear()', () => {
    const registry = new SettingTabRegistry()
    registry.register('a', makeTab('a'))
    registry.register('b', makeTab('b'))
    registry.remove('a')
    expect(pluginSettingTabs).toHaveLength(1)
    registry.clear()
    expect(pluginSettingTabs).toHaveLength(0)
  })

  it('app.setting.addSettingTab registers the tab like Plugin.addSettingTab, and removeSettingTab drops it', () => {
    const registry = new SettingTabRegistry()
    const tab = makeTab('op')
    addAppSettingTab(tab)
    addAppSettingTab(tab)
    expect(registry.get('op')).toBe(tab)
    expect(pluginSettingTabs).toEqual([tab])
    removeAppSettingTab(tab)
    expect(registry.has('op')).toBe(false)
    expect(pluginSettingTabs).toHaveLength(0)
  })

  it('keeps a tab without an id in the list and says it is not shown', () => {
    new SettingTabRegistry()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tab = makeTab('')
    addAppSettingTab(tab)
    expect(pluginSettingTabs).toEqual([tab])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
