import { Compartment, StateEffect, type Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { CompletionSource } from '@codemirror/autocomplete'

/**
 * Manages plugin-provided CM6 extensions via Compartments.
 * Each plugin gets its own Compartment for isolated enable/disable.
 */
export interface IPluginExtensionManager {
  /** Register an extension from a plugin. Applied on next reconfigure. */
  registerExtension(pluginId: string, extension: Extension): void
  /** Remove all extensions for a plugin (on deactivation). */
  removeExtensions(pluginId: string): void
  /** Get all currently active plugin extensions (flattened). */
  getActiveExtensions(): Extension[]
  /** Register an autocomplete provider from a plugin. */
  registerCompletionSource(pluginId: string, source: CompletionSource): void
  /** Remove all completion sources for a plugin. */
  removeCompletionSources(pluginId: string): void
}

interface PluginCompartmentEntry {
  pluginId: string
  compartment: Compartment
  /** Accumulated extensions from multiple registerEditorExtension() calls. */
  extensions: Extension[]
  /**
   * Mutable array references passed by plugins (e.g. Dataview's this.cmExtension).
   * Obsidian's pattern: plugin registers an empty array, fills it later, then calls
   * workspace.updateOptions() to trigger reconfiguration. We store these refs and
   * re-read their contents on refresh.
   */
  mutableRefs: Extension[][]
}

interface PluginCompletionEntry {
  pluginId: string
  source: CompletionSource
}

// Module-level state
const pluginCompartments = new Map<string, PluginCompartmentEntry>()
const pluginCompletions = new Map<string, PluginCompletionEntry[]>()

// The active EditorView plus every currently-mounted one. With Split Panes more
// than one CodeMirrorEditor is mounted at once, so a single `activeView` that
// each mount overwrote — and each unmount nulled — meant closing or switching
// one pane stranded plugins/EditorShim with no editor even though others were
// still open. `mountedViews` keeps every live view; `activeView` is whichever
// mounted or was focused last, and clearing one view falls back to another that
// is still alive instead of nulling globally.
let activeView: EditorView | null = null
const mountedViews = new Set<EditorView>()

function publishActiveView(view: EditorView | null): void {
  activeView = view
  // Debug: expose on window for console debugging
  ;(window as unknown as { __slatebaseEditorView?: EditorView | null }).__slatebaseEditorView = view
}

/**
 * Set the active EditorView. `setActiveEditorView(view)` registers it as the
 * active, mounted view (mount or focus). `setActiveEditorView(null)` is a hard
 * reset that forgets ALL views — used by tests; the mount effect uses
 * `clearActiveEditorView(view)` on unmount so a sibling pane stays active.
 */
export function setActiveEditorView(view: EditorView | null): void {
  if (view === null) {
    mountedViews.clear()
    publishActiveView(null)
    return
  }
  mountedViews.add(view)
  publishActiveView(view)
}

/**
 * Deregister one view on unmount. If it was the active one, fall back to any
 * other still-mounted view (last inserted) rather than nulling — so closing one
 * pane doesn't strand plugins when another editor is still open.
 */
export function clearActiveEditorView(view: EditorView): void {
  mountedViews.delete(view)
  if (activeView !== view) return
  let fallback: EditorView | null = null
  for (const v of mountedViews) fallback = v // last wins
  publishActiveView(fallback)
}

/**
 * Get the active EditorView instance. Used by EditorShim to route operations through CM6.
 */
export function getActiveEditorView(): EditorView | null {
  return activeView
}

// Reference to the DOM element hosting the active markdown editor (an ancestor
// of the CM6 mount node, marked with a `.markdown-source-view` descendant).
// Obsidian plugins (e.g. "Editing Toolbar") locate their insertion point via
// `MarkdownView.containerEl.querySelector('.markdown-source-view')`, so this
// must point at a real, attached DOM node rather than a detached stub.
let activeEditorContainerEl: HTMLElement | null = null

/**
 * Notified whenever a real (non-null) container becomes available. Set by
 * WorkspaceShim so it can re-fire 'active-leaf-change'/'layout-change' —
 * plugins that build UI off `containerEl` on first load (e.g. "Editing
 * Toolbar") run before CodeMirrorEditor has mounted, fail silently, and
 * only get a second chance if one of those events fires again afterward.
 */
let onContainerMounted: (() => void) | null = null

/**
 * Register the callback invoked when the editor container mounts. Only one
 * listener at a time — the current vault's WorkspaceShim is the sole owner.
 */
export function setEditorContainerMountedListener(fn: (() => void) | null): void {
  onContainerMounted = fn
}

/**
 * Set the DOM element hosting the active markdown editor. Called by
 * CodeMirrorEditor on mount/unmount, mirroring setActiveEditorView.
 */
export function setActiveEditorContainerEl(el: HTMLElement | null): void {
  activeEditorContainerEl = el
  if (el) onContainerMounted?.()
}

/**
 * Get the DOM element hosting the active markdown editor, or null if no
 * editor is currently mounted. Used by the MarkdownView shim to give plugins
 * a real containerEl instead of a detached div.
 */
export function getActiveEditorContainerEl(): HTMLElement | null {
  return activeEditorContainerEl
}

/**
 * The plugin-facing container of a mounted editor: the parent of the element marked
 * `.markdown-source-view` (see CodeMirrorEditor). `null` when the view is not mounted that way.
 */
export function editorContainerElFor(view: EditorView): HTMLElement | null {
  const area = view.dom.closest('.markdown-source-view')
  return area instanceof HTMLElement ? area.parentElement ?? area : null
}

/**
 * Validate whether a value is a real CM6 Extension or a fake stub object.
 *
 * Real CM6 extensions are:
 * - Arrays (nested extension lists)
 * - Objects with an `extension` property (FacetProvider / StateField)
 * - Objects with a `value` property and `compartment` (Compartment output)
 * - Instances of real CM6 classes that have internal Tag symbols
 *
 * Fake stubs from our No-Op shims are plain objects `{}` or objects with
 * custom markers like `__stateField: true` that CM6 cannot process.
 */
function isValidCM6Extension(ext: unknown): boolean {
  if (ext === null || ext === undefined) return false

  // Arrays are valid (nested extension lists) — validate recursively
  if (Array.isArray(ext)) {
    // Empty arrays are valid (no-op extension)
    if (ext.length === 0) return true
    // Check at least one element is valid
    return ext.every(item => isValidCM6Extension(item))
  }

  if (typeof ext !== 'object') return false

  // Plain empty objects `{}` from stubs like ViewPlugin.fromClass() → ({})
  const obj = ext as Record<string, unknown>
  const keys = Object.keys(obj)

  // A real CM6 extension object has internal properties. Our stubs produce:
  // - Empty objects: {} (ViewPlugin.fromClass, EditorView.theme, keymap.of, etc.)
  // - Objects with only custom markers: { __stateField: true, create: fn, update: fn }
  // - Objects with only `value`: { value: ... } (StateEffect.of)
  // - Objects with only `effects`: { effects: ... } (Compartment.reconfigure)

  // Real CM6 extensions have a `extension` getter (FacetProvider) or are tagged
  // internally. The simplest reliable check: real extensions have either:
  // 1. A Symbol-keyed property (CM6 uses Symbols for internal tagging)
  // 2. An `extension` property (FacetProvider pattern)
  // 3. They are instances of classes with a prototype chain (not plain Object)

  // Check for Symbol-keyed properties (CM6 internal markers)
  const symbols = Object.getOwnPropertySymbols(ext)
  if (symbols.length > 0) return true

  // Check for `extension` property (FacetProvider / StateField pattern)
  if ('extension' in obj && obj.extension !== undefined) {
    // But our stubs also have `{ extension: [] }` in test mocks — check deeper
    return true
  }

  // Check prototype chain — real CM6 objects have non-trivial prototypes
  const proto = Object.getPrototypeOf(ext)
  if (proto !== null && proto !== Object.prototype) return true

  // If it's a plain Object with no Symbols, no `extension` property, and only
  // simple keys — it's likely a stub. Reject it.
  // Exception: objects with known CM6 internal keys
  if (keys.includes('compartment') || keys.includes('inner') || keys.includes('prec')) {
    return true
  }

  return false
}

/**
 * Register a CM6 extension from a plugin.
 * Creates a new Compartment for the plugin if not already registered.
 * Applies the extension immediately if an editor is active.
 *
 * Multiple calls from the same plugin ACCUMULATE extensions (like Obsidian's
 * real registerEditorExtension API). This is critical for plugins like Dataview
 * that register a StateField and a ViewPlugin separately — the ViewPlugin
 * references the StateField via `view.state.field(myField)`, so both must be
 * present in the same EditorState.
 *
 * Validates the extension before registration — fake stub objects from the
 * CM6 No-Op shims are rejected with a warning to prevent editor crashes.
 */
export function registerPluginExtension(pluginId: string, extension: Extension): void {
  try {
    // Validate the extension is a real CM6 value, not a stub
    if (!isValidCM6Extension(extension)) {
      console.warn(
        `[PluginExtensionManager] Plugin "${pluginId}" registered a non-CM6 extension (likely a stub). Ignoring to prevent editor crash.`,
        extension
      )
      return
    }

    let entry = pluginCompartments.get(pluginId)

    if (!entry) {
      // Create a new compartment for this plugin
      const compartment = new Compartment()
      entry = {
        pluginId,
        compartment,
        extensions: [],
        mutableRefs: [],
      }
      pluginCompartments.set(pluginId, entry)
    }

    // Detect mutable array pattern: plugin passes an array reference that it
    // fills later (e.g. Dataview: this.cmExtension = []; registerEditorExtension(this.cmExtension))
    // Store the reference so refreshPluginExtensions() can re-read it.
    if (Array.isArray(extension)) {
      entry.mutableRefs.push(extension as Extension[])
      // If the array already has content, also add to extensions
      if ((extension as Extension[]).length > 0) {
        entry.extensions.push(extension)
      }
    } else {
      // Accumulate: add to existing extensions list
      entry.extensions.push(extension)
    }

    // Build the effective extensions (static + mutable refs content)
    const effective = buildEffectiveExtensions(entry)

    // If there's an active view, apply the extensions
    if (activeView && effective.length > 0) {
      try {
        // Check if compartment is already in the state by trying reconfigure.
        // If the compartment was never added to the state (plugin loaded after editor),
        // use appendConfig to add it dynamically.
        if (isCompartmentInState(activeView, entry.compartment)) {
          activeView.dispatch({
            effects: entry.compartment.reconfigure(wrapExtensionSafe(pluginId, effective)),
          })
        } else {
          // Append the compartment to the state (first time)
          activeView.dispatch({
            effects: StateEffect.appendConfig.of(entry.compartment.of(wrapExtensionSafe(pluginId, effective))),
          })
        }
      } catch (err) {
        console.error(`[PluginExtensionManager] Failed to apply extension for plugin "${pluginId}":`, err)
        // Remove the last added extension that caused the crash
        if (!Array.isArray(extension)) {
          entry.extensions.pop()
        }
      }
    }
  } catch (err) {
    console.error(`[PluginExtensionManager] Error registering extension for plugin "${pluginId}":`, err)
  }
}

/**
 * Check if a Compartment is already part of the current EditorState.
 * Uses compartment.get() which returns the extension if present, or throws/returns undefined if not.
 */
function isCompartmentInState(view: EditorView, compartment: Compartment): boolean {
  try {
    // compartment.get() returns the current value if in state, or undefined
    const value = compartment.get(view.state)
    return value !== undefined
  } catch {
    return false
  }
}

/**
 * Build the effective extensions list for a plugin entry.
 * Combines static extensions with current content of mutable array refs.
 */
function buildEffectiveExtensions(entry: PluginCompartmentEntry): Extension[] {
  const effective: Extension[] = [...entry.extensions]
  // Re-read mutable refs (they may have been filled after registration)
  for (const ref of entry.mutableRefs) {
    if (ref.length > 0 && !entry.extensions.includes(ref)) {
      effective.push(ref)
    }
  }
  return effective
}

/**
 * Refresh all plugin extensions by re-reading mutable array references.
 * Called by workspace.updateOptions() when plugins modify their extension arrays
 * after initial registration (e.g. Dataview fills its cmExtension array later).
 */
export function refreshPluginExtensions(): void {
  if (!activeView) {
    return
  }

  for (const entry of pluginCompartments.values()) {
    // Only refresh if the plugin has mutable refs
    if (entry.mutableRefs.length === 0) continue

    const effective = buildEffectiveExtensions(entry)
    // Skip if no effective extensions
    if (effective.length === 0) continue

    // Validate before reconfiguring
    const validExtensions = effective.filter(ext => isValidCM6Extension(ext))
    if (validExtensions.length === 0) continue

    try {
      if (isCompartmentInState(activeView, entry.compartment)) {
        activeView.dispatch({
          effects: entry.compartment.reconfigure(wrapExtensionSafe(entry.pluginId, validExtensions)),
        })
      } else {
        // Compartment not yet in state — append it
        activeView.dispatch({
          effects: StateEffect.appendConfig.of(entry.compartment.of(wrapExtensionSafe(entry.pluginId, validExtensions))),
        })
      }
    } catch (err) {
      console.error(`[PluginExtensionManager] Failed to refresh extensions for plugin "${entry.pluginId}":`, err)
    }
  }

  // After reconfiguring all plugin compartments, dispatch a no-op selection set
  // to trigger ViewPlugin.update() with selectionSet=true. This is needed because
  // plugins like Dataview only recompute their decorations on selectionSet or
  // docChanged — but after async index initialization, neither has occurred yet.
  // Setting the selection to its current value is invisible to the user but
  // triggers the ViewPlugin update cycle.
  try {
    activeView.dispatch({ selection: activeView.state.selection })
  } catch {
    // Ignore — editor may have been destroyed between dispatch calls
  }
}

/**
 * Remove all extensions registered by a plugin.
 * Reconfigures the plugin's Compartment to empty (no full editor recreate).
 * Keeps the compartment in the map so re-registration works.
 */
export function removePluginExtensions(pluginId: string): void {
  const entry = pluginCompartments.get(pluginId)
  if (!entry) return

  // Clear all accumulated extensions and mutable refs
  entry.extensions = []
  entry.mutableRefs = []

  // If there's an active view, reconfigure to empty
  if (activeView) {
    try {
      activeView.dispatch({
        effects: entry.compartment.reconfigure([]),
      })
    } catch (err) {
      console.error(`[PluginExtensionManager] Failed to remove extensions for plugin "${pluginId}":`, err)
    }
  }
}

/**
 * The valid, wrapped extensions a plugin's compartment should hold right now
 * (empty when the plugin has none, or only invalid ones).
 */
function effectiveWrappedExtensions(entry: PluginCompartmentEntry): Extension {
  const validExtensions = buildEffectiveExtensions(entry).filter(ext => isValidCM6Extension(ext))
  if (validExtensions.length === 0) return []
  return wrapExtensionSafe(entry.pluginId, validExtensions)
}

/**
 * Get all currently active plugin extensions (flattened).
 * Returns array of `compartment.of(extension)` for all registered plugins.
 *
 * Always includes every plugin's compartment in the EditorState, even if
 * currently empty: if it were skipped, later reconfigure() dispatches would
 * not work. Plugins like Dataview register an empty array first and fill it
 * later via workspace.updateOptions(). Plugins whose extensions are empty or
 * invalid get an empty compartment, which prevents editor crashes.
 */
export function getActivePluginExtensions(): Extension[] {
  return [...pluginCompartments.values()].map(entry => entry.compartment.of(effectiveWrappedExtensions(entry)))
}

/**
 * Like {@link getActivePluginExtensions}, but every compartment starts empty.
 *
 * A ViewPlugin constructor runs inside `new EditorView(...)`, before the editor
 * can receive the Obsidian state fields (`editorEditorField`, `editorInfoField`)
 * that name the view. Plugins read those in their constructors
 * (`state.field(editorEditorField).defaultCharacterWidth`), so the real
 * extensions are applied afterwards with {@link attachPluginExtensions}.
 */
export function getEmptyPluginExtensionSlots(): Extension[] {
  return [...pluginCompartments.values()].map(entry => entry.compartment.of([]))
}

/**
 * Fill the compartments created by {@link getEmptyPluginExtensionSlots}.
 * Call once the view exists and its Obsidian state fields are populated, so that
 * plugin ViewPlugins are constructed with a complete editor context, as in Obsidian.
 */
export function attachPluginExtensions(view: EditorView): void {
  const effects = [...pluginCompartments.values()]
    .map(entry => ({ entry, extensions: effectiveWrappedExtensions(entry) }))
    .filter(({ extensions }) => !Array.isArray(extensions) || extensions.length > 0)
    .map(({ entry, extensions }) => entry.compartment.reconfigure(extensions))
  if (effects.length === 0) return
  try {
    view.dispatch({ effects })
  } catch (err) {
    console.error('[PluginExtensionManager] Failed to attach plugin extensions to a new editor:', err)
  }
}

/**
 * Register an autocomplete provider from a plugin.
 */
export function registerPluginCompletionSource(pluginId: string, source: CompletionSource): void {
  try {
    const existing = pluginCompletions.get(pluginId) ?? []
    existing.push({ pluginId, source })
    pluginCompletions.set(pluginId, existing)
  } catch (err) {
    console.error(`[PluginExtensionManager] Error registering completion source for plugin "${pluginId}":`, err)
  }
}

/**
 * Remove all completion sources for a plugin.
 */
export function removePluginCompletionSources(pluginId: string): void {
  pluginCompletions.delete(pluginId)
}

/**
 * Get all active completion sources (flattened).
 */
export function getActivePluginCompletions(): CompletionSource[] {
  const sources: CompletionSource[] = []
  for (const entries of pluginCompletions.values()) {
    for (const entry of entries) {
      sources.push(wrapCompletionSourceSafe(entry.pluginId, entry.source))
    }
  }
  return sources
}

/**
 * Reset all plugin extension state.
 * Used for testing or full cleanup.
 */
export function resetPluginExtensions(): void {
  pluginCompartments.clear()
  pluginCompletions.clear()
  mountedViews.clear()
  activeView = null
  activeEditorContainerEl = null
}

/**
 * Wrap an extension in a try/catch guard so a faulty plugin doesn't crash the editor.
 * For most extensions this is a pass-through since CM6 evaluates them lazily.
 * The real protection is in the registration/reconfiguration calls above.
 */
function wrapExtensionSafe(_pluginId: string, extension: Extension): Extension {
  // CM6 extensions are declarative configuration objects.
  // The try/catch wrapping happens at registration time (registerPluginExtension)
  // and at reconfigure time. The extension itself is returned as-is since
  // CM6 doesn't provide a mechanism to wrap individual extensions in error boundaries.
  // If an extension throws during evaluation, CM6 will surface the error at dispatch time,
  // which is already wrapped in try/catch in our registration functions.
  return extension
}

/**
 * Wrap a completion source so errors in one plugin don't break autocompletion.
 */
function wrapCompletionSourceSafe(pluginId: string, source: CompletionSource): CompletionSource {
  return (context) => {
    try {
      const result = source(context)
      // Handle both sync and async completion sources
      if (result instanceof Promise) {
        return result.catch((err) => {
          console.error(`[PluginExtensionManager] Completion source error for plugin "${pluginId}":`, err)
          return null
        })
      }
      return result
    } catch (err) {
      console.error(`[PluginExtensionManager] Completion source error for plugin "${pluginId}":`, err)
      return null
    }
  }
}
