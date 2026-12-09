/**
 * Module-level bridge between the settings search results (nav list) and the section content: a click on
 * a hit asks the content to scroll to and highlight the text it matched. A bridge rather than reducer
 * state because it is a one-shot UI request, not something to persist or restore.
 */
import type { SettingsSection } from './settingsState'

/** A pending request to reveal a text inside a section. `id` changes with every request. */
export interface SettingsSearchTarget {
  id: number
  section: SettingsSection
  text: string
  /** Set when the text belongs to a plugin's own settings dialog (opened by the plugin management page). */
  pluginId?: string
}

let current: SettingsSearchTarget | null = null
let pendingPlugin: { pluginId: string; text: string; at: number } | null = null
/** A plugin request nobody picked up (page never mounted) must not open a dialog much later. */
const PLUGIN_REQUEST_TTL_MS = 15_000
let counter = 0
const listeners = new Set<() => void>()

/**
 * Asks the settings content to scroll to and highlight `text` in `section`. With `pluginId` the text lives in
 * that plugin's settings dialog instead: the plugin management page takes the request (`takePluginRevealRequest`).
 */
export function requestSettingsReveal(section: SettingsSection, text: string, pluginId?: string): void {
  counter += 1
  current = pluginId === undefined ? { id: counter, section, text } : { id: counter, section, text, pluginId }
  pendingPlugin = pluginId === undefined ? null : { pluginId, text, at: Date.now() }
  listeners.forEach((l) => { l() })
}

/** Subscribes to new requests (for `useSyncExternalStore`). */
export function subscribeSettingsReveal(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Hands the pending plugin-settings request to its single consumer; null when there is none. */
export function takePluginRevealRequest(): { pluginId: string; text: string } | null {
  const request = pendingPlugin
  pendingPlugin = null
  if (request === null || Date.now() - request.at > PLUGIN_REQUEST_TTL_MS) return null
  return { pluginId: request.pluginId, text: request.text }
}

/** The latest request, or null. */
export function getSettingsRevealRequest(): SettingsSearchTarget | null {
  return current
}
