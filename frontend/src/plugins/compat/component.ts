/**
 * Component — Obsidian's base class for lifecycle management.
 *
 * Views, plugins, menus and other managed objects extend it. Provides `load`, `unload`, `addChild`,
 * `removeChild`, `register`, `registerEvent`, `registerInterval` and `registerDomEvent`; everything
 * registered through it is released on `unload()`.
 *
 * Lives in its own module (not inside `installObsidianGlobals()`) so classes that must extend it at
 * import time, such as `Menu`, can do so; `install-globals.ts` publishes this class as
 * `window.obsidian.Component`.
 *
 * @module component
 */

import type { EventRef } from './types'
import { containAsyncLoad, containAsyncUnload } from './async-lifecycle'
import { isOwnedEventRef, offrefAtOwner } from './event-system'
import { debugOnce } from './log'
import { getCurrentPluginId, withPluginContext } from './plugin-execution-context'

export class Component {
  private _children: unknown[] = []
  private _loaded: boolean = false
  private _events: Array<{ target: EventTarget; event: string; handler: EventListenerOrEventListenerObject }> = []
  private _intervals: number[] = []
  private _cleanups: Array<() => void> = []
  private _eventRefs: EventRef[] = []

  load(): void {
    this._loaded = true
    containAsyncLoad(this.constructor?.name || 'Component', this.onload())
  }
  /**
   * Host-only: marks the component as loaded without running `onload()` (double-underscore name so it cannot clash
   * with a plugin's own members, and is not part of Obsidian's API). PluginLoader calls `onload()` itself (it needs the
   * returned promise, a timeout and the plugin execution context), so it uses this to give `addChild` Obsidian's
   * semantics: a child added during or after `onload()` is loaded at once. Without it a plugin's `_loaded` stays
   * false and its children (Style Settings' markup tree, views, settings tabs) are never loaded.
   */
  __markLoadedByHost(): void {
    this._loaded = true
  }
  onload(): void {}
  unload(): void {
    this._loaded = false
    // Clean up registered intervals
    for (const id of this._intervals) clearInterval(id)
    this._intervals = []
    // Clean up registered DOM events
    for (const { target, event, handler } of this._events) {
      target.removeEventListener(event, handler)
    }
    this._events = []
    // Deregister listeners handed to registerEvent()
    for (const ref of this._eventRefs) offrefAtOwner(ref)
    this._eventRefs = []
    // Run cleanup callbacks
    for (const fn of this._cleanups) { try { fn() } catch { /* ignore */ } }
    this._cleanups = []
    // Unload children
    for (const child of this._children) {
      if (child && typeof child === 'object' && 'unload' in child) {
        // A child whose unload() is async (or whose onunload() is, for a
        // child that isn't one of ours) must not leak an uncaught rejection.
        containAsyncUnload(undefined, 'child component', (child as { unload: () => unknown }).unload())
      }
    }
    this._children = []
    // Parked on the instance so PluginLoader.deactivatePlugin() can await an
    // async onunload() before the sandbox is torn down underneath it.
    containAsyncUnload(this, this.constructor?.name || 'Component', this.onunload())
  }
  onunload(): void {}
  addChild<T>(child: T): T {
    this._children.push(child)
    if (this._loaded && child && typeof child === 'object' && 'load' in child) {
      (child as { load: () => void }).load()
    }
    return child
  }
  removeChild<T>(child: T): T {
    const idx = this._children.indexOf(child)
    if (idx >= 0) this._children.splice(idx, 1)
    if (child && typeof child === 'object' && 'unload' in child) {
      containAsyncUnload(undefined, 'child component', (child as { unload: () => unknown }).unload())
    }
    return child
  }
  register(cb: unknown): void {
    if (typeof cb === 'function') this._cleanups.push(cb as () => void)
  }
  /**
   * Hold an event subscription for the lifetime of this component.
   * Refs from a foreign emitter cannot be deregistered here, so they are
   * reported rather than dropped — the listener would survive unload.
   */
  registerEvent(ref: unknown): void {
    if (!ref || typeof ref !== 'object') return
    if (!isOwnedEventRef(ref)) {
      debugOnce(
        'no-op::Component::registerEvent',
        '[PluginCompat] A component registered an event ref that did not come from a Slatebase emitter; it cannot be deregistered on unload.',
      )
      return
    }
    this._eventRefs.push(ref)
  }
  registerInterval(id: number): number {
    this._intervals.push(id)
    return id
  }
  registerDomEvent(el: EventTarget, event: string, handler: EventListenerOrEventListenerObject): void {
    // Capture the owning plugin at registration time and re-enter that
    // context when the DOM event actually fires — otherwise any
    // setTimeout/setInterval the handler schedules (e.g. Excalidraw's
    // forceSave -> resetAutosaveTimer) runs with no current plugin id,
    // so trackPluginTimer() never records it and sandbox.cleanup() can't
    // cancel it on unload: it fires later against a torn-down plugin and
    // throws (same crash class as the setTimeout wrapper above).
    const pluginId = getCurrentPluginId()
    const wrapped: EventListenerOrEventListenerObject = pluginId
      ? (evt: Event) => withPluginContext(pluginId, () => {
          if (typeof handler === 'function') handler(evt)
          else handler.handleEvent(evt)
        })
      : handler
    el.addEventListener(event, wrapped)
    this._events.push({ target: el, event, handler: wrapped })
  }
}
