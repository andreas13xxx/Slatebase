/**
 * BasesViewRegistry — Obsidian-compatible `Plugin.registerBasesView()` backing store.
 *
 * Bases is Obsidian's database/table view over a vault's metadata (`.base`
 * files, API since 1.10.0). Slatebase renders `.base` files itself with its
 * own built-in table (see `components/bases/`), but Obsidian also lets a
 * third-party plugin contribute its OWN Bases view type (a card view, a
 * calendar view, …) via `Plugin.registerBasesView(viewId, registration)`.
 *
 * This module is the registry those registrations land in — the same
 * module-level `Map` pattern as `view-registry.ts`/`embed-registry.ts`.
 * `BasesView.tsx` consults it: when a `.base` file's active view `type`
 * matches a registration here, the plugin's factory is called and its view is
 * mounted (via `BasesPluginViewHost`) instead of the built-in table; when it
 * does not, the built-in table renders unchanged.
 *
 * Registrations are per-plugin so they can be torn down on plugin
 * deactivation (`clearForPlugin`) and on vault switch (`resetForVault`),
 * mirroring every other per-plugin registry.
 *
 * @module bases-view-registry
 */

import { warnOnce } from './log'

/**
 * A view instance a plugin's factory produces. Mirrors the lifecycle surface
 * of Obsidian's `BasesView` (which `extends Component`): `load()` runs
 * `onload()`, `unload()` runs `onunload()`, and `onDataUpdated()` is called
 * whenever fresh query data is available. `type` is the view-type id. The
 * remaining Bases-specific fields (`app`, `config`, `allProperties`, `data`)
 * are written onto the instance by the host before `onDataUpdated()` — we
 * keep the shape loose here because the concrete classes live in
 * `install-globals.ts` and plugin subclasses add their own fields.
 */
export interface BasesViewInstance {
  type?: string
  load?(): void
  unload?(): void
  onload?(): void
  onunload?(): void
  onDataUpdated?(): void
  [key: string]: unknown
}

/**
 * The factory a plugin passes to `registerBasesView`. Obsidian's
 * `BasesViewFactory = (controller: QueryController, containerEl: HTMLElement)
 * => BasesView`. The `controller` is the opaque `QueryController` the view
 * reads its data through; `containerEl` is the scoped element to render into.
 */
export type BasesViewFactory = (controller: unknown, containerEl: HTMLElement) => BasesViewInstance

/**
 * The registration object. Mirrors Obsidian's `BasesViewRegistration`:
 * a user-facing `name`, an `icon` for the view selector, the `factory`, and
 * optional `options` describing per-view config controls (unused by Slatebase
 * today — we render the view, not an options toolbar — but preserved so a
 * plugin that supplies it is not treated as incompatible).
 *
 * Deliberate deviation from `obsidian.d.ts` (verified against 1.10.0): the
 * official `BasesViewRegistration.icon` is REQUIRED (`icon: IconName`); we keep
 * it OPTIONAL. A compat surface must be more lenient than the spec, not
 * stricter — a plugin that omits `icon` (against the typed contract) still
 * registers rather than being silently dropped. The view selector falls back
 * to the view-type id when no icon is given.
 */
export interface BasesViewRegistration {
  name: string
  icon?: string
  factory: BasesViewFactory
  options?: (config: unknown) => unknown[]
}

/** A registration plus the id of the plugin that owns it. */
interface OwnedRegistration {
  registration: BasesViewRegistration
  pluginId: string
}

/** view-type id → { registration, pluginId }. Module-level, shared across the app. */
const registrations = new Map<string, OwnedRegistration>()

/**
 * Registry change signal. The registry is filled asynchronously as plugins
 * load, so a component that already read `hasBasesViewRegistration(type)` (and
 * cached the answer in a memo) would otherwise never notice a later
 * registration — e.g. an open `.base` with `type: map` keeps showing the table
 * fallback after the Maps plugin registers `map`, because the backend's
 * `vault:change` excludes the tab that triggered the install. Consumers
 * subscribe to re-read when this version bumps.
 */
const listeners = new Set<() => void>()
let registryVersion = 0
function notify(): void {
  registryVersion++
  for (const cb of listeners) cb()
}

/** Subscribe to registry changes (register/clear/reset). Returns an unsubscribe. */
export function subscribeBasesViewRegistry(callback: () => void): () => void {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}

/** Monotonic version, bumped on every registry change — a `useSyncExternalStore` snapshot. */
export function getBasesViewRegistryVersion(): number {
  return registryVersion
}

/** Whether the server's `bases` feature toggle is on (set by `PluginProvider`; on until told otherwise). */
let basesFeatureEnabled = true

/** Mirrors the `bases` feature toggle for `registerBasesView()` and the `bases` core plugin stub. */
export function setBasesFeatureEnabled(enabled: boolean): void {
  basesFeatureEnabled = enabled
}

/** The `bases` feature toggle as last set by `PluginProvider`. */
export function isBasesFeatureEnabled(): boolean {
  return basesFeatureEnabled
}

/**
 * Register a Bases view type under `viewId`. Returns `true` if it was stored,
 * `false` if the id was already taken (Obsidian's `registerBasesView` returns
 * a boolean; a duplicate id does not overwrite the earlier registration) or
 * Bases is switched off (Obsidian: "false if bases are not enabled in this vault").
 */
export function registerBasesView(viewId: string, registration: BasesViewRegistration, pluginId: string): boolean {
  if (!basesFeatureEnabled) {
    warnOnce(`BasesViewRegistry.disabled:${pluginId}:${viewId}`, `[BasesViewRegistry] Plugin "${pluginId}" registered Bases view "${viewId}", but the "bases" feature is switched off on this server; not registered.`)
    return false
  }
  if (!viewId || typeof registration?.factory !== 'function') {
    warnOnce(`BasesViewRegistry.invalid:${pluginId}:${viewId}`, `[BasesViewRegistry] Plugin "${pluginId}" called registerBasesView with an invalid id or factory; ignored.`)
    return false
  }
  if (registrations.has(viewId)) {
    warnOnce(`BasesViewRegistry.dup:${viewId}`, `[BasesViewRegistry] Bases view type "${viewId}" is already registered; the later registration from "${pluginId}" is ignored.`)
    return false
  }
  registrations.set(viewId, { registration, pluginId })
  notify()
  return true
}

/** Look up a registration by its view-type id, or `null` when none matches. */
export function getBasesViewRegistration(viewId: string): BasesViewRegistration | null {
  return registrations.get(viewId)?.registration ?? null
}

/**
 * Look up a registration together with its owning plugin id — needed by the
 * host component so the mounted view's container can carry the right
 * `data-plugin-id` for CSS scoping. Returns `null` when none matches.
 */
export function getBasesViewRegistrationWithOwner(viewId: string): { registration: BasesViewRegistration; pluginId: string } | null {
  const owned = registrations.get(viewId)
  return owned ? { registration: owned.registration, pluginId: owned.pluginId } : null
}

/** True if any plugin has registered a Bases view type under `viewId`. */
export function hasBasesViewRegistration(viewId: string): boolean {
  return registrations.has(viewId)
}

/** All registered view-type ids with their display names, for a view switcher. */
export function listBasesViewRegistrations(): Array<{ viewId: string; name: string; icon?: string }> {
  return Array.from(registrations.entries()).map(([viewId, { registration }]) => {
    const entry: { viewId: string; name: string; icon?: string } = { viewId, name: registration.name }
    if (registration.icon !== undefined) entry.icon = registration.icon
    return entry
  })
}

/** All registered view-type ids, in registration order. */
export function listBasesViewIds(): string[] {
  return Array.from(registrations.keys())
}

/** Remove one registration (a plugin deleting its entry from `bases.registrations`). Returns whether it existed. */
export function unregisterBasesView(viewId: string): boolean {
  const removed = registrations.delete(viewId)
  if (removed) notify()
  return removed
}

/** Remove every registration owned by one plugin (on plugin deactivation). */
export function clearForPlugin(pluginId: string): void {
  let changed = false
  for (const [viewId, owned] of registrations) {
    if (owned.pluginId === pluginId) { registrations.delete(viewId); changed = true }
  }
  if (changed) notify()
}

/** Clear all registrations (on vault switch / test reset). */
export function resetForVault(): void {
  const had = registrations.size > 0
  registrations.clear()
  if (had) notify()
}
