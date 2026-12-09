import { describe, it, expect, vi, afterEach } from 'vitest'
import { indexPluginSettings, clearPluginSettingsIndex, type ProbeableSettingTab } from './plugin-settings-search'

function createMockTab(draw: (el: HTMLElement) => void): ProbeableSettingTab & { hide: ReturnType<typeof vi.fn> } {
  const containerEl = document.createElement('div')
  return {
    containerEl,
    display: vi.fn(() => { draw(containerEl) }),
    hide: vi.fn(),
  }
}

function drawSetting(el: HTMLElement, name: string, desc: string): void {
  const item = document.createElement('div')
  item.className = 'setting-item'
  const n = document.createElement('div')
  n.className = 'setting-item-name'
  n.textContent = name
  const d = document.createElement('div')
  d.className = 'setting-item-description'
  d.textContent = desc
  item.append(n, d)
  el.appendChild(item)
}

describe('indexPluginSettings', () => {
  afterEach(() => {
    clearPluginSettingsIndex()
    vi.useRealTimers()
  })

  it('collects setting names and descriptions from a drawn tab and hides it again', async () => {
    const tab = createMockTab((el) => { drawSetting(el, 'Date format', 'How dates are shown') })
    const texts = await indexPluginSettings('p1', '1.0.0', tab)
    expect(texts).toEqual(['Date format', 'How dates are shown'])
    expect(tab.hide).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('[inert]')).toBeNull()
  })

  it('caches per plugin and version', async () => {
    const tab = createMockTab((el) => { drawSetting(el, 'A', 'b') })
    await indexPluginSettings('p2', '1.0.0', tab)
    await indexPluginSettings('p2', '1.0.0', tab)
    expect(tab.display).toHaveBeenCalledTimes(1)
    await indexPluginSettings('p2', '1.1.0', tab)
    expect(tab.display).toHaveBeenCalledTimes(2)
  })

  it('leaves a tab that is currently shown in the dialog alone', async () => {
    const tab = createMockTab((el) => { drawSetting(el, 'A', 'b') })
    document.body.appendChild(tab.containerEl)
    const texts = await indexPluginSettings('p3', '1.0.0', tab)
    expect(texts).toEqual([])
    expect(tab.display).not.toHaveBeenCalled()
    tab.containerEl.remove()
  })

  it('returns an empty list when the tab throws while drawing', async () => {
    const tab = createMockTab(() => { throw new Error('not ready') })
    await expect(indexPluginSettings('p4', '1.0.0', tab)).resolves.toEqual([])
  })
})
