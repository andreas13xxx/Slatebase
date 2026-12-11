import { describe, expect, it } from 'vitest'
import { withPluginContext } from './plugin-execution-context'
import { installObsidianGlobals } from './install-globals'

// Regression: Smart Connections' "Getting Started" modal builds an Electron `<webview>`, which a browser never draws.
describe('<webview> created by a plugin', () => {
  it('becomes a sandboxed iframe', () => {
    installObsidianGlobals()
    const el = withPluginContext('p1', () => document.createElement('webview'))
    expect(el.tagName).toBe('IFRAME')
    expect(el.getAttribute('sandbox')).not.toContain('allow-same-origin')
    expect(el.getAttribute('referrerpolicy')).toBe('no-referrer')
  })

  it('also works after the plugin context is gone (modal opened from a timer)', () => {
    installObsidianGlobals()
    expect(document.createElement('webview').tagName).toBe('IFRAME')
  })
})
