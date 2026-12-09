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

  it('does not cache a failed or empty probe, so the next search tries again', async () => {
    let calls = 0
    const tab = createMockTab((el) => {
      calls += 1
      if (calls === 1) throw new Error('not ready')
      drawSetting(el, 'Date format', 'How dates are shown')
    })
    expect(await indexPluginSettings('p5', '1.0.0', tab)).toEqual([])
    expect(await indexPluginSettings('p5', '1.0.0', tab)).toEqual(['Date format', 'How dates are shown'])
    expect(tab.display).toHaveBeenCalledTimes(2)
  })

  it('does not leave the plugin DOM behind after reading it', async () => {
    const tab = createMockTab((el) => { drawSetting(el, 'A', 'b') })
    await indexPluginSettings('p6', '1.0.0', tab)
    expect(tab.containerEl.childElementCount).toBe(0)
  })

  it('does not hide or empty a tab that the settings dialog took while it was probed', async () => {
    const tab = createMockTab((el) => { drawSetting(el, 'A', 'b') })
    const dialog = document.createElement('div')
    document.body.appendChild(dialog)
    tab.display.mockImplementation(() => {
      drawSetting(tab.containerEl, 'A', 'b')
      // the dialog mounts the tab while the probe waits
      setTimeout(() => { dialog.appendChild(tab.containerEl) }, 50)
    })
    expect(await indexPluginSettings('p7', '1.0.0', tab)).toEqual([])
    expect(tab.hide).not.toHaveBeenCalled()
    expect(tab.containerEl.parentElement).toBe(dialog)
    expect(tab.containerEl.childElementCount).toBeGreaterThan(0)
    dialog.remove()
  })
})