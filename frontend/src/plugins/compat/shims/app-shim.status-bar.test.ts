import { describe, expect, it } from 'vitest'
import { AppShim } from './app-shim'

// Regression: `app.statusBar` was a truthy no-op function, so feature detection took the wrong branch.
describe('AppShim.statusBar', () => {
  it('exposes the real status bar element, or null when it is not mounted', () => {
    const shim = new AppShim({ vault: {}, workspace: {}, metadataCache: {}, pluginId: 'p' } as never)
    expect(shim.statusBar.containerEl).toBeNull()
    const footer = document.createElement('footer')
    footer.className = 'status-bar'
    document.body.appendChild(footer)
    expect(shim.statusBar.containerEl).toBe(footer)
    footer.remove()
  })
})
