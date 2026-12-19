/**
 * The element addRibbonIcon() returns is the one the toolbar shows, built like Obsidian's ribbon
 * element. Plugins hide it, re-icon it and reach its SVG through firstElementChild (Sync Engine hides
 * its stop button while idle this way).
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { addRibbonIcon, clearAllRibbonIcons, getRibbonIcons } from './ribbon-icon-registry'

describe('addRibbonIcon element', () => {
  beforeAll(() => installObsidianGlobals())
  afterEach(() => clearAllRibbonIcons())

  it('carries Obsidian ribbon classes and the plugin scope', () => {
    const el = addRibbonIcon('demo', 'square', 'Stop', () => {})
    expect(el.classList.contains('side-dock-ribbon-action')).toBe(true)
    expect(el.classList.contains('clickable-icon')).toBe(true)
    expect(el.getAttribute('data-plugin-id')).toBe('demo')
  })

  it('is the element stored for the toolbar', () => {
    const el = addRibbonIcon('demo', 'square', 'Stop', () => {})
    expect(getRibbonIcons()[0]?.element).toBe(el)
  })

  it('gets its icon through setIcon', async () => {
    const el = addRibbonIcon('demo', 'square', 'Stop', () => {})
    await expect.poll(() => el.firstElementChild?.tagName.toLowerCase()).toBe('svg')
  })
})
