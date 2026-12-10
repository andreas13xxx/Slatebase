import { describe, it, expect } from 'vitest'
import { renderSettingDefinitions } from './declarative-settings-renderer'
import type { IDeclarativeSettingTab, SettingDefinitionItem } from './declarative-settings-renderer'

const tab = {
  getControlValue: () => undefined,
  setControlValue: () => {},
  update: () => {},
} as unknown as IDeclarativeSettingTab

describe('declarative settings: group and page id (Obsidian 1.16)', () => {
  it('renders a group id as data-setting-id on the group element', () => {
    const el = document.createElement('div')
    const items = [
      { type: 'group', id: 'general', heading: 'General', items: [{ name: 'A' }] },
    ] as unknown as SettingDefinitionItem[]
    renderSettingDefinitions(items, el, tab)
    expect(el.querySelector('.setting-group[data-setting-id="general"]')).not.toBeNull()
  })

  it('renders a page id on the page link row', () => {
    const el = document.createElement('div')
    const items = [
      { type: 'page', id: 'advanced', name: 'Advanced', items: [] },
    ] as unknown as SettingDefinitionItem[]
    renderSettingDefinitions(items, el, tab)
    expect(el.querySelector('[data-setting-id="advanced"]')).not.toBeNull()
  })

  it('leaves the attribute off without an id', () => {
    const el = document.createElement('div')
    const items = [
      { type: 'group', heading: 'G', items: [] },
      { type: 'page', name: 'P', items: [] },
    ] as unknown as SettingDefinitionItem[]
    renderSettingDefinitions(items, el, tab)
    expect(el.querySelector('[data-setting-id]')).toBeNull()
  })
})
