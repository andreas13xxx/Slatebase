import { describe, it, expect } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { OBSIDIAN_API_VERSION } from './obsidian-api-extensions'
import { getMetadataTypeManager } from './metadata-type-manager'

installObsidianGlobals()
type Ctor = new (...a: unknown[]) => Record<string, unknown>
const g = (n: string): Ctor => (window.obsidian as unknown as Record<string, Ctor>)[n]!

describe('obsidian.d.ts 1.16.0 gaps', () => {
  it('reports API version 1.16.0', () => {
    expect(OBSIDIAN_API_VERSION).toBe('1.16.0')
  })

  it('Node.constructorWin and Event.constructorWin return the owner window', () => {
    const el = document.createElement('div') as unknown as { constructorWin: Window }
    expect(el.constructorWin).toBe(window)
    const text = document.createTextNode('x') as unknown as { constructorWin: Window }
    expect(text.constructorWin).toBe(window)
    expect((document as unknown as { constructorWin: Window }).constructorWin).toBe(window)
    const evt = new Event('click') as unknown as { constructorWin: Window }
    expect(evt.constructorWin).toBe(window)
  })

  it('Plugin.registerPropertyType assigns a type in the metadataTypeManager overlay', () => {
    const plugin = new (g('Plugin'))({}, { id: 'prop-plugin', name: 'P', version: '1.0.0' }) as unknown as {
      registerPropertyType(name: string, type: string): void
      manifest: { id: string }
    }
    plugin.manifest = { id: 'prop-plugin' }
    plugin.registerPropertyType('Budget', 'number')
    const m = getMetadataTypeManager()
    expect(m.getAssignedWidget('budget')).toBe('number')
    m.unregisterPluginPropertyTypes('prop-plugin')
    expect(m.getAssignedWidget('budget')).toBeNull()
  })
})
