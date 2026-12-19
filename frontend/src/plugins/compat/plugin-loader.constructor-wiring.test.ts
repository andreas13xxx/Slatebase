/**
 * A plugin may call addCommand()/registerView() from its constructor or class fields. The wiring from
 * PluginProvider must already be on the instance then, not only after `new` returns; before that, the
 * call hit the base-class stub and the command was silently not registered.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { installObsidianGlobals } from './install-globals'
import { PluginLoader } from './plugin-loader'
import type { PluginLoaderDeps } from './plugin-loader'
import type { PluginManifest } from './manifest-parser'
import type { IAppShim, IPluginSandbox } from './types'

type PluginLike = { addCommand(cmd: { id: string; name: string }): unknown; registerView(type: string, creator: unknown): void }

const manifest: PluginManifest = {
  id: 'early-plugin', name: 'Early Plugin', version: '1.0.0', minAppVersion: '0.15.0', description: '', author: 'test', isDesktopOnly: false,
}

function createLoader(bundleEvaluator: PluginLoaderDeps['bundleEvaluator'], onPluginInstantiated: NonNullable<PluginLoaderDeps['onPluginInstantiated']>): PluginLoader {
  const sandbox: IPluginSandbox = { createContext: vi.fn(), startMonitoring: vi.fn(), stopMonitoring: vi.fn(), cleanup: vi.fn() }
  return new PluginLoader({
    appShimFactory: () => ({ vault: {}, workspace: {}, metadataCache: {}, plugins: { plugins: {}, enabledPlugins: new Set(), getPlugin: () => undefined } }) as unknown as IAppShim,
    sandbox,
    onStatusChange: vi.fn(),
    bundleEvaluator,
    onPluginInstantiated,
  })
}

describe('Plugin wiring during construction', { timeout: 30_000 }, () => {
  beforeEach(() => {
    installObsidianGlobals()
  })

  function setup(onConstruct: (self: PluginLike) => void) {
    const Plugin = (window as unknown as { obsidian: { Plugin: new (app: unknown, manifest: unknown) => PluginLike } }).obsidian.Plugin
    const added: string[] = []
    const hook = vi.fn((_id: string, instance: unknown) => {
      ;(instance as PluginLike).addCommand = (cmd) => { added.push(cmd.id); return cmd }
    })
    const loader = createLoader(async () => ({
      default: class extends Plugin {
        constructor(app: unknown, m: unknown) {
          super(app, m)
          onConstruct(this)
        }
      },
    }), hook)
    return { loader, added, hook }
  }

  it('registers a command added from the constructor', async () => {
    const { loader, added } = setup((self) => { self.addCommand({ id: 'early', name: 'Early' }) })
    await loader.loadPlugin('early-plugin', 'bundle', manifest)
    expect(added).toEqual(['early'])
  })

  it('registers a command added from a class field', async () => {
    const Plugin = (window as unknown as { obsidian: { Plugin: new (app: unknown, manifest: unknown) => PluginLike } }).obsidian.Plugin
    const added: string[] = []
    const loader = createLoader(async () => ({
      default: class extends Plugin {
        readonly cmd = this.addCommand({ id: 'field', name: 'Field' })
      },
    }), (_id, instance) => {
      ;(instance as unknown as PluginLike).addCommand = (cmd) => { added.push(cmd.id); return cmd }
    })
    await loader.loadPlugin('early-plugin', 'bundle', manifest)
    expect(added).toEqual(['field'])
  })

  it('wires the instance only once', async () => {
    const { loader, hook } = setup(() => {})
    await loader.loadPlugin('early-plugin', 'bundle', manifest)
    expect(hook).toHaveBeenCalledTimes(1)
  })

  it('still wires a plugin whose constructor skips super(app, manifest) details', async () => {
    const Plugin = (window as unknown as { obsidian: { Plugin: new (app: unknown, manifest: unknown) => PluginLike } }).obsidian.Plugin
    const hook = vi.fn()
    const loader = createLoader(async () => ({
      default: class extends Plugin {
        constructor(app: unknown) { super(app, undefined) }
      },
    }), hook)
    await loader.loadPlugin('early-plugin', 'bundle', manifest)
    expect(hook).toHaveBeenCalledTimes(1)
  })
})
