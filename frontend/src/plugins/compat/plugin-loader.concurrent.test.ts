/**
 * Two callers that load or activate the same plugin at once (startup load plus Lazy Loader's
 * enablePlugin, a double toggle) must share one instance and one onload().
 */

import { describe, it, expect, vi } from 'vitest'
import { PluginLoader } from './plugin-loader'
import type { PluginManifest } from './manifest-parser'
import type { IAppShim } from './types'

vi.mock('../../utils/momentLocales', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/momentLocales')>()),
  loadAllMomentLocales: () => Promise.resolve(),
}))

const manifest: PluginManifest = { id: 'maps', name: 'Maps', version: '1.0.0', author: 'a', description: 'd' }

function createLoader(counts: { constructed: number; onload: number }): PluginLoader {
  return new PluginLoader({
    appShimFactory: () => ({ vault: {}, workspace: {}, metadataCache: {}, plugins: { plugins: {}, enabledPlugins: new Set(), getPlugin: () => undefined } }) as unknown as IAppShim,
    sandbox: { createContext: vi.fn(), startMonitoring: vi.fn(), stopMonitoring: vi.fn(), cleanup: vi.fn() },
    onStatusChange: vi.fn(),
    bundleEvaluator: async () => ({
      default: class MockPlugin {
        constructor() { counts.constructed++ }
        async onload() { counts.onload++; await new Promise((resolve) => setTimeout(resolve, 20)) }
        onunload() {}
      },
    }),
  })
}

describe('PluginLoader concurrent calls', () => {
  it('creates one instance and runs onload once for parallel load and activate calls', async () => {
    const counts = { constructed: 0, onload: 0 }
    const loader = createLoader(counts)

    const [first, second] = await Promise.all([
      loader.loadPlugin('maps', 'b', manifest),
      loader.loadPlugin('maps', 'b', manifest),
    ])
    await Promise.all([loader.activatePlugin('maps'), loader.activatePlugin('maps')])

    expect(first).toBe(second)
    expect(counts).toEqual({ constructed: 1, onload: 1 })
    expect(loader.getStatus('maps')).toBe('active')
  })

  it('reuses a plugin that is already loaded instead of replacing it', async () => {
    const counts = { constructed: 0, onload: 0 }
    const loader = createLoader(counts)

    const first = await loader.loadPlugin('maps', 'b', manifest)
    await loader.activatePlugin('maps')
    const second = await loader.loadPlugin('maps', 'b', manifest)

    expect(second).toBe(first)
    expect(counts.constructed).toBe(1)
  })

  it('loads a fresh instance after unload', async () => {
    const counts = { constructed: 0, onload: 0 }
    const loader = createLoader(counts)

    await loader.loadPlugin('maps', 'b', manifest)
    await loader.activatePlugin('maps')
    await loader.unloadPlugin('maps')
    await loader.loadPlugin('maps', 'b', manifest)

    expect(counts.constructed).toBe(2)
  })
})
