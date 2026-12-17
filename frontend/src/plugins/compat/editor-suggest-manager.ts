/**
 * EditorSuggestManager — Central registry and lifecycle for EditorSuggest instances.
 *
 * Obsidian's EditorSuggest system:
 * 1. Plugins register EditorSuggest subclasses via `plugin.registerEditorSuggest(suggest)`
 * 2. On every cursor move / document change, each registered suggest's `onTrigger()` is called
 * 3. First non-null trigger wins → `getSuggestions(context)` is called
 * 4. Items are rendered in a positioned popover via `renderSuggestion()`
 * 5. User picks one → `selectSuggestion()` handles the insertion
 *
 * This module is a vault-scoped singleton (reset on vault switch).
 *
 * @module editor-suggest-manager
 */

import type { EditorView } from '@codemirror/view'
import type { EditorPosition, IEditor } from './editor-shim.js'
import type { TFile } from './types.js'
import { EditorSuggestPopover } from './editor-suggest-popover.js'
import { errorOnce } from './log.js'

// ─── Types ─────────────────────────────────────────────────────────────────────

/**
 * The trigger info returned by `onTrigger()`.
 * Matches Obsidian's `EditorSuggestTriggerInfo`.
 */
export interface EditorSuggestTriggerInfo {
  start: EditorPosition
  end: EditorPosition
  query: string
}

/**
 * The context passed to `getSuggestions()`.
 * Matches Obsidian's `EditorSuggestContext`.
 */
export interface EditorSuggestContext extends EditorSuggestTriggerInfo {
  editor: IEditor
  file: TFile
}

/**
 * The interface an EditorSuggest instance must satisfy.
 * Plugins subclass EditorSuggest and override these methods.
 */
export interface EditorSuggestInstance {
  context: EditorSuggestContext | null
  limit: number
  onTrigger(cursor: EditorPosition, editor: IEditor, file: TFile | null): EditorSuggestTriggerInfo | null
  getSuggestions(context: EditorSuggestContext): unknown[] | Promise<unknown[]>
  renderSuggestion(value: unknown, el: HTMLElement): void
  /** Hook called after the popover rendered the items (plugins wrap it to decorate rows). */
  showSuggestions?(items: unknown[]): void
  /** Key hints from `EditorSuggest.setInstructions()`, shown under the suggestions. */
  instructions?: Array<{ command: string; purpose: string }>
  selectSuggestion(value: unknown, evt: MouseEvent | KeyboardEvent): void
  close(): void
  open(): void
}

/**
 * Dependencies injected into the manager (avoids circular imports).
 */
export interface EditorSuggestManagerDeps {
  /** Get the active CM6 EditorView (for coordsAtPos). */
  getActiveEditorView: () => EditorView | null
  /** Get an EditorShim instance for the current editor. */
  getEditor: () => IEditor | null
  /** Get the active TFile (from workspace). */
  getActiveFile: () => TFile | null
}

// ─── Manager ───────────────────────────────────────────────────────────────────

/**
 * EditorSuggestManager — Singleton per vault that drives the EditorSuggest lifecycle.
 */
export class EditorSuggestManager {
  private suggests: EditorSuggestInstance[] = []
  /** Owning plugin per suggest (only for suggests registered with a pluginId). */
  private owners = new Map<EditorSuggestInstance, string>()
  private activeSuggest: EditorSuggestInstance | null = null
  private items: unknown[] = []
  private selectedIndex = 0
  private generation = 0
  private popover: EditorSuggestPopover
  private deps: EditorSuggestManagerDeps
  private destroyed = false
  /**
   * Guards against re-entrant trigger detection while a selection is being
   * confirmed. `selectSuggestion()` typically dispatches an editor change,
   * which synchronously re-fires the CM6 ViewPlugin's update() → handleUpdate().
   * Without this flag a suggest whose insertion itself matches onTrigger() would
   * reopen and immediately re-confirm, recursing until the stack overflows.
   */
  private confirming = false

  constructor(deps: EditorSuggestManagerDeps) {
    this.deps = deps
    this.popover = new EditorSuggestPopover({
      onSelect: (index, evt) => this.confirmSelectionAt(index, evt),
      onHover: (index) => this.setSelectedIndex(index),
    })
  }

  // ─── Public API ────────────────────────────────────────────────────────────

  /**
   * Register a new EditorSuggest instance.
   * @param pluginId Owning plugin; lets `unregisterAllForPlugin()` drop it when the plugin unloads
   *                 (Obsidian removes a plugin's suggests on unload, too).
   */
  register(suggest: EditorSuggestInstance, pluginId?: string): void {
    if (this.destroyed) return
    if (!this.suggests.includes(suggest)) {
      this.suggests.push(suggest)
    }
    if (pluginId !== undefined) this.owners.set(suggest, pluginId)
  }

  /**
   * Unregister every suggest a plugin registered. An unloaded plugin typically nulls its own
   * state (`this.settings = null`), so a suggest left behind would throw on the next keystroke.
   * @returns the removed suggests, so callers can drop them from mirrored lists too.
   */
  unregisterAllForPlugin(pluginId: string): EditorSuggestInstance[] {
    const removed = this.suggests.filter((s) => this.owners.get(s) === pluginId)
    for (const suggest of removed) {
      this.unregister(suggest)
      this.owners.delete(suggest)
    }
    return removed
  }

  /** Unregister an EditorSuggest instance. */
  unregister(suggest: EditorSuggestInstance): void {
    const idx = this.suggests.indexOf(suggest)
    if (idx !== -1) {
      this.suggests.splice(idx, 1)
    }
    // If the active suggest was unregistered, close
    if (this.activeSuggest === suggest) {
      this.close()
    }
  }

  /** Whether the suggest popover is currently open. */
  isOpen(): boolean {
    return this.activeSuggest !== null
  }

  /** Get the count of registered suggests (for extension registration check). */
  get count(): number {
    return this.suggests.length
  }

  /**
   * Called from the CM6 ViewPlugin on every transaction with cursor/doc change.
   * This is the main trigger detection loop.
   */
  handleUpdate(view: EditorView): void {
    if (this.destroyed || this.confirming || this.suggests.length === 0) return

    const editor = this.deps.getEditor()
    if (!editor) return

    const file = this.deps.getActiveFile()
    const cursor = editor.getCursor()

    // If a suggest is currently active, check if we should update or close
    if (this.activeSuggest) {
      const context = this.activeSuggest.context
      if (context) {
        // Context is still valid if cursor is within or at the end of the trigger range
        const cursorOffset = editor.posToOffset(cursor)
        const startOffset = editor.posToOffset(context.start)

        if (cursorOffset < startOffset) {
          // Cursor moved before the trigger start → close
          this.close()
        } else {
          // Re-trigger: call onTrigger again to see if context changed
          const newTrigger = this.safeTrigger(this.activeSuggest, cursor, editor, file)
          if (newTrigger === null) {
            this.close()
          } else {
            // Update context and re-fetch suggestions
            const newContext: EditorSuggestContext = {
              ...newTrigger,
              editor,
              file: file!,
            }
            this.activeSuggest.context = newContext
            void this.fetchSuggestions(this.activeSuggest, newContext, view)
          }
          return
        }
      }
    }

    // No active suggest — check all registered suggests
    for (const suggest of this.suggests) {
      const triggerInfo = this.safeTrigger(suggest, cursor, editor, file)
      if (triggerInfo !== null) {
        // Build context
        const context: EditorSuggestContext = {
          ...triggerInfo,
          editor,
          file: file!,
        }
        suggest.context = context
        this.activeSuggest = suggest
        void this.fetchSuggestions(suggest, context, view)
        return
      }
    }
  }

  /** Move selection up or down. */
  moveSelection(direction: 1 | -1): boolean {
    if (!this.isOpen() || this.items.length === 0) return false
    const count = this.items.length
    this.selectedIndex = (this.selectedIndex + direction + count) % count
    this.popover.setSelectedIndex(this.selectedIndex)
    return true
  }

  /** Confirm the currently selected suggestion. */
  confirmSelection(evt: KeyboardEvent | MouseEvent): boolean {
    // A suggest may synthesize a keydown (Tasks' "empty" entry re-dispatches Enter
    // to insert a newline) from inside selectSuggestion(). Decline it so the editor
    // handles the key itself instead of re-entering selectSuggestion() forever.
    if (this.confirming) return false
    if (!this.isOpen() || this.items.length === 0) return false
    this.confirmSelectionAt(this.selectedIndex, evt)
    return true
  }

  /** Close the active suggest popover. */
  close(): void {
    if (this.activeSuggest) {
      this.activeSuggest.context = null
      this.activeSuggest = null
    }
    this.items = []
    this.selectedIndex = 0
    this.generation++
    this.popover.hide()
  }

  /** Full cleanup on vault switch. */
  destroy(): void {
    this.close()
    this.suggests = []
    this.owners.clear()
    this.destroyed = true
    this.popover.destroy()
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  /**
   * Call a suggest's `onTrigger` and treat a throw as "no trigger". The loop runs inside the CM6
   * ViewPlugin's update(); an exception escaping here crashes that ViewPlugin and with it every
   * plugin's suggests, so one faulty plugin must not take the others down.
   */
  private safeTrigger(
    suggest: EditorSuggestInstance,
    cursor: EditorPosition,
    editor: IEditor,
    file: TFile | null,
  ): EditorSuggestTriggerInfo | null {
    try {
      return suggest.onTrigger(cursor, editor, file)
    } catch (err) {
      const owner = this.owners.get(suggest) ?? 'unknown plugin'
      errorOnce(`editor-suggest-onTrigger:${owner}`, `[EditorSuggestManager] onTrigger of ${owner} threw — suggest skipped:`, err)
      return null
    }
  }

  private confirmSelectionAt(index: number, evt: KeyboardEvent | MouseEvent): void {
    if (this.confirming) return
    if (!this.activeSuggest || index < 0 || index >= this.items.length) return
    const item = this.items[index]
    const suggest = this.activeSuggest
    // Hide the popover and stop the trigger loop re-entering, but KEEP the
    // suggest's `context` alive across selectSuggestion(). Real Obsidian leaves
    // `this.context` valid for the duration of selectSuggestion() and only clears
    // it afterwards; plugins (Tasks, Natural Language Dates, Templater date
    // inserts) read `this.context.start`/`.end` inside selectSuggestion() to know
    // which trigger range to replace via editor.replaceRange(). Nulling the
    // context first (the old close()-before-select ordering) left those plugins
    // with no range: they fell back to replacing the whole line, wiping the text.
    // The `confirming` flag makes any handleUpdate fired synchronously by
    // selectSuggestion's own edit a no-op, so an inserted value that happens to
    // match onTrigger() cannot reopen + re-confirm in a loop. We tear the context
    // down in `finally`, matching real Obsidian's after-selection close.
    this.popover.hide()
    this.confirming = true
    try {
      suggest.selectSuggestion(item, evt)
    } finally {
      this.confirming = false
      this.close()
    }
  }

  private setSelectedIndex(index: number): void {
    if (index >= 0 && index < this.items.length) {
      this.selectedIndex = index
      this.popover.setSelectedIndex(index)
    }
  }

  /**
   * Fetch suggestions from the active suggest (handles sync + async).
   * Uses a generation counter to discard stale async results.
   */
  private async fetchSuggestions(
    suggest: EditorSuggestInstance,
    context: EditorSuggestContext,
    view: EditorView,
  ): Promise<void> {
    const gen = ++this.generation

    try {
      const result = suggest.getSuggestions(context)
      let items: unknown[]

      if (result instanceof Promise) {
        items = await result
      } else {
        // Even for a synchronous result, force a microtask boundary before
        // going any further. This is called from the CM6 ViewPlugin's
        // update() (see editor-suggest-extension.ts) — without an `await`
        // anywhere in this path, the function runs to completion inside that
        // same synchronous update cycle, and popover.render()'s coordsAtPos()
        // call throws "Reading the editor layout isn't allowed during an
        // update". Yielding here defers rendering to right after CM6's
        // update returns, regardless of whether the suggest is sync or async.
        await Promise.resolve()
        items = result
      }

      // Stale check: if generation changed, a newer trigger superseded us
      if (gen !== this.generation) return
      // The suggest may have been closed/unregistered while we awaited
      if (this.activeSuggest !== suggest) return

      // Apply limit
      const limit = suggest.limit > 0 ? suggest.limit : 20
      this.items = items.slice(0, limit)
      this.selectedIndex = 0

      if (this.items.length === 0) {
        this.popover.hide()
        return
      }

      // Render and show
      this.popover.render(this.items, suggest, view, context.start)
      this.popover.setSelectedIndex(0)
      suggest.showSuggestions?.(this.items)
    } catch (err) {
      console.error('[EditorSuggestManager] Error in getSuggestions:', err)
      if (gen === this.generation) {
        this.close()
      }
    }
  }
}

// ─── Module-Level Singleton ────────────────────────────────────────────────────

let instance: EditorSuggestManager | null = null

/** Get or create the EditorSuggestManager singleton. */
export function getEditorSuggestManager(deps?: EditorSuggestManagerDeps): EditorSuggestManager | null {
  if (deps) {
    // Destroy previous instance on re-init (vault switch)
    if (instance) {
      instance.destroy()
    }
    instance = new EditorSuggestManager(deps)
  }
  return instance
}

/** Destroy the current manager (vault switch / unmount). */
export function destroyEditorSuggestManager(): void {
  if (instance) {
    instance.destroy()
    instance = null
  }
}
