/**
 * Stubs for Obsidian core ("internal") plugins that third-party plugins reach into
 * through `app.internalPlugins.plugins.<id>` without a null check.
 *
 * Slatebase has no real graph view or quick-switcher class a plugin can instantiate or
 * subclass, so these stubs only satisfy the call paths real plugins use at load time.
 * Anything that would do real work logs through `warnNoOp` (never a silent no-op).
 * One definition, shared by `install-globals.ts` and `shims/app-shim.ts`.
 */
import { warnNoOp } from './log'
import { createEventSurface } from './event-system'

/**
 * Engine class of Obsidian's graph view. Hover Editor patches
 * `localgraph(leaf).engine.constructor.prototype.onNodeHover` to open a popover for
 * unresolved nodes; Slatebase draws its own graph, so nothing ever calls these.
 */
class GraphEngineStub {
  onNodeHover(): void {
    warnNoOp('graph', 'engine.onNodeHover', 'Slatebase has no Obsidian graph engine; hovering does nothing.')
  }

  onNodeUnhover(): void {
    warnNoOp('graph', 'engine.onNodeUnhover', 'Slatebase has no Obsidian graph engine.')
  }
}

function createGraphViewStub(kind: 'graph' | 'localgraph'): Record<string, unknown> {
  // `renderer` is optional in Obsidian's own shape (plugins use `renderer?.worker`).
  warnNoOp(kind, 'views.' + kind + '()', 'Slatebase returns an inert view; the Obsidian graph is not available to plugins.')
  return { engine: new GraphEngineStub() }
}

/** `internalPlugins.plugins.graph`: `views.graph(leaf)` / `views.localgraph(leaf)` return an inert view. */
export function createGraphInternalPluginStub(): Record<string, unknown> {
  return {
    enabled: false,
    _loaded: true,
    load: () => {},
    instance: { options: {} },
    views: {
      graph: (_leaf: unknown) => createGraphViewStub('graph'),
      localgraph: (_leaf: unknown) => createGraphViewStub('localgraph'),
    },
  }
}

/**
 * Modal class of the quick switcher. Hover Editor wraps `QuickSwitcherModal.prototype.open`
 * to add a "open in popover" shortcut. Slatebase's switcher is its own React component, so
 * nothing instantiates this class.
 */
class QuickSwitcherModalStub {
  open(): void {
    warnNoOp('switcher', 'QuickSwitcherModal.open', 'Slatebase\'s quick switcher is not an Obsidian modal; use the command palette command instead.')
  }
}

/** `internalPlugins.plugins.switcher`: exposes `instance.QuickSwitcherModal` as a class. */
export function createSwitcherInternalPluginStub(): Record<string, unknown> {
  return {
    enabled: false,
    instance: { QuickSwitcherModal: QuickSwitcherModalStub, options: {} },
  }
}

/**
 * `internalPlugins.plugins.bookmarks`: Obsidian's Bookmarks core plugin. Metadata Menu calls
 * `getPluginById('bookmarks').instance.on('changed', …)` in onload(). Slatebase keeps bookmarks
 * in its own store and does not expose them through this API, so the instance is empty and
 * its events never fire.
 */
export function createBookmarksInternalPluginStub(): Record<string, unknown> {
  return ensureInstanceEvents('bookmarks', {
    enabled: false,
    instance: {
      options: {},
      items: [] as unknown[],
      getItemsByType: (_type: string): unknown[] => {
        warnNoOp('bookmarks', 'getItemsByType', 'Slatebase does not expose its bookmarks to plugins; the list is empty.')
        return []
      },
    },
  })
}

const INSTANCE_EVENT_METHODS = ['on', 'off', 'offref', 'trigger'] as const

/**
 * Obsidian's core plugin instances are `Events` objects, and plugins subscribe to them
 * (`getPluginById(id).instance.on('changed', …)`). Adds a working event surface to an instance
 * that lacks one, as non-enumerable properties. The events never fire on their own (Slatebase
 * has no matching source), so the first subscription per plugin id logs a warning.
 */
export function ensureInstanceEvents<T extends { instance?: unknown }>(id: string, plugin: T): T {
  const instance = plugin.instance
  if (instance === null || typeof instance !== 'object') return plugin
  const target = instance as Record<string, unknown>
  if (typeof target['on'] === 'function') return plugin
  const surface = createEventSurface()
  for (const name of INSTANCE_EVENT_METHODS) {
    Object.defineProperty(target, name, {
      configurable: true,
      writable: true,
      enumerable: false,
      value: name === 'on'
        ? (...args: Parameters<typeof surface.on>) => {
            warnNoOp('internalPlugins.' + id, 'instance.on', 'Slatebase never emits events for this core plugin; the listener will not be called.')
            return surface.on(...args)
          }
        : surface[name],
    })
  }
  return plugin
}
