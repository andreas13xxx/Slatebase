/**
 * FileViewRegistry — Module-level registry for plugin file view matchers.
 *
 * Plugins that render file-backed views (like Kanban for .md files with specific frontmatter)
 * register a matcher here. TabContent checks this registry before rendering EditMode/ViewMode.
 *
 * Pattern: Module-level mutable state (same as realtimeVaultBridge, tab-view-bridge).
 *
 * @module file-view-registry
 */

import type { WorkspaceLeaf, ItemView } from './view-registry'
import { onContentDelete } from '../../state/contentDeleteBridge'

// ─── Types ───────────────────────────────────────────────────────────────────

/**
 * FileViewMatcher — Determines if a plugin should handle rendering a file.
 *
 * @param filePath - The vault-relative file path
 * @param content - The file's text content (may be empty during initial load)
 * @returns true if the plugin wants to render this file
 */
export type FileViewMatcherFn = (filePath: string, content: string) => boolean

/**
 * FileViewRegistration — A registered file view handler.
 */
export interface FileViewRegistration {
  /** The view type identifier (e.g. 'kanban') */
  viewType: string
  /** Plugin ID that owns this registration */
  pluginId: string
  /** Function to determine if this plugin handles a given file */
  match: FileViewMatcherFn
}

/**
 * ActiveFileView — An active plugin file view instance for a specific tab.
 */
export interface ActiveFileView {
  /** Unique key for this file view (vaultId::filePath) */
  key: string
  /** The view type */
  viewType: string
  /** The workspace leaf holding the view */
  leaf: WorkspaceLeaf
  /** The view instance */
  view: ItemView
  /** The container element to mount in the DOM */
  containerEl: HTMLElement
}

// ─── Module-Level State ──────────────────────────────────────────────────────

/** All registered file view matchers */
const registrations: Map<string, FileViewRegistration> = new Map()

/** Currently active file views (keyed by vaultId::filePath) */
const activeFileViews: Map<string, ActiveFileView> = new Map()

/**
 * File paths temporarily forced to render with Slatebase's native markdown
 * editor, bypassing content-based matchers even though their frontmatter still
 * matches a plugin (e.g. Kanban's `kanban-plugin: basic`). Set when a plugin
 * calls `leaf.setViewState({ type: 'markdown' })` — its "Open as Markdown"
 * action — since matchers re-run on every render from file content alone and
 * would otherwise immediately re-open the plugin view. Cleared when the file
 * is explicitly switched back to a registered plugin view.
 */
const markdownOverrides: Set<string> = new Set()

// ─── Registration API ────────────────────────────────────────────────────────

/**
 * Register a file view matcher for a plugin view type.
 * When a file is opened in a tab and the matcher returns true,
 * TabContent will render the plugin's view instead of EditMode/ViewMode.
 *
 * @param viewType - The registered view type (must match a workspace.registerView type)
 * @param pluginId - The owning plugin ID
 * @param match - Function that determines if this plugin handles a given file
 * @param key - Registry key; defaults to `viewType`. A view type can have several matchers (one per
 *   registered extension), so the key may differ from the view type — `registration.viewType` always
 *   stays the real view type, which is what TabContent opens.
 */
export function registerFileViewMatcher(
  viewType: string,
  pluginId: string,
  match: FileViewMatcherFn,
  key: string = viewType
): void {
  registrations.set(key, { viewType, pluginId, match })
}

/**
 * Unregister a file view matcher.
 */
export function unregisterFileViewMatcher(viewType: string): void {
  registrations.delete(viewType)
}

/**
 * Remove all file view matchers for a given plugin.
 * Called during plugin deactivation.
 */
export function unregisterAllFileViewMatchersForPlugin(pluginId: string): void {
  for (const [viewType, reg] of registrations) {
    if (reg.pluginId === pluginId) {
      registrations.delete(viewType)
    }
  }
}

// ─── Query API (used by TabContent) ─────────────────────────────────────────

/**
 * Find a registered file view that matches the given file.
 * Returns the first matching registration, or null if no plugin handles this file.
 *
 * @param filePath - Vault-relative file path
 * @param content - The file's text content
 * @returns The matching registration or null
 */
export function findFileViewMatch(filePath: string, content: string): FileViewRegistration | null {
  if (markdownOverrides.has(filePath)) return null
  for (const reg of registrations.values()) {
    try {
      if (reg.match(filePath, content)) {
        return reg
      }
    } catch {
      // Matcher threw — skip this registration
    }
  }
  return null
}

/**
 * Force a file to render with Slatebase's native markdown editor, ignoring any
 * matching plugin file view until `clearMarkdownOverride` is called for it.
 */
export function setMarkdownOverride(filePath: string): void {
  markdownOverrides.add(filePath)
}

/**
 * Lift a previously set markdown override, letting content-based matchers
 * (e.g. Kanban's frontmatter check) apply again for this file.
 */
export function clearMarkdownOverride(filePath: string): void {
  markdownOverrides.delete(filePath)
}

// ─── Active File View Management ─────────────────────────────────────────────

/**
 * Get an active file view for a specific tab.
 */
export function getActiveFileView(vaultId: string, filePath: string): ActiveFileView | null {
  return activeFileViews.get(`${vaultId}::${filePath}`) ?? null
}

/**
 * Store an active file view.
 */
export function setActiveFileView(vaultId: string, filePath: string, view: ActiveFileView): void {
  activeFileViews.set(`${vaultId}::${filePath}`, view)
}

/**
 * Remove and cleanup an active file view.
 * Calls onClose on the view for proper lifecycle management.
 */
export async function removeActiveFileView(vaultId: string, filePath: string): Promise<void> {
  const key = `${vaultId}::${filePath}`
  const active = activeFileViews.get(key)
  if (!active) return

  activeFileViews.delete(key)

  try {
    if (active.leaf) {
      await active.leaf.detach()
    } else if (active.view) {
      await active.view.onClose()
    }
  } catch (err) {
    console.error(`[FileViewRegistry] Error detaching file view for "${filePath}":`, err)
  }
}

/**
 * Remove all active file views (e.g. during vault switch or plugin deactivation).
 */
export async function removeAllActiveFileViews(): Promise<void> {
  for (const [key, active] of activeFileViews) {
    try {
      if (active.leaf) {
        await active.leaf.detach()
      } else if (active.view) {
        await active.view.onClose()
      }
    } catch (err) {
      console.error(`[FileViewRegistry] Error detaching file view "${key}":`, err)
    }
  }
  activeFileViews.clear()
}

/**
 * Remove all active file views owned by a specific plugin.
 */
export async function removeActiveFileViewsForPlugin(pluginId: string): Promise<void> {
  const toRemove: string[] = []
  for (const [key, active] of activeFileViews) {
    if (active.viewType && [...registrations.values()].some(r => r.viewType === active.viewType && r.pluginId === pluginId)) {
      toRemove.push(key)
    }
  }
  for (const key of toRemove) {
    const active = activeFileViews.get(key)
    if (active) {
      activeFileViews.delete(key)
      try {
        if (active.leaf) {
          await active.leaf.detach()
        } else if (active.view) {
          await active.view.onClose()
        }
      } catch (err) {
        console.error(`[FileViewRegistry] Error detaching file view "${key}":`, err)
      }
    }
  }
}

// ─── Deleted Files ───────────────────────────────────────────────────────────

/**
 * File objects held by views whose file was deleted. Keyed by object, not path:
 * a file restored or recreated later gets a new object and saves normally.
 */
const deletedFiles = new WeakSet<object>()

/** True if `file` belongs to an open view whose file has been deleted. */
export function isDeletedViewFile(file: object): boolean {
  return deletedFiles.has(file)
}

onContentDelete((vaultId, path) => {
  const exact = `${vaultId}::${path}`
  const marked: object[] = []
  for (const [key, active] of activeFileViews) {
    if (key !== exact && !key.startsWith(`${exact}/`)) continue
    const file = (active.view as { file?: object | null } | undefined)?.file
    if (file) {
      deletedFiles.add(file)
      marked.push(file)
    }
  }
  return () => { for (const file of marked) deletedFiles.delete(file) }
})

// ─── Extension-Based Registration (Obsidian registerExtensions API) ──────────

/**
 * Map of file extension → viewType for extension-based view routing.
 * Populated by `registerExtensionsForPlugin()`.
 */
const extensionMap: Map<string, { viewType: string; pluginId: string }> = new Map()

/**
 * Register file extensions that should be handled by a specific view type.
 * This is the Obsidian `plugin.registerExtensions(['excalidraw'], 'excalidraw')` API.
 *
 * When a file with one of these extensions is opened, the associated view type
 * will be used instead of the default markdown editor.
 *
 * @param extensions - Array of file extensions (without dot, e.g. ['excalidraw', 'kanban'])
 * @param viewType - The registered view type to use for these files
 * @param pluginId - The owning plugin ID
 */
export function registerExtensionsForPlugin(extensions: string[], viewType: string, pluginId: string): void {
  for (const ext of extensions) {
    const normalized = ext.toLowerCase().replace(/^\./, '')
    extensionMap.set(normalized, { viewType, pluginId })

    // Also register a file view matcher using extension-based matching
    // This integrates with the existing findFileViewMatch system
    registerFileViewMatcher(
      viewType,
      pluginId,
      (filePath: string) => {
        const lastDot = filePath.lastIndexOf('.')
        if (lastDot < 0) return false
        const fileExt = filePath.slice(lastDot + 1).toLowerCase()
        return fileExt === normalized
      },
      `${viewType}::ext::${normalized}`
    )
  }
}

/**
 * Remove single extension mappings (Obsidian's `viewRegistry.unregisterExtensions`) together with the
 * file view matcher `registerExtensionsForPlugin` added for each. An extension nobody registered is
 * skipped, as in Obsidian.
 *
 * @param extensions - File extensions, with or without the leading dot
 */
export function unregisterExtensions(extensions: string[]): void {
  for (const ext of extensions) {
    const normalized = ext.toLowerCase().replace(/^\./, '')
    const entry = extensionMap.get(normalized)
    if (!entry) continue
    extensionMap.delete(normalized)
    unregisterFileViewMatcher(`${entry.viewType}::ext::${normalized}`)
  }
}

/**
 * Unregister all extension mappings for a plugin.
 * Called during plugin deactivation.
 */
export function unregisterExtensionsForPlugin(pluginId: string): void {
  for (const [ext, entry] of extensionMap) {
    if (entry.pluginId === pluginId) {
      extensionMap.delete(ext)
    }
  }
}

/**
 * Get the view type registered for a file extension.
 * Returns null if no plugin has claimed this extension.
 */
export function getViewTypeForExtension(extension: string): string | null {
  const normalized = extension.toLowerCase().replace(/^\./, '')
  return extensionMap.get(normalized)?.viewType ?? null
}

/**
 * Snapshot of every plugin-registered extension → viewType mapping.
 *
 * Backs `app.viewRegistry.typeByExtension` in the AppShim. Returns a plain
 * object (not the live Map) so a reader can't mutate the registry, and keys are
 * normalized (no leading dot), matching what Obsidian's internal
 * `viewRegistry.typeByExtension` exposes.
 */
export function getRegisteredExtensionTypeMap(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [ext, entry] of extensionMap) out[ext] = entry.viewType
  return out
}
