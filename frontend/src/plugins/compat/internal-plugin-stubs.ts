/**
 * Stubs for Obsidian core ("internal") plugins that third-party plugins reach into
 * through `app.internalPlugins.plugins.<id>` without a null check.
 *
 * Slatebase has no real graph view or quick-switcher class a plugin can instantiate or
 * subclass, so these stubs only satisfy the call paths real plugins use at load time.
 * Anything that would do real work logs through `warnNoOp` (never a silent no-op).
 * One definition, shared by `install-globals.ts` and `shims/app-shim.ts`.
 */
import { warnNoOp, warnOnce } from './log'
import { getActiveVaultShimRef } from './shims/vault-shim'
import { entriesToItems } from '../../state/bookmarksFile'
import { favoritesStore, onFavoritesChange, type FavoriteEntry } from '../../state/favoritesStore'
import { createEventSurface } from './event-system'
import { getCurrentPluginId } from './plugin-execution-context'
import { requestReveal } from '../../state/revealFileBridge'
import {
  getBasesViewRegistration,
  isBasesFeatureEnabled,
  listBasesViewIds,
  registerBasesView,
  unregisterBasesView,
  type BasesViewRegistration,
} from './bases-view-registry'
import { createGraphViewHandle, getGraphPluginOptions, writeGraphOptions } from './graph-engine'

type CommandApp = { commands?: { executeCommandById?: (id: string) => boolean } }

/** Runs a core command through the real command registry; warns when it is not registered. */
function runCoreCommand(commandId: string): boolean {
  const app = (window as unknown as { app?: CommandApp }).app
  const ran = app?.commands?.executeCommandById?.(commandId) === true
  if (!ran) warnOnce(`graph::command::${commandId}`, `[graph] Core command "${commandId}" is not registered yet; nothing opened.`)
  return ran
}

/**
 * `internalPlugins.plugins.graph`. `views.graph(leaf)` / `views.localgraph(leaf)` return a view
 * whose `engine` routes the node events of Slatebase's real graph (see `graph-engine.ts`), so
 * prototype patches such as Hover Editor's `onNodeHover` reach it. `instance.openGraphView()` /
 * `openLocalGraph()` run the core commands.
 */
export function createGraphInternalPluginStub(): Record<string, unknown> {
  const app = (): unknown => (window as unknown as { app?: unknown }).app
  const options = getGraphPluginOptions()
  return {
    enabled: true,
    _loaded: true,
    load: () => {},
    instance: {
      options,
      saveOptions: () => { void writeGraphOptions(options) },
      openGraphView: (_newLeaf?: boolean) => { runCoreCommand('graph:open') },
      openLocalGraph: (checking?: boolean): true | undefined => {
        if (checking) return true
        runCoreCommand('graph:open-local')
        return undefined
      },
    },
    views: {
      graph: (leaf: unknown) => createGraphViewHandle('graph', app(), leaf),
      localgraph: (leaf: unknown) => createGraphViewHandle('localgraph', app(), leaf),
    },
  }
}

/**
 * Modal class of the quick switcher. Hover Editor wraps `QuickSwitcherModal.prototype.open`
 * to add a "open in popover" shortcut. Slatebase's switcher is its own React component; `open()`
 * opens it, the rest of the modal API (`inputEl`, `chooser`) does not exist.
 */
class QuickSwitcherModalStub {
  /** Opens Slatebase's quick switcher (the `switcher:open` command); warns if the command is not registered. */
  open(): void {
    const commands = (window as unknown as { app?: { commands?: { executeCommandById?: (id: string) => boolean } } }).app?.commands
    if (!commands?.executeCommandById?.('switcher:open')) {
      warnNoOp('switcher', 'QuickSwitcherModal.open', 'The `switcher:open` command is not registered, so the quick switcher cannot be opened.')
    }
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
 * Obsidian's 30 core ("internal") plugin ids, each with whether Slatebase offers the feature.
 * Verified against `Object.keys(app.internalPlugins.plugins)` of Obsidian 1.16 with every
 * core plugin switched on. `true` = Slatebase has an equivalent feature, `false` = it has not
 * (no Obsidian Sync/Publish). Plugins look entries up without
 * null checks, so every id must exist.
 */
export const CORE_PLUGIN_ENABLED: Readonly<Record<string, boolean>> = {
  'file-explorer': true,
  'global-search': true,
  'switcher': false,
  'graph': false,
  'backlink': true,
  'canvas': false,
  'outgoing-link': true,
  'tag-pane': true,
  'footnotes': true,
  'properties': true,
  'page-preview': false,
  'daily-notes': true,
  'templates': false,
  'note-composer': true,
  'command-palette': true,
  'slash-command': true,
  'editor-status': true,
  'bookmarks': true,
  'zk-prefixer': true,
  'random-note': true,
  'outline': true,
  'word-count': true,
  'slides': false,
  'audio-recorder': true,
  'workspaces': true,
  'file-recovery': true,
  'publish': false,
  'sync': false,
  'bases': true,
  'webviewer': true,
}

/** Built-in Bases view types of Obsidian (+ Kanban since 1.14) with the names its view picker shows. */
const BUILT_IN_BASES_VIEWS: ReadonlyArray<{ id: string; name: string; icon: string }> = [
  { id: 'table', name: 'Table', icon: 'lucide-table' },
  { id: 'cards', name: 'Cards', icon: 'lucide-layout-grid' },
  { id: 'list', name: 'List', icon: 'lucide-list' },
  { id: 'kanban', name: 'Kanban', icon: 'lucide-columns-3' },
]

/**
 * A built-in registration entry. Obsidian's `bases.registrations.table` etc. hold `{ name, icon,
 * factory, options }` and plugins patch `factory` to wrap every table view (Advanced Canvas, Pretty
 * Properties). Slatebase draws these four types with its own React components, so there is no
 * factory call to wrap: the entry exists with the real shape, but changing it, or calling its
 * `factory`, has no effect on the rendered view and says so.
 */
function createBuiltInBasesRegistration(id: string, name: string, icon: string): BasesViewRegistration {
  const warnIgnored = (what: string): void => warnNoOp(
    'bases.registrations.' + id, what,
    'Slatebase draws the built-in Bases views itself, so patching them does not change how they render.',
  )
  const entry: BasesViewRegistration = {
    name,
    icon,
    factory: () => {
      warnIgnored('factory')
      throw new Error(`The built-in Bases view "${id}" is drawn by Slatebase and cannot be created through its factory.`)
    },
    options: () => [],
  }
  return new Proxy(entry, {
    // Plain assignment reaches this trap too (the proxy is the receiver), so one trap covers both.
    defineProperty(target, prop, descriptor) {
      warnIgnored('change ' + String(prop))
      return Reflect.defineProperty(target, prop, descriptor)
    },
  })
}

let builtInBasesRegistrations: Map<string, BasesViewRegistration> | null = null
function builtIns(): Map<string, BasesViewRegistration> {
  builtInBasesRegistrations ??= new Map(BUILT_IN_BASES_VIEWS.map((v) => [v.id, createBuiltInBasesRegistration(v.id, v.name, v.icon)]))
  return builtInBasesRegistrations
}

/**
 * `bases.instance.registrations`: Obsidian's id -> `{ name, icon, factory, options }` map of Bases
 * view types. It is a live view of the registry behind `Plugin.registerBasesView()`, plus the
 * built-in types. Assigning an entry registers the view for the calling plugin, deleting one
 * removes it (TaskNotes unregisters this way).
 */
function createBasesRegistrations(): Record<string, BasesViewRegistration> {
  const ids = (): string[] => [...builtIns().keys(), ...listBasesViewIds().filter((id) => !builtIns().has(id))]
  const lookup = (id: string): BasesViewRegistration | undefined => builtIns().get(id) ?? getBasesViewRegistration(id) ?? undefined
  return new Proxy({} as Record<string, BasesViewRegistration>, {
    get: (_t, prop) => (typeof prop === 'string' ? lookup(prop) : undefined),
    has: (_t, prop) => typeof prop === 'string' && lookup(prop) !== undefined,
    ownKeys: () => ids(),
    getOwnPropertyDescriptor: (_t, prop) => {
      const value = typeof prop === 'string' ? lookup(prop) : undefined
      return value === undefined ? undefined : { value, writable: true, enumerable: true, configurable: true }
    },
    set(_t, prop, value) {
      if (typeof prop !== 'string') return false
      if (builtIns().has(prop)) {
        warnNoOp('bases.registrations.' + prop, 'replace', 'Slatebase draws the built-in Bases views itself, so the replacement is ignored.')
        return true
      }
      registerBasesView(prop, value as BasesViewRegistration, getCurrentPluginId() ?? 'unknown')
      return true
    },
    deleteProperty(_t, prop) {
      if (typeof prop !== 'string') return true
      if (builtIns().has(prop)) {
        warnNoOp('bases.registrations.' + prop, 'delete', 'Slatebase draws the built-in Bases views itself, so they cannot be removed.')
        return true
      }
      unregisterBasesView(prop)
      return true
    },
  })
}

/** `file-explorer.instance.revealInFolder(file)`: selects the file or folder in Slatebase's explorer. */
function revealInFolder(file: { path?: string; children?: unknown } | null | undefined): void {
  if (!file || typeof file.path !== 'string') {
    warnOnce('file-explorer.revealInFolder.arg', '[file-explorer] revealInFolder() needs a file or folder; nothing was revealed.')
    return
  }
  const vaultId = activeVaultId()
  requestReveal(file.path, Array.isArray(file.children) ? 'folder' : 'file', vaultId ?? undefined)
}

type CoreEntry = { enabled: boolean; instance?: Record<string, unknown> }

/**
 * One `{ enabled, instance }` entry per id of {@link CORE_PLUGIN_ENABLED}; `instance` carries
 * the fields real plugins read. Spread it first, then add the richer stubs (graph, switcher,
 * bookmarks, canvas, ...) so they win.
 * - `bases`: `registrations` (see {@link createBasesRegistrations}).
 * - `file-explorer`: `revealInFolder`.
 * - `sync`: Slatebase has no Obsidian Sync; the instance reports that and is never syncing
 *   (Smart Connections reads `syncStatus.startsWith(...)` and `syncing`).
 */
export function createCoreInternalPlugins(): Record<string, CoreEntry> {
  const plugins: Record<string, CoreEntry> = {}
  for (const [id, enabled] of Object.entries(CORE_PLUGIN_ENABLED)) {
    plugins[id] = { enabled, instance: { options: {} } }
  }
  const bases: CoreEntry = { enabled: true, instance: { options: {}, registrations: createBasesRegistrations() } }
  // Plugins check `internalPlugins.plugins.bases.enabled`; it follows the server's `bases` toggle.
  Object.defineProperty(bases, 'enabled', { get: isBasesFeatureEnabled, enumerable: true, configurable: true })
  plugins['bases'] = bases
  plugins['file-explorer'] = { enabled: true, instance: { options: {}, revealInFolder } }
  plugins['sync'] = { enabled: false, instance: { options: {}, syncStatus: 'Sync is not available in Slatebase', syncing: false } }
  return plugins
}

/** The id of the vault the plugins currently run against, or null before one has loaded. */
function activeVaultId(): string | null {
  const vault = getActiveVaultShimRef() as { getRenderContext?: () => { vaultId: string } } | null
  return vault?.getRenderContext?.().vaultId ?? null
}

/** An item as `bookmarks.instance.items` holds it (the `.obsidian/bookmarks.json` shape). */
interface BookmarkItemShape {
  type: string
  path?: string
  subpath?: string
  query?: string
  title?: string
  items?: BookmarkItemShape[]
}

function currentEntries(): FavoriteEntry[] {
  const vaultId = activeVaultId()
  return vaultId === null ? [] : favoritesStore.getForVault(vaultId)
}

function currentItems(): BookmarkItemShape[] {
  const none = { entries: [], items: [], rawById: new Map() }
  return entriesToItems(currentEntries(), none).items as unknown as BookmarkItemShape[]
}

function flatten(items: BookmarkItemShape[]): BookmarkItemShape[] {
  return items.flatMap((item) => (item.type === 'group' ? flatten(item.items ?? []) : [item]))
}

/** The store entry an item stands for (same type, target and subpath), or undefined. */
function findEntry(item: BookmarkItemShape): FavoriteEntry | undefined {
  return currentEntries().find((entry) => {
    const type = entry.type ?? 'file'
    if (item.type === 'search') return type === 'search' && entry.searchQuery === item.query
    if (item.type === 'group') return type === 'group' && (entry.label ?? '') === (item.title ?? '')
    if (item.type !== 'file' || entry.path !== item.path) return false
    const subpath = item.subpath ?? ''
    if (subpath === '') return type === 'file'
    return subpath.startsWith('#^')
      ? type === 'block' && entry.blockId === subpath.slice(2)
      : type === 'heading' && entry.heading === subpath.slice(1)
  })
}

/**
 * `internalPlugins.plugins.bookmarks`: Obsidian's Bookmarks core plugin, backed by Slatebase's
 * bookmark store (the same data as `.obsidian/bookmarks.json` and the sidebar). `instance.items`
 * has the file's shape (groups nest in `items`), `getBookmarks()` lists the non-group items, and
 * `addItem`/`removeItem`/`bookmarkFile` write through the store. The `changed` event fires on
 * every change of the store. `addItem(item, parent)` cannot target a group: the item lands on
 * the top level, with a warning.
 */
export function createBookmarksInternalPluginStub(): Record<string, unknown> {
  const events = createEventSurface()
  let unsubscribe: (() => void) | null = null
  const notify = (): void => events.trigger('changed')
  const withVault = (action: string, run: (vaultId: string) => void): void => {
    const vaultId = activeVaultId()
    if (vaultId === null) {
      warnOnce('bookmarks.' + action + '.novault', `[bookmarks] ${action}() ignored: no vault is open.`)
      return
    }
    run(vaultId)
  }
  const instance = {
    options: {},
    get items(): BookmarkItemShape[] { return currentItems() },
    ...events,
    // Subscribe to the store only once somebody listens
    on(event: string, callback: (...args: unknown[]) => void, context?: unknown) {
      if (unsubscribe === null) unsubscribe = onFavoritesChange(notify)
      return events.on(event, callback, context)
    },
    getBookmarks: (): BookmarkItemShape[] => flatten(currentItems()),
    getItemTitle(item: BookmarkItemShape): string {
      if (item.title !== undefined && item.title !== '') return item.title
      if (item.type === 'search') return item.query ?? ''
      const name = (item.path ?? '').split('/').pop() ?? ''
      return name.replace(/\.md$/, '') + (item.subpath ?? '')
    },
    addItem(item: BookmarkItemShape, parent?: unknown): void {
      if (parent !== undefined && parent !== null) {
        warnOnce('bookmarks.addItem.parent', '[bookmarks] addItem(item, parent): groups are not supported as a target; the item is added on the top level.')
      }
      withVault('addItem', (vaultId) => {
        const subpath = item.subpath ?? ''
        if (item.type === 'search') favoritesStore.addSearchBookmark(vaultId, item.query ?? '', false, false)
        else if (item.type === 'group') favoritesStore.addGroup(vaultId, item.title ?? '')
        else if (item.type === 'file' && item.path !== undefined) {
          if (subpath.startsWith('#^')) favoritesStore.addBlockBookmark(vaultId, item.path, subpath.slice(2))
          else if (subpath.startsWith('#')) favoritesStore.addHeadingBookmark(vaultId, item.path, subpath.slice(1))
          else favoritesStore.add(vaultId, item.path)
        } else {
          warnOnce('bookmarks.addItem.' + item.type, `[bookmarks] addItem(): type "${item.type}" is not supported by Slatebase; nothing was added.`)
        }
      })
    },
    removeItem(item: BookmarkItemShape): void {
      withVault('removeItem', (vaultId) => {
        const entry = findEntry(item)
        if (entry !== undefined) favoritesStore.removeById(vaultId, entry.id)
      })
    },
    bookmarkFile(file: { path: string }): void {
      withVault('bookmarkFile', (vaultId) => favoritesStore.add(vaultId, file.path))
    },
    onItemsChanged(_saveData?: boolean): void { notify() },
  }
  return { enabled: true, _loaded: true, load: () => {}, instance }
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
