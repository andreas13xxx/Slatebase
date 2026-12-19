/**
 * RibbonIconRegistry — Module-level registry for plugin ribbon icons.
 *
 * Plugins call `addRibbonIcon(icon, title, callback)` during their `onload()`.
 * The registry stores these entries and notifies listeners (SidebarToolbar)
 * when the set of ribbon icons changes.
 *
 * Follows the module-level bridge pattern (like tab-view-bridge, realtimeVaultBridge).
 *
 * @module ribbon-icon-registry
 */

import { withPluginContext } from './plugin-execution-context'

// ─── Types ─────────────────────────────────────────────────────────────────────

/** A registered ribbon icon entry. */
export interface RibbonIconEntry {
  /** The plugin that registered this icon */
  pluginId: string
  /** Lucide icon name (or Obsidian icon name) */
  icon: string
  /** Tooltip text for the icon button */
  title: string
  /** Callback invoked when the icon is clicked */
  callback: (evt: MouseEvent) => void
  /**
   * The ribbon element returned to the plugin. SidebarToolbar mounts this very
   * element inside its button, so what the plugin does to it later (hide it with
   * a class, swap its icon, spin its SVG) shows on screen as in Obsidian.
   */
  element: HTMLElement
}

/** Listener notified when ribbon icons change. */
export type RibbonIconChangeListener = (icons: RibbonIconEntry[]) => void

// ─── Module-Level State ────────────────────────────────────────────────────────

/** All registered ribbon icons (ordered by registration time). */
const icons: RibbonIconEntry[] = []

/** Set of change listeners. */
const listeners = new Set<RibbonIconChangeListener>()

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * Register a ribbon icon for a plugin.
 * Returns the ribbon element, built like Obsidian's (`side-dock-ribbon-action
 * clickable-icon` with the icon SVG as its first child). The toolbar mounts it.
 *
 * @param pluginId - The plugin registering the icon
 * @param icon - Icon name (Lucide/Obsidian icon identifier)
 * @param title - Tooltip text
 * @param callback - Click handler
 * @returns The ribbon element; SidebarToolbar renders it inside its button
 */
export function addRibbonIcon(
  pluginId: string,
  icon: string,
  title: string,
  callback: (evt: MouseEvent) => void,
): HTMLElement {
  // The label stays on the toolbar button that hosts this element, so the
  // control is announced and tooltipped once rather than twice.
  const element = document.createElement('div')
  element.className = 'side-dock-ribbon-action clickable-icon'
  element.setAttribute('data-plugin-id', pluginId)
  const setIcon = (window as unknown as { obsidian?: { setIcon?: (el: HTMLElement, id: string) => void } }).obsidian?.setIcon
  if (setIcon) {
    setIcon(element, icon)
  } else {
    console.warn(`[RibbonIconRegistry] window.obsidian.setIcon is not installed; the ribbon icon "${icon}" of "${pluginId}" has no glyph.`)
  }

  // Wrapped once here so every consumer (PluginRibbonIcon's onClick,
  // FileExplorer's synthetic click, ...) gets correct plugin-execution
  // context without having to remember to wrap it themselves — a click
  // handler invoked bare runs with getCurrentPluginId() === null, so any
  // Modal/DOM it builds synchronously never gets tagged data-plugin-id,
  // and CssInjector's [data-plugin-id] scoping silently matches nothing
  // inside it (the plugin's own stylesheet — icons, layout, ... — fails
  // to apply even though generic/JS-rendered content still looks fine).
  //
  // The click event itself is forwarded too: Obsidian's real addRibbonIcon
  // callback receives the MouseEvent, and plugins (e.g. Excalidraw) read
  // evt.shiftKey/evt.ctrlKey off it — a bare wrappedCallback() would call
  // callback with no arguments, leaving evt undefined and crashing plugins
  // that assume it's always a real event.
  const wrappedCallback = (evt: MouseEvent) => withPluginContext(pluginId, () => callback(evt))
  const entry: RibbonIconEntry = { pluginId, icon, title, callback: wrappedCallback, element }
  icons.push(entry)
  notifyListeners()

  return element
}

/**
 * Remove all ribbon icons for a given plugin.
 * Called during plugin deactivation/cleanup.
 *
 * @param pluginId - The plugin whose icons should be removed
 */
export function removeRibbonIconsForPlugin(pluginId: string): void {
  let changed = false
  for (let i = icons.length - 1; i >= 0; i--) {
    if (icons[i]?.pluginId === pluginId) {
      icons.splice(i, 1)
      changed = true
    }
  }
  if (changed) {
    notifyListeners()
  }
}

/**
 * Get all currently registered ribbon icons.
 */
export function getRibbonIcons(): RibbonIconEntry[] {
  return [...icons]
}

/**
 * Subscribe to ribbon icon changes.
 * Returns an unsubscribe function.
 *
 * @param listener - Called with the current icons whenever the set changes
 */
export function onRibbonIconsChange(listener: RibbonIconChangeListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Clear all ribbon icons (e.g. on vault switch).
 */
export function clearAllRibbonIcons(): void {
  if (icons.length === 0) return
  icons.length = 0
  notifyListeners()
}

// ─── Internal ──────────────────────────────────────────────────────────────────

function notifyListeners(): void {
  const snapshot = [...icons]
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch (err) {
      console.error('[RibbonIconRegistry] Listener threw:', err)
    }
  }
}
