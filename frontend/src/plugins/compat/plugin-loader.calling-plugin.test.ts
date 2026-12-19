import { describe, it, expect, afterEach, vi } from 'vitest'
import { getCallingPluginId, registerBundleUrl } from './plugin-loader'
import { withPluginContext } from './plugin-execution-context'

function stackWith(...urls: string[]): void {
  const lines = urls.map((u) => `    at f (${u}:3:4)`).join('\n')
  class FakeError { stack = `Error\n    at app (http://localhost/x.ts:1:1)\n${lines}` }
  vi.stubGlobal('Error', FakeError)
}

describe('getCallingPluginId', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('names the plugin of the second bundle frame, skipping window.require itself', () => {
    registerBundleUrl('blob:http://localhost/first', 'first')
    registerBundleUrl('blob:http://localhost/operon', 'operon')
    stackWith('blob:http://localhost/first', 'blob:http://localhost/operon')
    expect(withPluginContext('base-graph', () => getCallingPluginId())).toBe('operon')
  })

  it('falls back to the ambient plugin when no bundle frame is on the stack', () => {
    expect(withPluginContext('cal', () => getCallingPluginId())).toBe('cal')
  })
})
