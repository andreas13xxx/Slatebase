import { describe, it, expect, beforeAll } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import './setting-tab'

/** Behaviour checks of Setting / Modal / Menu against Obsidian's documented behaviour. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
let ob: Any

beforeAll(() => {
  installObsidianGlobals()
  ob = (window as Any).obsidian
})

describe('Setting', () => {
  it('addExtraButton keeps Obsidian classes and uses aria-label for the tooltip', () => {
    const host = document.createElement('div')
    let btn: HTMLElement | undefined
    new ob.Setting(host).addExtraButton((b: Any) => {
      b.setTooltip('tip')
      btn = b.extraSettingsEl
    })
    expect(btn?.classList.contains('extra-setting-button')).toBe(true)
    expect(btn?.classList.contains('clickable-icon')).toBe(true)
    expect(btn?.getAttribute('aria-label')).toBe('tip')
    expect(btn?.hasAttribute('title')).toBe(false)
  })

  it('clear() drops the components as well as the controls', () => {
    const setting = new ob.Setting(document.createElement('div')).addText(() => {}).addToggle(() => {})
    expect(setting.components).toHaveLength(2)
    setting.clear()
    expect(setting.components).toHaveLength(0)
    expect(setting.controlEl.childElementCount).toBe(0)
  })
})

describe('Menu', () => {
  it('clicking an item closes the menu and runs its callback once', () => {
    const menu: Any = new ob.Menu()
    let calls = 0
    let hidden = 0
    menu.onHide(() => { hidden++ })
    menu.addItem((i: Any) => i.setTitle('Run').onClick(() => { calls++ }))
    menu.showAtPosition({ x: 0, y: 0 })
    const item = document.querySelector('.menu .menu-item') as HTMLElement
    item.click()
    expect(calls).toBe(1)
    expect(hidden).toBe(1)
    expect(document.querySelector('.menu-overlay')).toBeNull()
  })

  it('a disabled item does not run its callback', () => {
    const menu: Any = new ob.Menu()
    let calls = 0
    menu.addItem((i: Any) => i.setTitle('No').setDisabled(true).onClick(() => { calls++ }))
    menu.showAtPosition({ x: 0, y: 0 })
    ;(document.querySelector('.menu .menu-item') as HTMLElement).click()
    menu.hide()
    expect(calls).toBe(0)
  })
})

describe('Modal', () => {
  it('runs onOpen once and onClose once, even if closed twice', () => {
    const calls: string[] = []
    class M extends ob.Modal {
      onOpen() { calls.push('open') }
      onClose() { calls.push('close') }
    }
    const m: Any = new M({})
    m.open()
    m.close()
    m.close()
    expect(calls).toEqual(['open', 'close'])
    expect(document.body.contains(m.containerEl)).toBe(false)
  })

  it('closes on backdrop mousedown and on Escape', () => {
    const a: Any = new ob.Modal({})
    a.open()
    a.containerEl.querySelector('.modal-bg').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(a.isShown()).toBe(false)
    const b: Any = new ob.Modal({})
    b.open()
    b.containerEl.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(b.isShown()).toBe(false)
  })
})

describe('app.setting.openTabById', () => {
  it('opens the settings at the plugin page for a plugin tab and reports false for unknown ids', async () => {
    const { createSettingController } = await import('./app-internals')
    const { SettingTabRegistry } = await import('./setting-tab-registry')
    const { takePluginRevealRequest } = await import('../../state/settingsSearchTarget')
    const registry = new SettingTabRegistry()
    registry.register('my-plugin', {} as never)
    const events: unknown[] = []
    const listen = (e: Event): void => { events.push((e as CustomEvent).detail) }
    window.addEventListener('slatebase:open-settings', listen)
    const setting = createSettingController()
    expect(setting.openTabById('my-plugin')).toBe(true)
    expect(events).toEqual([{ category: 'vault', section: 'plugins' }])
    expect(takePluginRevealRequest()).toEqual({ pluginId: 'my-plugin', text: '' })
    expect(setting.openTabById('editor')).toBe(false)
    window.removeEventListener('slatebase:open-settings', listen)
    registry.clear()
  })
})
