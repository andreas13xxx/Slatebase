/**
 * ViewRegistry — Registry for Obsidian-compatible plugin views (ItemView).
 *
 * Plugins use `workspace.registerView(viewType, viewCreator)` to register custom views.
 * The ViewRegistry stores these factories and manages view instances.
 *
 * When a plugin calls `workspace.getLeaf()` + `leaf.setViewState({ type })`, the
 * registry creates the view instance and provides a container element for rendering.
 *
 * @module view-registry
 */

import { renderLucideIconInto } from './lucide-icons'
import { setMarkdownOverride, clearMarkdownOverride } from './file-view-registry'
import { Scope } from './obsidian-api-extensions'
import { Events } from './events'
import { Component } from './component'
import { getCustomIconSvg, sizeCustomIconSvg } from '../../utils/pluginIcon'
import { EventSystem, createEventSurface, type EventSurface } from './event-system'
import { openNativeView } from './native-views'
import { findTabHeaderEl, findTabTitleEl, findTabIconEl, findResizeHandleEl } from './tab-header-dom'
import type { EventRef } from './types'
import { recordGapRead, recordGapCall, isObjectPrototypeMember } from './api-gap-registry'
import { debugOnce, warnOnce } from './log'
import { EditorShim } from './editor-shim'
import { mountLeafEditor, unmountLeafEditor } from './leaf-editor-bridge'
import { buildTFileFromPath } from './plugin-event-bridge'
import { addRibbonIcon } from './ribbon-icon-registry'
import { getCurrentPluginId } from './plugin-execution-context'
import { getSidedockController, type SidedockSide } from './sidedock-bridge'
import { createSearchView, type SearchProvider } from './search-view'

// ─── Types ─────────────────────────────────────────────────────────────────────

/**
 * ItemView — Base class for Obsidian plugin views.
 *
 * Plugins extend this to create custom views (Calendar, Kanban, etc.).
 * They override `onOpen()`, `onClose()`, `getViewType()`, `getDisplayText()`, `getIcon()`.
 */
export class ItemView {
  /** The root container element for the view */
  containerEl: HTMLElement
  /** The content container (child of containerEl) */
  contentEl: HTMLElement
  /** The element holding the view title in the header (Obsidian 1.1+) */
  titleEl: HTMLElement
  /** The parent of {@link titleEl} in the header */
  titleParentEl: HTMLElement
  /** The view header (`.view-header`), `containerEl.children[0]`. Plugins add UI via `headerEl.createDiv()`. */
  headerEl: HTMLElement
  /**
   * Header icon. Deliberately NOT created here: Hover Editor patches `load()` and only
   * builds its draggable icon when `iconEl` is unset.
   */
  iconEl?: HTMLElement
  /** Reference to the app instance */
  app: unknown
  /** The leaf this view is attached to */
  leaf: WorkspaceLeaf
  /**
   * Public hotkey scope (Obsidian API since 1.5.7). Plugins register
   * view-specific hotkeys here and activate them via
   * `app.keymap.pushScope(this.scope)` in `onOpen()` / `popScope()` in `onClose()`.
   */
  readonly scope: Scope = new Scope()
  /** Icon name shown in the tab. Plugins typically set this instead of overriding getIcon(). */
  icon: string = 'file'
  /**
   * Whether this view is intended for navigation (shows up in history, gets a
   * "back" affordance) vs. a static panel like a file explorer or calendar.
   * Defaults to true, matching real Obsidian's default for ItemView subclasses.
   */
  navigation: boolean = true

  constructor(leaf: WorkspaceLeaf) {
    this.leaf = leaf
    this.app = leaf.app
    this.containerEl = document.createElement('div')
    // `workspace-leaf-content` matches real Obsidian's actual class name for
    // ItemView.containerEl — plugin stylesheets scope layout rules to it via
    // `[data-type="..."] .view-content` (see the `dataset.type` assignment in
    // setViewState()/open() below). `plugin-view-container` is Slatebase's
    // own sizing class (App.css: flex column, height 100%) — kept alongside
    // it, not replaced by it.
    this.containerEl.className = 'plugin-view-container workspace-leaf-content'
    // Real Obsidian's ItemView.containerEl always has two children — a
    // header (children[0]) and the content pane (children[1] === contentEl).
    // Kept in sync with the equivalent constructor in install-globals.ts,
    // which is what real plugin bundles actually extend; see the comment
    // there for why this matters (children[1]-reading plugins like
    // obsidian-day-planner's Timeline/TimeTracker views).
    const headerEl = document.createElement('div')
    headerEl.className = 'view-header'
    this.headerEl = headerEl
    // `titleParentEl`/`titleEl` (Obsidian 1.1+): plugins write the view title with `this.titleEl.setText(...)`.
    this.titleParentEl = document.createElement('div')
    this.titleParentEl.className = 'view-header-title-parent'
    this.titleEl = document.createElement('div')
    this.titleEl.className = 'view-header-title'
    this.titleParentEl.appendChild(this.titleEl)
    headerEl.appendChild(this.titleParentEl)
    this.containerEl.appendChild(headerEl)
    this.contentEl = document.createElement('div')
    // `view-content` matches real Obsidian's actual class name for
    // ItemView.contentEl — see the containerEl comment above.
    this.contentEl.className = 'plugin-view-content view-content'
    this.containerEl.appendChild(this.contentEl)
  }

  /** Returns the unique view type identifier. Plugins must override this. */
  getViewType(): string {
    return ''
  }

  /** Returns the human-readable display text for the view tab. */
  getDisplayText(): string {
    return 'Plugin View'
  }

  /** Returns the icon name for the view. Real Obsidian's default reads the `icon` property. */
  getIcon(): string {
    return this.icon
  }

  /** Called when the size of this view is changed. Intentionally empty: plugins override it; Slatebase has no layout work to do. */
  onResize(): void {}

  /** Populates the pane's context menu. Plugins override to add menu items. */
  onPaneMenu(_menu: unknown, _source: string): void {}

  /** Called when the view is opened/mounted. Plugins override to build UI. */
  async onOpen(): Promise<void> {}

  /** Called when the view is closed/unmounted. Plugins override for cleanup. */
  async onClose(): Promise<void> {}

  /** Called when the view is loaded. */
  onload(): void {}

  /** Called when the view is unloaded. */
  onunload(): void {}

  /**
   * Get the view state for workspace serialization. Real Obsidian's base `View`
   * always implements this (default `{}`) — plugins routinely call
   * `leaf.view.getState()` on whatever view happens to be active without
   * checking it's overridden, so views that don't need custom state still
   * need this default rather than throwing for unrelated plugins.
   */
  getState(): Record<string, unknown> {
    return {}
  }

  /** Restore view state from workspace serialization. Default no-op. */
  async setState(state: Record<string, unknown>, result: { history?: boolean }): Promise<void> {
    void state
    void result
  }

  /** Get transient UI state (scroll position, etc.) not persisted across sessions. Default `{}`. */
  getEphemeralState(): Record<string, unknown> {
    return {}
  }

  /** Restore transient UI state. Default no-op. */
  setEphemeralState(state: Record<string, unknown>): void {
    void state
  }

  /**
   * Add an action button to the view header area.
   * Creates a button element with the given icon, title, and click callback.
   * Icon is resolved via the custom icon registry first, then Lucide.
   */
  addAction(icon: string, title: string, callback: () => void): HTMLElement {
    // Create or find the header actions container — lives inside the header
    // (children[0]), not inserted as a sibling before contentEl, which would
    // shift contentEl to children[2] and break the children[1]-is-contentEl
    // contract the constructor sets up (see there for why that matters).
    let actionsEl = this.containerEl.querySelector('.view-actions') as HTMLElement | null
    if (!actionsEl) {
      actionsEl = document.createElement('div')
      actionsEl.className = 'view-actions'
      this.headerEl.appendChild(actionsEl)
    }

    const button = document.createElement('button')
    button.className = 'view-action'
    button.setAttribute('aria-label', title)
    button.title = title
    button.addEventListener('click', callback)
    actionsEl.appendChild(button)

    // Render icon: custom icon registry first, then Lucide. Sized explicitly —
    // an unsized custom SVG defaults to the browser's intrinsic <svg> size
    // instead of the button's, so it renders invisible or oversized rather
    // than just missing (see sizeCustomIconSvg's doc comment).
    const customSvg = getCustomIconSvg(icon)
    if (customSvg) {
      button.innerHTML = sizeCustomIconSvg(customSvg, 16)
    } else {
      renderLucideIconInto(button, icon)
    }

    return button
  }
}

/**
 * Location of a WorkspaceLeaf within the Slatebase UI. `plugin-split`: a leaf in a split the
 * plugin built and placed in its own DOM (`workspace.createLeafInParent()`), e.g. a Hover
 * Editor popover. It is no main-area leaf, so `getLeaf(false)` never reuses it.
 */
export type LeafLocation = 'main' | 'right-sidebar' | 'left-sidebar' | 'plugin-split'

// ─── TextFileView ────────────────────────────────────────────────────────────

/**
 * TextFileView — Base class for file-backed plugin views.
 *
 * In Obsidian, TextFileView extends FileView (which extends ItemView) and provides:
 * - Automatic file loading (`loadFile` → `onLoadFile` → `setViewData`)
 * - Automatic save coordination (`requestSave` → `getViewData` → vault.modify)
 * - `data` property holding the current file text content
 * - `file` reference to the associated TFile
 *
 * Plugins like Kanban extend this instead of ItemView to get file-backed view semantics.
 * They override `getViewData()`, `setViewData(data, clear)`, and `clear()`.
 */
export class TextFileView extends ItemView {
  /** The file currently open in this view (null until loadFile is called) */
  file: { path: string; name: string; basename: string; extension: string; stat: { mtime: number; ctime: number; size: number }; parent: unknown } | null = null

  /** The raw text content of the file */
  data: string = ''

  /** Whether a save has been requested but not yet flushed */
  private _saveRequested: boolean = false

  /** Timer ID for debounced save */
  private _saveTimerId: ReturnType<typeof setTimeout> | null = null

  /** Save debounce interval in ms */
  private static readonly SAVE_DEBOUNCE_MS = 2000

  /**
   * Returns the view type. Plugins must override.
   */
  getViewType(): string {
    return ''
  }

  /**
   * Returns the display text for the tab (defaults to the file's basename).
   */
  getDisplayText(): string {
    return this.file?.basename ?? 'File View'
  }

  // ─── File Lifecycle ──────────────────────────────────────────────────────

  /**
   * Load a file into this view.
   * Calls `onUnloadFile` for the previous file, reads the new file content,
   * then calls `onLoadFile` → `setViewData(data, clear=true)`.
   *
   * @param file - TFile to load
   */
  async loadFile(file: { path: string; name: string; basename: string; extension: string; stat: { mtime: number; ctime: number; size: number }; parent: unknown }): Promise<void> {
    // Unload the previous file if any
    if (this.file && this.file !== file) {
      await this.onUnloadFile(this.file)
    }

    this.file = file

    // Read file content via vault shim
    try {
      const vault = (this.app as { vault?: { read: (f: unknown) => Promise<string> } })?.vault
      if (vault) {
        this.data = await vault.read(file)
      } else {
        this.data = ''
      }
    } catch (err) {
      console.error(`[TextFileView] Failed to read file "${file.path}":`, err)
      this.data = ''
    }

    // Notify subclass
    await this.onLoadFile(file)
  }

  /**
   * Called when a file is loaded into this view.
   * Default implementation calls `setViewData(data, clear=true)`.
   * Plugins can override to add pre-processing.
   */
  async onLoadFile(file: { path: string; name: string; basename: string; extension: string; stat: { mtime: number; ctime: number; size: number }; parent: unknown }): Promise<void> {
    void file
    this.setViewData(this.data, true)
  }

  /**
   * Called when a file is unloaded from this view (before a new file is loaded or on close).
   * Default implementation saves pending changes.
   * Plugins can override for cleanup.
   */
  async onUnloadFile(file: { path: string; name: string; basename: string; extension: string; stat: { mtime: number; ctime: number; size: number }; parent: unknown }): Promise<void> {
    void file
    // Flush pending save
    await this.save(true)
  }

  // ─── Data Access (plugins override these) ────────────────────────────────

  /**
   * Get the current view data (text content).
   * Plugins override this to serialize their state back to markdown/text.
   */
  getViewData(): string {
    return this.data
  }

  /**
   * Set the view data. Called when a file is first loaded (`clear=true`)
   * or when external changes are detected (`clear=false`).
   * Plugins override this to parse and render the content.
   *
   * @param data - The file content as text
   * @param clear - Whether this is a fresh load (true) or an incremental update (false)
   */
  setViewData(data: string, clear?: boolean): void {
    void clear
    this.data = data
  }

  /**
   * Clear the view's internal state.
   * Called by Obsidian after unloading a file, before loading the next one.
   * Plugins override to reset their internal state.
   */
  clear(): void {
    // Default no-op — plugins override
  }

  // ─── Save Coordination ───────────────────────────────────────────────────

  /**
   * Request a save of the current view data.
   * The save is debounced — multiple calls within the debounce window
   * result in a single save at the end.
   */
  requestSave(): void {
    this._saveRequested = true

    if (this._saveTimerId !== null) {
      clearTimeout(this._saveTimerId)
    }

    this._saveTimerId = setTimeout(() => {
      this._saveTimerId = null
      void this.save(false)
    }, TextFileView.SAVE_DEBOUNCE_MS)
  }

  /**
   * Perform the actual save. Reads `getViewData()` and writes to the vault.
   *
   * @param force - If true, skip the debounce check and save immediately
   */
  async save(force: boolean): Promise<void> {
    if (!force && !this._saveRequested) return
    if (!this.file) return

    // Cancel pending debounce timer
    if (this._saveTimerId !== null) {
      clearTimeout(this._saveTimerId)
      this._saveTimerId = null
    }

    this._saveRequested = false

    const newData = this.getViewData()

    // Only write if data actually changed
    if (newData === this.data && !force) return

    this.data = newData

    try {
      const vault = (this.app as { vault?: { modify: (f: unknown, content: string) => Promise<void> } })?.vault
      if (vault) {
        await vault.modify(this.file, newData)
      }
    } catch (err) {
      console.error(`[TextFileView] Failed to save file "${this.file.path}":`, err)
    }
  }

  // ─── View State (integrates with workspace layout persistence) ───────────

  /**
   * Get the view state for workspace serialization.
   * Includes the file path so the view can be restored.
   */
  getState(): Record<string, unknown> {
    return {
      file: this.file?.path ?? null,
    }
  }

  /**
   * Restore view state from workspace serialization.
   * Loads the file if a path is present in the state.
   */
  async setState(state: Record<string, unknown>, result: { history?: boolean }): Promise<void> {
    void result
    if (state.file && typeof state.file === 'string') {
      // Resolve file from vault
      const vault = (this.app as { vault?: { getAbstractFileByPath: (path: string) => unknown } })?.vault
      if (vault) {
        const file = vault.getAbstractFileByPath(state.file as string) as { path: string; name: string; basename: string; extension: string; stat: { mtime: number; ctime: number; size: number }; parent: unknown } | null
        if (file) {
          await this.loadFile(file)
        }
      }
    }
  }

  // ─── Lifecycle Overrides ─────────────────────────────────────────────────

  /**
   * Called when the view is closed. Flushes pending saves and unloads the file.
   */
  async onClose(): Promise<void> {
    if (this.file) {
      await this.onUnloadFile(this.file)
    }
    if (this._saveTimerId !== null) {
      clearTimeout(this._saveTimerId)
      this._saveTimerId = null
    }
  }

  /**
   * Add a child component to this view.
   * In Obsidian, this tracks child components for lifecycle management.
   * In Slatebase, we just return the child for basic compatibility.
   */
  addChild<T>(child: T): T {
    return child
  }

  /**
   * Remove a child component from this view.
   * No-op in Slatebase (Obsidian uses this for lifecycle cleanup).
   */
  removeChild<T>(child: T): T {
    return child
  }

  /**
   * Register a callback for component cleanup.
   * In Obsidian, this registers cleanup functions called on unload.
   */
  register(cb: unknown): void {
    void cb
  }
}

// ─── Layout tree (Obsidian's WorkspaceItem hierarchy) ─────────────────────────
//
// Real Obsidian: WorkspaceItem ← WorkspaceParent ← WorkspaceSplit/WorkspaceTabs,
// WorkspaceSplit ← WorkspaceContainer ← WorkspaceRoot, WorkspaceSplit ←
// WorkspaceSidedock, and WorkspaceItem ← WorkspaceLeaf. `WorkspaceShim.rootSplit`
// mirrors Slatebase's pane tree with these classes (see
// `WorkspaceShim.setPaneLayout()`), so plugins that walk `rootSplit.children`
// or check `leaf.parent instanceof WorkspaceTabs` see the actual split panes.

/** Base of every layout node. */
export class WorkspaceItem extends Events {
  /**
   * Stable id of the item (undocumented `id` on every Obsidian layout node, leaves included;
   * plugins use it as a map key, Vertical Tabs keys its groups by `leaf.parent.id`).
   */
  id: string = Math.random().toString(16).slice(2, 18).padEnd(16, '0')
  /** The enclosing split or tab group; `null` at the root of an area. */
  parent: WorkspaceParent | null = null
  /**
   * Lifecycle owner of what plugins attach to this item (Obsidian: unloaded with the item).
   * Plugins call `item.component.addChild(...)`; @ophidian/core (Hover Editor) does it on
   * `container.component` for its per-window components.
   */
  readonly component = new Component()
  /** Last size set through `setDimension()` (Obsidian: flex-grow share in its split), `null` = auto. */
  dimension: number | null = null

  /** Legacy name of `parent` (Obsidian < 1.6.6); plugins such as Hover Editor still use it. */
  get parentSplit(): WorkspaceParent | null { return this.parent }
  set parentSplit(parent: WorkspaceParent | null) { this.parent = parent }

  /** Sets the enclosing parent, as Obsidian's `setParent()` does. */
  setParent(parent: WorkspaceParent): void {
    this.parent = parent
  }

  /**
   * Records the item's size share. Slatebase's pane sizes belong to its own pane tree, so the
   * value is kept for plugins that read it back but does not resize anything on screen.
   */
  setDimension(dimension: number | null): void {
    if (dimension !== null) debugOnce('workspace-item::setDimension', '[WorkspaceItem] setDimension() is recorded but does not resize panes; Slatebase sizes its panes itself.')
    this.dimension = dimension
  }

  private detachedResizeHandle: HTMLElement | null = null

  /**
   * The divider that resizes this item (undocumented `resizeHandleEl`, present on every
   * Obsidian layout node; Vertical Tabs listens for `dblclick` on it to equalise a split).
   * A getter, not a snapshot: it is the real `PaneSplitHandle` next to the item's pane, so
   * plugin listeners hear real user input. A leaf uses its tab group's handle. An item that
   * has no divider (the only pane of an area, an item not on screen) gets a detached
   * element, as Obsidian's first item in a split has no visible one either.
   */
  get resizeHandleEl(): HTMLElement {
    const real = findResizeHandleEl(this.id) ?? (this.parent ? findResizeHandleEl(this.parent.id) : null)
    if (real) return real
    if (!this.detachedResizeHandle) {
      this.detachedResizeHandle = document.createElement('div')
      this.detachedResizeHandle.className = 'workspace-leaf-resize-handle'
    }
    return this.detachedResizeHandle
  }

  /** Walks up to the root of this item's area (`rootSplit`, `leftSplit`, `rightSplit`). */
  getRoot(): WorkspaceItem {
    return this.parent ? this.parent.getRoot() : this
  }

  /**
   * The nearest enclosing container. Never `null`, as in Obsidian: sidedock leaves and
   * not-yet-attached items belong to the (single) main window, whose container plugins
   * read `.doc`/`.win` from (Outliner's drag-and-drop does).
   */
  getContainer(): WorkspaceContainer {
    const root = this.getRoot()
    return root instanceof WorkspaceContainer ? root : getMainWindowContainer()
  }
}

/** Tells the console that a plugin edits the mirrored layout tree. */
function warnLayoutMutation(): void {
  warnOnce('workspace-parent::mutate', '[WorkspaceParent] A plugin changes the layout tree (insertChild/removeChild/replaceChild). Slatebase keeps its own pane tree, so the change is not shown and may be overwritten.')
}

/** A layout node with children (split or tab group). */
export class WorkspaceParent extends WorkspaceItem {
  children: WorkspaceItem[] = []

  /**
   * Inserts `child` at `index` and sets its parent. Only this shim's mirror changes:
   * Slatebase's pane tree owns the real layout and rebuilds the mirror from it.
   */
  insertChild(index: number, child: WorkspaceItem): void {
    warnLayoutMutation()
    child.parent = this
    this.children.splice(index, 0, child)
  }

  /** Removes `child` (see `insertChild` for the limits). */
  removeChild(child: WorkspaceItem): void {
    warnLayoutMutation()
    const i = this.children.indexOf(child)
    if (i < 0) return
    this.children.splice(i, 1)
    if (child.parent === this) child.parent = null
  }

  /** Replaces the child at `index` (see `insertChild` for the limits). */
  replaceChild(index: number, child: WorkspaceItem): void {
    warnLayoutMutation()
    const old = this.children[index]
    if (old && old.parent === this) old.parent = null
    child.parent = this
    this.children.splice(index, 1, child)
  }
}

/**
 * A split. `direction` uses Obsidian's naming, which names the *divider*:
 * `'vertical'` = children side by side, `'horizontal'` = children stacked.
 */
export class WorkspaceSplit extends WorkspaceParent {
  readonly type: string = 'split'
  direction: 'vertical' | 'horizontal' = 'vertical'
  /** The split's element (Obsidian: `.workspace-split`). Plugins insert it into their own DOM. */
  readonly containerEl: HTMLElement = document.createElement('div')

  /**
   * Obsidian's constructor takes `(workspace, direction)`; Hover Editor builds its popover's
   * root split as `new WorkspaceSplit(app.workspace, 'vertical')`. Both are optional here
   * because Slatebase's own mirror classes construct splits without them.
   */
  constructor(_workspace?: unknown, direction?: 'vertical' | 'horizontal') {
    super()
    this.containerEl.className = 'workspace-split'
    this.setDirection(direction ?? 'vertical')
  }

  /** Sets the divider direction and the matching `mod-vertical`/`mod-horizontal` class. */
  setDirection(direction: 'vertical' | 'horizontal'): void {
    this.direction = direction
    this.containerEl.classList.toggle('mod-vertical', direction === 'vertical')
    this.containerEl.classList.toggle('mod-horizontal', direction === 'horizontal')
  }
}

/** A tab group — one Slatebase pane. `children` are its leaves. */
export class WorkspaceTabs extends WorkspaceParent {
  readonly type: string = 'tabs'
  /** The tab group's element (Obsidian: `.workspace-tabs`). */
  readonly containerEl: HTMLElement = Object.assign(document.createElement('div'), { className: 'workspace-tabs' })
  /** Index of the active tab within `children`. */
  currentTab = 0
  /**
   * Whether the group shows stacked tabs (Obsidian's "Toggle stacked tabs"). Plugins read it on
   * `leaf.parent` without a check (Vertical Tabs: `leaf.parent.isStacked`).
   */
  isStacked = false
}

/** A split that owns a window/document (Obsidian: root split or popout window). */
export class WorkspaceContainer extends WorkspaceSplit {
  get win(): Window { return window }
  get doc(): Document { return document }

  /** Focuses the container's window (Obsidian: brings a popout window to front). */
  focus(): void {
    this.win.focus()
  }
}

/** The main editing area's root split (`workspace.rootSplit`). */
export class WorkspaceRoot extends WorkspaceContainer {}

let mainWindowContainer: WorkspaceContainer | null = null

/** Registers the main window's container (the workspace's `rootSplit`) as `getContainer()` fallback. */
export function registerMainWindowContainer<T extends WorkspaceContainer>(container: T): T {
  mainWindowContainer = container
  return container
}

/** The main window's container; a standalone root if no workspace has registered one yet. */
export function getMainWindowContainer(): WorkspaceContainer {
  return (mainWindowContainer ??= new WorkspaceRoot())
}

/** Whether the real side panel is hidden; `false` (and a one-time note) without a mounted host. */
function isSidedockCollapsed(side: SidedockSide): boolean {
  const host = getSidedockController()
  if (!host) {
    debugOnce('sidedock::no-host', '[Sidedock] No side panel host is mounted; sidedocks report "expanded" and ignore collapse/expand/toggle.')
    return false
  }
  return host.isCollapsed(side)
}

/** Brings the real side panel into the requested state, toggling only when it differs. */
function setSidedockCollapsed(side: SidedockSide, collapsed: boolean): void {
  const host = getSidedockController()
  if (!host) {
    isSidedockCollapsed(side)
    return
  }
  if (host.isCollapsed(side) !== collapsed) host.toggle(side)
}

/**
 * A sidebar split (`workspace.leftSplit`/`rightSplit`), wired to Slatebase's
 * real side panels through `sidedock-bridge.ts`: left = sidebar, right = context panel.
 */
export class WorkspaceSidedock extends WorkspaceSplit {
  private readonly side: SidedockSide

  constructor(side: SidedockSide = 'left') {
    super()
    this.side = side
  }

  /** `true` while the panel is hidden. */
  get collapsed(): boolean { return isSidedockCollapsed(this.side) }

  toggle(): void { setSidedockCollapsed(this.side, !isSidedockCollapsed(this.side)) }
  collapse(): void { setSidedockCollapsed(this.side, true) }
  expand(): void { setSidedockCollapsed(this.side, false) }
}

/**
 * The mobile drawer container. Slatebase's side panels already become drawers
 * on small screens, so it controls the same panel as the sidedock of its side.
 */
export class WorkspaceMobileDrawer extends WorkspaceParent {
  private readonly side: SidedockSide

  constructor(side: SidedockSide = 'left') {
    super()
    this.side = side
  }

  /** `true` while the drawer is closed. */
  get collapsed(): boolean { return isSidedockCollapsed(this.side) }

  toggle(): void { setSidedockCollapsed(this.side, !isSidedockCollapsed(this.side)) }
  collapse(): void { setSidedockCollapsed(this.side, true) }
  expand(): void { setSidedockCollapsed(this.side, false) }
}

/**
 * Floating (popout) layout group. Slatebase has no popout windows: its one
 * instance, `workspace.floatingSplit`, always has no children.
 */
export class WorkspaceFloating extends WorkspaceParent {
  readonly type: string = 'floating'
}

/**
 * A popout window root. Slatebase has no popout windows, so no instance is
 * ever created; the class exists for `instanceof` and `extends`.
 */
export class WorkspaceWindow extends WorkspaceContainer {}

/**
 * Fields community plugins attach to leaves themselves; they are not Obsidian API.
 * Real Obsidian leaves are plain objects, so an unset one reads `undefined` and
 * plugins rely on that (`leaf.guessedCreationTime || (leaf.guessedCreationTime = now)`,
 * `{ ...leaf.openTabSettings }`). The gap proxy's truthy no-op would send them down the
 * wrong branch and log a false gap. A plugin's own assignment is stored on the leaf
 * and read back normally.
 * - `isFlowBlock`: make-md flag on the leaves it creates.
 * - `guessedCreationTime`: Vertical Tabs creation timestamp, set in its `setParent` patch.
 * - `openTabSettings`: Open Tab Settings per-leaf state (`isPreview`, `openedTime`, `openInfo`).
 */
const PLUGIN_OWNED_LEAF_FIELDS: readonly string[] = ['isFlowBlock', 'guessedCreationTime', 'openTabSettings']

/**
 * WorkspaceLeaf — Stub for Obsidian's WorkspaceLeaf.
 *
 * In Obsidian, a leaf is a slot in the workspace that holds a view.
 * In Slatebase, we use a simplified version that just holds the view instance
 * and provides the `setViewState` / `open` interface.
 */
export class WorkspaceLeaf extends WorkspaceItem {
  /** The view currently rendered in this leaf */
  view: ItemView | null = null
  /** Reference to the app instance */
  app: unknown
  /**
   * The location of this leaf in the workspace layout. Not `readonly`:
   * `ViewRegistry.moveLeafToSide()` reassigns it when a user drags a plugin's
   * sidebar view to the other side — the wrapping Proxy (see
   * `wrapWithProxy()`) has no `set` trap, so writes to other fields (e.g.
   * `view`) already pass straight through elsewhere in this file, this is
   * not a new exposure.
   */
  location: LeafLocation
  /** The container element for this leaf (wraps the view's containerEl) */
  readonly containerEl: HTMLElement
  /**
   * Real Obsidian's active hover preview popover anchored to this leaf, if any.
   * Slatebase's hover previews aren't tracked per-leaf (see hover-link-bus.ts),
   * so this stays null — present only so `leaf.hoverPopover` reads don't fail.
   */
  hoverPopover: unknown = null
  /**
   * Navigation history of the leaf (undocumented `leaf.history`). Slatebase keeps
   * its own back/forward history, so this stays empty — present so plugins that
   * save and restore it around `setViewState()` (Homepage) don't fail.
   */
  history: { backHistory: unknown[]; forwardHistory: unknown[] } = { backHistory: [], forwardHistory: [] }
  /**
   * Linked-view group id (`setGroup()`/`setGroupMember()`), `null` when the
   * leaf is in no group. `workspace.getGroupLeaves(group)` reads it.
   */
  group: string | null = null

  // `parent` (inherited from WorkspaceItem) is the WorkspaceTabs of the pane
  // that shows this leaf's tab — kept current by WorkspaceShim.setPaneLayout().
  // Sidebar leaves and leaves without a tab stay `null`.

  /** Rendered width of the leaf in pixels (undocumented `leaf.width`); 0 while detached. */
  get width(): number {
    return this.renderedEl().clientWidth
  }

  /** Rendered height of the leaf in pixels (undocumented `leaf.height`). */
  get height(): number {
    return this.renderedEl().clientHeight
  }

  /** The element that is actually on screen: the view's own container, else the leaf wrapper. */
  private renderedEl(): HTMLElement {
    return (this.view as unknown as { containerEl?: HTMLElement } | null)?.containerEl ?? this.containerEl
  }

  /** True while the leaf's content is attached and laid out (undocumented `isVisible()`). */
  isVisible(): boolean {
    const el = this.renderedEl()
    return el.isConnected && el.getClientRects().length > 0
  }

  /** Epoch ms of the last activation (`leaf.activeTime`), 0 = never active. */
  activeTime = 0
  private pinnedState = false

  /**
   * Pin state (undocumented `leaf.pinned` read). Read-only: change it through
   * `setPinned()` so `pinned-change` fires. For a leaf shown in a tab, the
   * workspace shim mirrors the tab's pin state into it on every layout refresh.
   */
  get pinned(): boolean {
    return this.pinnedState
  }

  /** Absent for a detached leaf: plugins call `new WorkspaceLeaf(app)` (Hover Editor). */
  private readonly registry: ViewRegistry | undefined
  private readonly leafEvents = new EventSystem()

  constructor(app: unknown, registry?: ViewRegistry, location: LeafLocation = 'main') {
    super()
    this.app = app
    this.registry = registry
    this.location = location
    this.containerEl = document.createElement('div')
    this.containerEl.className = 'workspace-leaf'
  }

  /**
   * Leaf-scoped events ('pinned-change', 'group-change'). Real Obsidian's
   * `WorkspaceLeaf` extends `WorkspaceItem extends Events`, so these exist
   * directly on the leaf, separate from the shared workspace-wide event bus.
   */
  on(name: string, callback: (...args: unknown[]) => unknown, ctx?: unknown): EventRef {
    return this.leafEvents.on(name, callback, ctx)
  }

  off(name: string, callback: (...args: unknown[]) => unknown): void {
    this.leafEvents.off(name, callback)
  }

  offref(ref: EventRef): void {
    this.leafEvents.offref(ref)
  }

  trigger(name: string, ...args: unknown[]): void {
    this.leafEvents.trigger(name, ...args)
  }

  /**
   * Leaf pinning tracks just enough state for `togglePinned()`/`setPinned()`
   * round-trips and fires the real 'pinned-change' event plugins may listen for.
   */
  togglePinned(): void {
    this.setPinned(!this.pinnedState)
  }

  setPinned(pinned: boolean): void {
    if (this.pinnedState === pinned) return
    this.pinnedState = pinned
    this.leafEvents.trigger('pinned-change', pinned)
  }

  /**
   * Link this leaf with `other` (Obsidian's linked views, e.g. a linked
   * outline or backlinks pane). Joins `other`'s group, creating one first if
   * `other` has none.
   */
  setGroupMember(other: WorkspaceLeaf): void {
    if (!other.group) other.setGroup(`group-${Math.random().toString(36).slice(2, 10)}`)
    this.setGroup(other.group ?? '')
  }

  /** Put this leaf into a linked-view group (empty string leaves every group). */
  setGroup(group: string): void {
    const next = group || null
    if (this.group === next) return
    this.group = next
    this.leafEvents.trigger('group-change', next)
  }

  /** Placeholders for tabs that are not on screen (sidebar leaves, closed tabs). */
  private detachedTabEls: { header: HTMLElement; title: HTMLElement; icon: HTMLElement } | null = null

  /** Path the leaf's tab carries in the tab strip, or null without a view. */
  private tabPath(): string | null {
    const view = this.view as unknown as { getViewType?: () => string; file?: { path?: string } | null } | null
    const type = view?.getViewType?.()
    if (!type) return null
    if (type === 'markdown') return view?.file?.path ?? null
    return `__view::${type}`
  }

  private detachedTab(): { header: HTMLElement; title: HTMLElement; icon: HTMLElement } {
    if (!this.detachedTabEls) {
      const header = document.createElement('div')
      const title = document.createElement('div')
      const icon = document.createElement('div')
      header.append(icon, title)
      this.detachedTabEls = { header, title, icon }
    }
    return this.detachedTabEls
  }

  /**
   * The leaf's tab in the real tab strip (Obsidian: `tabHeaderEl`). A getter,
   * not a snapshot — the strip is re-rendered by React. Falls back to a
   * detached element when the tab is not mounted (sidebar leaf, closed tab).
   */
  get tabHeaderEl(): HTMLElement {
    return findTabHeaderEl(this.tabPath()) ?? this.detachedTab().header
  }

  /** The tab's title element (Obsidian: `tabHeaderInnerTitleEl`). */
  get tabHeaderInnerTitleEl(): HTMLElement {
    const tab = findTabHeaderEl(this.tabPath())
    return (tab && findTabTitleEl(tab)) ?? this.detachedTab().title
  }

  /** The tab's icon element (Obsidian: `tabHeaderInnerIconEl`). */
  get tabHeaderInnerIconEl(): HTMLElement {
    const tab = findTabHeaderEl(this.tabPath())
    return (tab && findTabIconEl(tab)) ?? this.detachedTab().icon
  }

  /**
   * Refreshes the leaf's tab header from its view (Obsidian: `updateHeader()`, called
   * from `setViewState()` and whenever a view's title or icon changes). Plugins patch it
   * with monkey-around (Day Planner) and call the original, so it must exist.
   * Only a header that Slatebase does not render is written here; the mounted tab strip is
   * React-owned and derives its title and icon from the same view on its own render.
   */
  updateHeader(): void {
    if (findTabHeaderEl(this.tabPath())) return
    const tab = this.detachedTab()
    tab.title.textContent = this.view?.getDisplayText() ?? ''
    tab.header.setAttribute('aria-label', tab.title.textContent)
    tab.icon.dataset.icon = this.view?.getIcon() ?? ''
  }

  /** Whether the leaf may navigate to another file (Obsidian: not while pinned). */
  canNavigate(): boolean {
    return !this.pinnedState
  }

  /** Layout node of the leaf as Obsidian stores it in `workspace.json`. */
  serialize(): { id: string; type: 'leaf'; state: { type: string; state: Record<string, unknown> }; pinned?: boolean; group?: string } {
    return {
      id: this.id,
      type: 'leaf',
      state: this.getViewState(),
      ...(this.pinnedState ? { pinned: true } : {}),
      ...(this.group ? { group: this.group } : {}),
    }
  }

  /** Called by Obsidian when the leaf is resized. No layout to react to here. */
  onResize(): void {}

  /**
   * Run the view's load lifecycle before onOpen(), matching real Obsidian's
   * Component -> View -> ItemView chain (WorkspaceLeaf calls `view.load()`,
   * which sets the loaded flag and invokes `onload()`, before `onOpen()`).
   * Real plugin views (Component-backed, via the global `obsidian.ItemView`)
   * expose `load()`; our lightweight in-repo ItemView/TextFileView mocks
   * (used by tests) only implement the no-op `onload()`, so fall back to
   * calling that directly and flagging `_loaded` ourselves.
   */
  private runViewLoad(view: ItemView, viewType: string): void {
    const viewAny = view as unknown as Record<string, unknown>
    try {
      if (typeof viewAny.load === 'function') {
        (viewAny.load as () => void).call(view)
      } else {
        (viewAny as { _loaded?: boolean })._loaded = true
        view.onload()
      }
    } catch (err) {
      console.error(`[WorkspaceLeaf] Error in onload for view "${viewType}":`, err)
    }
  }

  /**
   * Counterpart to runViewLoad — real Component-backed views expose `unload()`,
   * which deregisters everything `load()`/`onload()` set up via registerDomEvent/
   * registerInterval/registerEvent/register before calling `onunload()`. Without
   * this, those subscriptions would survive the view closing.
   */
  private runViewUnload(view: ItemView, viewType: string): void {
    const viewAny = view as unknown as Record<string, unknown>
    try {
      if (typeof viewAny.unload === 'function') {
        (viewAny.unload as () => void).call(view)
      } else {
        view.onunload()
      }
    } catch (err) {
      // Best-effort cleanup that never affects the leaf detaching (the view is
      // already removed either way) — some plugins (e.g. Excalidraw) null out
      // their own state in onClose() and then dereference it again in
      // onunload(), which would throw here in real Obsidian too. Not worth
      // surfacing as an error since there's nothing actionable on our end.
      console.debug(`[WorkspaceLeaf] Error in onunload for view "${viewType}":`, err)
    }
  }

  /**
   * Set the view state — triggers view creation/open.
   * Plugins call `leaf.setViewState({ type: 'my-view' })` to activate a registered view.
   * For TextFileView-based views, `state.state.file` specifies the file path to load.
   */
  async setViewState(state: { type: string; active?: boolean; state?: Record<string, unknown>; popstate?: boolean }): Promise<void> {
    const viewType = state.type
    if (!this.registry) {
      warnOnce('workspace-leaf::detached-setViewState', '[WorkspaceLeaf] setViewState() on a leaf created with `new WorkspaceLeaf(app)`: it belongs to no workspace, so no view is opened.')
      return
    }
    this.pendingViewState = null
    const creator = this.registry.getViewCreator(viewType)
    if (!creator) {
      if (viewType === 'markdown' && this.location === 'plugin-split') {
        const filePath = typeof state.state?.file === 'string' ? state.state.file : null
        if (filePath) await this.openNoteHere(filePath)
        else warnOnce('workspace-leaf::plugin-split::no-file', '[WorkspaceLeaf] setViewState({ type: "markdown" }) without state.file in a plugin split: no note to open.')
        return
      }
      if (viewType === 'search' && this.location === 'plugin-split') {
        await this.openSearchHere(state.state)
        return
      }
      if (viewType === 'markdown') {
        // "markdown" isn't a plugin view — it's Slatebase's native editor, which
        // lives outside the ViewRegistry entirely. Plugins call this to implement
        // "Open as Markdown" (Kanban's board menu, etc.): the file's frontmatter
        // still matches the plugin's file-view matcher, so without an explicit
        // override TabContent would just re-open the plugin view on the very next
        // render. Recording the override here and handing off to the native
        // workspace open is what actually makes the switch stick.
        const filePath = (typeof state.state?.file === 'string' ? state.state.file : null)
          ?? (this.view as unknown as { file?: { path?: string } } | null)?.file?.path
          ?? null
        if (filePath) {
          setMarkdownOverride(filePath)
          const workspace = (this.app as { workspace?: { openFileDirectly?: (filePath: string) => void } })?.workspace
          if (workspace && typeof workspace.openFileDirectly === 'function') {
            workspace.openFileDirectly(filePath)
          }
        }
        return
      }
      // A view Slatebase renders itself (a tab by file extension, or a panel via a core
      // command) -- see native-views.ts. Only a type in neither place is a real gap.
      const opened = openNativeView(viewType, state.state, {
        openFile: (filePath) => {
          const workspace = (this.app as { workspace?: { openFileDirectly?: (filePath: string) => void } })?.workspace
          workspace?.openFileDirectly?.(filePath)
        },
        executeCommand: (commandId) => {
          const commands = (this.app as { commands?: { executeCommandById?: (id: string) => boolean } })?.commands
          return commands?.executeCommandById?.(commandId) === true
        },
      })
      if (!opened) {
        // Obsidian keeps a leaf whose view type is not registered (yet) as a deferred leaf: it holds the
        // requested state and opens the view once a plugin registers the type. A plugin may legitimately
        // call setViewState() before its own registerView() (Spaced Repetition restores its sidebar first).
        this.pendingViewState = state
        debugOnce(`workspace-leaf::deferred::${viewType}`, `[WorkspaceLeaf] No view registered for type "${viewType}" yet: the leaf waits and opens it once a plugin registers the type.`)
      }
      return
    }

    // Switching to an actual registered plugin view for this file (e.g. Kanban's
    // "Open as Kanban Board") lifts any earlier markdown override so the file
    // opens as the plugin view again next time.
    const targetFilePath = typeof state.state?.file === 'string' ? state.state.file : null
    if (targetFilePath) {
      clearMarkdownOverride(targetFilePath)
    }

    // Close existing view if any (Req 2.6: onClose before DOM removal before new view)
    // Capture reference before async call to prevent race condition if onClose nullifies this.view
    this.releaseNoteEditor()
    if (this.view) {
      const oldView = this.view
      this.view = null
      try {
        await oldView.onClose()
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error closing view "${oldView.getViewType()}":`, err)
      }
      this.runViewUnload(oldView, oldView.getViewType())
      oldView.containerEl.remove()
    }

    // Create and open new view
    const view = creator(this) as ItemView
    this.view = view
    // Plugin styles are scoped by CssInjector to the owning plugin's
    // data attribute. Put that attribute on the view root so the styles apply
    // consistently to main, sidebar, and file-backed plugin views.
    const pluginId = this.registry?.getPluginIdForView(viewType)
    if (pluginId) {
      view.containerEl.dataset.pluginId = pluginId
    }
    // Real Obsidian sets `data-type="<viewType>"` on `.workspace-leaf-content`
    // (= ItemView.containerEl) — plugin stylesheets routinely scope layout
    // rules to it (obsidian-day-planner's `[data-type="planner-timeline"]
    // .view-content { display: grid; ... }` is what actually lays out its
    // Timeline view; without this attribute the selector never matches and
    // everything falls back to plain block stacking).
    view.containerEl.dataset.type = viewType
    // Mount view's containerEl inside the leaf's containerEl (Obsidian pattern)
    this.containerEl.appendChild(view.containerEl)

    // If the view is a TextFileView (duck-type: has getViewData/setViewData/requestSave)
    // and state includes a file path, load the file before calling onOpen.
    const viewAny = view as unknown as Record<string, unknown>
    // A plain FileView (binary files, e.g. `.xmind`) has no text data but loads its file the same way.
    const isTextFileView = (typeof viewAny.getViewData === 'function'
      && typeof viewAny.setViewData === 'function'
      && typeof viewAny.requestSave === 'function')
      || typeof viewAny.onLoadFile === 'function'
    if (isTextFileView && state.state?.file && typeof state.state.file === 'string') {
      // Load then onOpen — matches real Obsidian's Component.load() (which runs
      // onload()) followed by the leaf's own onOpen() call. Some plugins (Excalidraw)
      // do their core setup in onload(); others (Kanban) do it in onOpen(). Both must run.
      this.runViewLoad(view, viewType)
      try {
        await view.onOpen()
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error in onOpen for TextFileView "${viewType}":`, err)
      }
      // Then load the file via setState → loadFile → setViewData
      try {
        await (viewAny as unknown as { setState(state: Record<string, unknown>, result: { history?: boolean }): Promise<void> }).setState(state.state, { history: !!state.popstate })
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error loading file in TextFileView "${viewType}":`, err)
      }
      // Ensure a Slatebase tab is open for this file, same as openFile() does below.
      // TextFileView-based views (Kanban, etc.) render inside the file's own tab —
      // without this, a view opened via setViewState() (e.g. a "new board" command)
      // never becomes visible because no tab exists for it yet.
      try {
        const workspace = (this.app as { workspace?: { openFileDirectly?: (filePath: string) => void } })?.workspace
        if (workspace && typeof workspace.openFileDirectly === 'function') {
          workspace.openFileDirectly(state.state.file)
        }
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error opening tab for TextFileView "${viewType}":`, err)
      }
    } else {
      // Load then onOpen — see comment above.
      this.runViewLoad(view, viewType)
      try {
        await view.onOpen()
      } catch (err) {
        // Req 13.3: Log error but keep view in leaf (graceful degradation)
        console.error(`[WorkspaceLeaf] Error opening view "${viewType}":`, err)
      }
    }

    // Notify the registry that a view was activated
    this.registry?.notifyViewActivated(viewType, view)
    // Obsidian refreshes the tab header once the view is open; plugins hook this call.
    try {
      this.updateHeader()
    } catch (err) {
      console.error(`[WorkspaceLeaf] Error in updateHeader for view "${viewType}":`, err)
    }
  }

  /**
   * Attach an already-constructed view instance to this leaf (Obsidian API).
   * Unlike `setViewState()`, which looks up a registered factory by view type,
   * `open()` takes a view the plugin built itself (`new MyView(leaf)`) — Mind
   * Map's `initPreview` does exactly this to attach its markmap preview view
   * directly instead of going through `registerView()` + `setViewState()`.
   * Mirrors the close-old/mount-new/load/onOpen sequence `setViewState()` uses.
   */
  async open(view: ItemView): Promise<ItemView> {
    if (this.view) {
      const oldView = this.view
      this.view = null
      try {
        await oldView.onClose()
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error closing view "${oldView.getViewType()}":`, err)
      }
      this.runViewUnload(oldView, oldView.getViewType())
      oldView.containerEl.remove()
    }

    this.view = view
    const viewType = view.getViewType()
    const pluginId = this.registry?.getPluginIdForView(viewType)
    if (pluginId) {
      view.containerEl.dataset.pluginId = pluginId
    }
    // See the same assignment in setViewState() above for why.
    view.containerEl.dataset.type = viewType
    this.containerEl.appendChild(view.containerEl)

    this.runViewLoad(view, viewType)
    try {
      await view.onOpen()
    } catch (err) {
      console.error(`[WorkspaceLeaf] Error in onOpen for view "${viewType}":`, err)
    }

    this.registry?.notifyViewActivated(viewType, view)
    // Obsidian refreshes the tab header once the view is open; plugins hook this call.
    try {
      this.updateHeader()
    } catch (err) {
      console.error(`[WorkspaceLeaf] Error in updateHeader for view "${viewType}":`, err)
    }
    return view
  }

  /**
   * State a deferred leaf waits with: `setViewState()` asked for a type nobody has registered yet.
   * `ViewRegistry.registerView()` replays it, as Obsidian loads a deferred leaf once its type exists.
   */
  pendingViewState: { type: string; active?: boolean; state?: Record<string, unknown>; popstate?: boolean } | null = null

  /** Get the current view type */
  getViewState(): { type: string; state: Record<string, unknown> } {
    if (!this.view && this.pendingViewState) return { type: this.pendingViewState.type, state: this.pendingViewState.state ?? {} }
    const type = this.view?.getViewType() ?? ''
    // Obsidian's shape `{ type, state: view.getState() }` for every leaf (an empty leaf has `{}`);
    // plugins read `getViewState().state.mode` unguarded (Banners) and reopen a note from it.
    const state = (this.view as unknown as { getState?: () => Record<string, unknown> } | null)?.getState?.() ?? {}
    return { type, state }
  }

  /**
   * Convenience pass-throughs to the leaf's view. Real Obsidian's `WorkspaceLeaf`
   * exposes these directly (delegating to `this.view`) alongside the view-only
   * `getState()`/`setState()` pair — plugins commonly call the leaf-level
   * shorthand instead of going through `.view` explicitly (Mind Map's
   * `activeLeafName` calls `leaf.getDisplayText()`, not `leaf.view.getDisplayText()`).
   */
  getDisplayText(): string {
    return this.view?.getDisplayText() ?? ''
  }

  getIcon(): string {
    return this.view?.getIcon() ?? 'file'
  }

  getEphemeralState(): Record<string, unknown> {
    return (this.view as unknown as { getEphemeralState?: () => Record<string, unknown> })?.getEphemeralState?.() ?? {}
  }

  setEphemeralState(state: Record<string, unknown>): void {
    (this.view as unknown as { setEphemeralState?: (state: Record<string, unknown>) => void })?.setEphemeralState?.(state)
  }

  /**
   * Returns the root split container this leaf lives in. Real Obsidian plugins
   * (day-planner's `isLeafInSidebar`, etc.) call this and compare the result
   * against `workspace.leftSplit`/`rightSplit`/`rootSplit` to tell sidebar
   * leaves from main-area ones and which sidebar they're in.
   */
  override getRoot(): WorkspaceItem {
    const workspace = (this.app as { workspace?: { rootSplit?: WorkspaceItem; rightSplit?: WorkspaceItem; leftSplit?: WorkspaceItem } })?.workspace
    if (this.location === 'right-sidebar') {
      return workspace?.rightSplit ?? this
    }
    if (this.location === 'left-sidebar') {
      return workspace?.leftSplit ?? this
    }
    // A leaf in a plugin's own split belongs to whatever that split reports as its root
    // (Hover Editor makes its popover split answer `workspace.rootSplit`).
    if (this.location === 'plugin-split') return super.getRoot()
    return workspace?.rootSplit ?? this
  }

  /**
   * Whether this leaf's view is still deferred — created but not yet loaded
   * (Obsidian API since 1.7.2, which defers tab initialization until the tab
   * is actually shown). `setViewState()` above always eagerly creates and
   * opens the view synchronously, so a Slatebase leaf is never in a deferred
   * state; plugins written against the deferred-views guide that check this
   * before doing real work see `false` and proceed normally.
   */
  get isDeferred(): boolean {
    return false
  }

  /**
   * Load a deferred view immediately. Since `isDeferred` is always `false`
   * here, there is never anything to load — this resolves right away.
   */
  async loadIfDeferred(): Promise<void> {}

  /** Detach the leaf (close view) */
  async detach(): Promise<void> {
    this.releaseNoteEditor()
    if (this.view) {
      const view = this.view
      this.view = null
      try {
        await view.onClose()
      } catch (err) {
        // Req 13.4: Log error but proceed with leaf removal
        console.error(`[WorkspaceLeaf] Error closing view "${view.getViewType()}":`, err)
      }
      this.runViewUnload(view, view.getViewType())
      // Remove containerEl from DOM
      view.containerEl.remove()
    }
    // A detached leaf (`new WorkspaceLeaf(app)`) was never registered.
    this.registry?.removeLeaf(this)
    if (this.location === 'plugin-split') {
      // Leave the plugin's split (Obsidian does the same), so the plugin sees the leaf gone.
      const siblings = this.parent?.children
      const i = siblings ? siblings.findIndex((child) => child === this || (child instanceof WorkspaceLeaf && child.id === this.id)) : -1
      if (siblings && i >= 0) siblings.splice(i, 1)
      this.parent = null
      this.containerEl.remove()
      this.workspaceEvents()?.trigger?.('layout-change')
    }
  }

  private workspaceEvents(): { trigger?: (name: string, ...args: unknown[]) => void } | null {
    return (this.app as { workspace?: { trigger?: (name: string, ...args: unknown[]) => void } } | null)?.workspace ?? null
  }

  /** The vault's `TFile` for `filePath`; a file object built from the path while the vault has none yet. */
  private resolveNoteFile(filePath: string): unknown {
    const vault = (this.app as { vault?: { getAbstractFileByPath?: (path: string) => unknown } } | null)?.vault
    return vault?.getAbstractFileByPath?.(filePath) ?? buildTFileFromPath(filePath)
  }

  /** Editor view of the note open in this leaf (plugin split only). */
  private noteEditorView: import('@codemirror/view').EditorView | null = null

  /** Stops drawing the note editor into this leaf. */
  private releaseNoteEditor(): void {
    if (this.location !== 'plugin-split') return
    unmountLeafEditor(this.id)
    this.noteEditorView = null
  }

  /**
   * Opens a note in this leaf itself (a leaf in a plugin's own split): a `MarkdownView` whose
   * `contentEl` gets Slatebase's editor (`leaf-editor-bridge.ts`), whose `editor` is that editor,
   * and whose `file` is the note. Links clicked in it open in the same leaf.
   */
  private async openNoteHere(filePath: string): Promise<void> {
    const MarkdownViewClass = (window as unknown as { obsidian?: { MarkdownView?: new (leaf: unknown) => ItemView } }).obsidian?.MarkdownView
    if (!MarkdownViewClass) {
      console.warn(`[WorkspaceLeaf] Cannot open "${filePath}" in a plugin split: the plugin API is not installed.`)
      return
    }
    this.releaseNoteEditor()
    if (this.view) {
      const oldView = this.view
      this.view = null
      try {
        await oldView.onClose()
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error closing view "${oldView.getViewType()}":`, err)
      }
      this.runViewUnload(oldView, oldView.getViewType())
      oldView.containerEl.remove()
    }
    const view = new MarkdownViewClass(this)
    const viewAny = view as unknown as Record<string, unknown>
    viewAny.file = this.resolveNoteFile(filePath)
    const editor = EditorShim.create(null, () => this.noteEditorView)
    Object.defineProperty(view, 'editor', { get: () => editor, configurable: true })
    view.containerEl.dataset.type = 'markdown'
    this.containerEl.appendChild(view.containerEl)
    this.view = view
    this.runViewLoad(view, 'markdown')
    try {
      await view.onOpen()
    } catch (err) {
      console.error('[WorkspaceLeaf] Error in onOpen for a note in a plugin split:', err)
    }
    mountLeafEditor({
      leafId: this.id,
      el: view.contentEl,
      filePath,
      onViewChange: (editorView) => { this.noteEditorView = editorView },
      onOpenLink: (target) => { void this.openNoteHere(target) },
    })
    this.workspaceEvents()?.trigger?.('file-open', viewAny.file)
    this.workspaceEvents()?.trigger?.('layout-change')
  }

  /**
   * Opens Obsidian's search view in this leaf itself (a leaf in a plugin's own split, such as the
   * modal of Floating Search). A leaf in the main area or a sidebar opens Slatebase's search panel
   * instead (`native-views.ts`). The results come from the server search the registry was given.
   */
  private async openSearchHere(state: Record<string, unknown> | undefined): Promise<void> {
    const provider = this.registry?.getSearchProvider()
    if (!provider) {
      console.warn('[WorkspaceLeaf] Cannot open a search view in a plugin split: no vault search is connected yet.')
      return
    }
    this.releaseNoteEditor()
    if (this.view) {
      const oldView = this.view
      this.view = null
      try {
        await oldView.onClose()
      } catch (err) {
        console.error(`[WorkspaceLeaf] Error closing view "${oldView.getViewType()}":`, err)
      }
      this.runViewUnload(oldView, oldView.getViewType())
      oldView.containerEl.remove()
    }
    const view = createSearchView(this, { search: provider, resolveFile: (path) => this.resolveNoteFile(path) })
    if (!view) {
      console.warn('[WorkspaceLeaf] Cannot open a search view in a plugin split: the plugin API is not installed.')
      return
    }
    const itemView = view as unknown as ItemView
    view.containerEl.dataset['type'] = 'search'
    this.containerEl.appendChild(view.containerEl)
    this.view = itemView
    this.runViewLoad(itemView, 'search')
    try {
      await itemView.onOpen()
      await (view as unknown as { setState(state: Record<string, unknown>, result: { history?: boolean }): Promise<void> }).setState(state ?? {}, { history: false })
    } catch (err) {
      console.error('[WorkspaceLeaf] Error in onOpen for the search view in a plugin split:', err)
    }
    this.workspaceEvents()?.trigger?.('layout-change')
  }

  /**
   * Open a file in this leaf (Obsidian API).
   * Plugins (e.g. Calendar) call this to open a newly created file.
   * Delegates to the workspace shim's onOpenFile callback via the app reference.
   */
  async openFile(file: { path: string }, _openState?: unknown): Promise<void> {
    if (!file?.path) return
    if (this.location === 'plugin-split') {
      if (file.path.toLowerCase().endsWith('.md')) {
        await this.openNoteHere(file.path)
        return
      }
      warnOnce(`workspace-leaf::plugin-split::non-note::${file.path.split('.').pop() ?? ''}`, `[WorkspaceLeaf] "${file.path}" is not a note; a plugin split can only edit notes, so it opens as a tab instead.`)
    }
    try {
      const workspace = (this.app as { workspace?: { openFileDirectly?: (filePath: string) => void; trigger?: (event: string, ...args: unknown[]) => void } })?.workspace
      // Use the direct file-open method if available (bypasses wikilink resolution)
      if (workspace && 'openFileDirectly' in workspace) {
        (workspace as { openFileDirectly: (filePath: string) => void }).openFileDirectly(file.path)
      }
    } catch (err) {
      console.error(`[WorkspaceLeaf] Error opening file "${file.path}":`, err)
    }
  }

  /**
   * Wraps a WorkspaceLeaf instance with a Proxy for non-emulated API
   * interception. Mirrors AppShim/WorkspaceShim/VaultShim's pattern.
   *
   * Bound methods run with `this` set to the raw instance (not the proxy) so
   * they can still reach private fields like `registry` — which is why
   * `detach()`'s `this.registry.removeLeaf(this)` passes the raw leaf, and
   * `ViewRegistry` keys its `leaves` map by the raw instance too (see
   * `createLeaf()`/`toExternalLeaf()`), translating to the proxy only at the
   * methods that hand leaves back to plugins.
   */
  static wrapWithProxy(instance: WorkspaceLeaf): WorkspaceLeaf & Record<string, unknown> {
    const emulatedProperties = new Set<string | symbol>([
      'view',
      'app',
      'location',
      'containerEl',
      'tabHeaderEl',
      'resizeHandleEl',
      'tabHeaderInnerTitleEl',
      'tabHeaderInnerIconEl',
      'hoverPopover',
      'parent',
      'group',
      'getContainer',
      'parentSplit',
      'component',
      'dimension',
      'setParent',
      'setDimension',
      'on',
      'off',
      'offref',
      'trigger',
      'togglePinned',
      'setPinned',
      'setGroupMember',
      'setGroup',
      'onResize',
      'setViewState',
      'open',
      'getViewState',
      'getDisplayText',
      'getIcon',
      'getEphemeralState',
      'setEphemeralState',
      'getRoot',
      'isDeferred',
      'loadIfDeferred',
      'detach',
      'openFile',
      'width',
      'height',
      'id',
      'activeTime',
      'pinned',
      'isVisible',
      ...PLUGIN_OWNED_LEAF_FIELDS,
    ]);

    return new Proxy(instance, {
      get(target: WorkspaceLeaf, prop: string | symbol): unknown {
        // `target` (not the Proxy) is passed as the receiver so getters run
        // with `this` bound to the real instance — see WorkspaceShim.wrapWithProxy
        // for why a proxy receiver here silently breaks getters that read
        // un-allowlisted private fields.
        if (emulatedProperties.has(prop)) {
          const value = Reflect.get(target, prop, target);
          if (typeof value === 'function') {
            return value.bind(target);
          }
          return value;
        }

        if (typeof prop === 'symbol') {
          return Reflect.get(target, prop, target);
        }

        // A callable `then` makes this object "thenable" — leaves are routinely
        // returned from async functions (setViewState/ensureSideLeaf/etc.), and
        // the native Promise resolution algorithm would call it as
        // `then(resolve, reject)` instead of just settling with the leaf. Since
        // the no-op below never calls resolve/reject, that await hangs forever.
        // Must stay a plain `undefined`, not fall into the generic
        // callable-no-op path — this is exactly what broke `ensureSideLeaf()`.
        if (prop === 'then') {
          return undefined;
        }

        if (isObjectPrototypeMember(prop)) {
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value;
        }

        // Properties a plugin attached to the leaf itself (make-md's `isFlowBlock`) are real
        // values, not gaps: an unset one reads as `undefined`, a set one as what was assigned.
        // Only a name nothing ever stored is a missing Obsidian API.
        if (prop in target) {
          return Reflect.get(target, prop, target);
        }

        if (recordGapRead('WorkspaceLeaf', prop)) {
          console.warn(
            `[WorkspaceLeaf] Access to non-emulated leaf method/property "${prop}". ` +
            `Slatebase returns a no-op function here, which is truthy — feature ` +
            `detection like \`if (leaf.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`
          );
        }

        return (...args: unknown[]) => {
          recordGapCall('WorkspaceLeaf', prop);
          void args;
          return undefined;
        };
      },
    }) as WorkspaceLeaf & Record<string, unknown>;
  }
}

/**
 * WorkspaceRibbon — real Obsidian's vertical icon bar. Slatebase has no ribbon
 * UI; this class exists purely so `WorkspaceShim.leftRibbon`/`rightRibbon` have
 * a correct `instanceof` identity instead of being anonymous object literals.
 */
export class WorkspaceRibbon {
  /**
   * Obsidian's ribbon item list (`{ id, hidden, ... }`). Plugins iterate it to
   * hide their own icons (TaskNotes: `for (const r of ribbon.items)`). Slatebase
   * keeps plugin icons in the toolbar store, so the list is empty here — but it
   * must exist, or `items is not iterable` aborts the plugin's onLayoutReady.
   */
  items: Array<{ id: string; hidden: boolean }> = [];

  /** Which side's toolbar this handle stands for; set where the handle is created. */
  side: string = '';

  /**
   * Obsidian's `ribbonItemsEl`: the element that holds the ribbon buttons. Iconic listens on it and
   * observes it for new buttons. It resolves to the mounted toolbar of this side. When no toolbar
   * is docked there (or not mounted yet) it is a detached element and a warning says so.
   */
  get ribbonItemsEl(): HTMLElement {
    const mounted = document.querySelector<HTMLElement>(`.app-toolbar--${this.side}`);
    if (mounted) return mounted;
    warnOnce(
      `ribbon-items-el:${this.side}`,
      `workspace.${this.side}Ribbon.ribbonItemsEl: no toolbar is mounted on this side, so the plugin gets an empty detached element and sees no ribbon buttons.`,
    );
    return document.createElement('div');
  }

  /** Re-render hook plugins call after mutating `items`; the toolbar needs no refresh. */
  onChange(_changed?: boolean): void {}

  /**
   * Obsidian's internal ribbon API (`workspace.leftRibbon.addRibbonItemButton`),
   * used by plugins that bypass `Plugin.addRibbonIcon`. Routed to the same
   * toolbar registry, so the icon appears like any other plugin ribbon icon.
   * The `id` is ignored: Slatebase keeps no per-item ids.
   */
  addRibbonItemButton(id: string, icon: string, title: string, callback: (evt: MouseEvent) => unknown): HTMLElement {
    const pluginId = getCurrentPluginId();
    if (!pluginId) {
      warnOnce(
        `ribbon-item-no-plugin:${id}`,
        `WorkspaceRibbon.addRibbonItemButton("${id}") called outside a plugin context; the icon is not shown.`,
      );
      return document.createElement('div');
    }
    return addRibbonIcon(pluginId, icon, title, (evt) => { callback(evt); });
  }
}

// ─── View Registry ─────────────────────────────────────────────────────────────

/**
 * A view registration entry storing the view type, creator factory, and owning plugin ID.
 */
export interface ViewRegistration {
  viewType: string
  creator: (leaf: WorkspaceLeaf) => unknown
  pluginId: string
}

/** Callback when a view is activated (for React state updates) */
export type ViewActivatedCallback = (viewType: string, view: ItemView) => void

/**
 * Callback when a view is deactivated. Carries the specific `view` instance
 * being torn down (not just its `viewType`) so React state updaters can
 * ignore a stale deactivation that resolves after a newer activation of the
 * same view type already replaced it — see `detachLeavesOfType()`'s doc
 * comment for why that race is real.
 */
export type ViewDeactivatedCallback = (viewType: string, view: ItemView) => void

/** Callback when a sidebar view is activated */
export type SidebarViewActivatedCallback = (
  viewType: string,
  view: ItemView,
  leaf: WorkspaceLeaf
) => void

/** Callback when a sidebar view is deactivated. See `ViewDeactivatedCallback` for why `view` is carried along. */
export type SidebarViewDeactivatedCallback = (viewType: string, view: ItemView) => void

/** Callback when a left-sidebar view is activated */
export type LeftSidebarViewActivatedCallback = (
  viewType: string,
  view: ItemView,
  leaf: WorkspaceLeaf
) => void

/** Callback when a left-sidebar view is deactivated. See `ViewDeactivatedCallback` for why `view` is carried along. */
export type LeftSidebarViewDeactivatedCallback = (viewType: string, view: ItemView) => void

/**
 * Internal tracking entry for each leaf in the registry.
 */
export interface LeafEntry {
  location: LeafLocation
  pluginId: string | null
  viewType: string | null
}

/**
 * ViewRegistry — Stores view type factories and manages active view instances.
 *
 * Each registration is associated with a pluginId for ownership tracking,
 * enabling cleanup when a plugin is deactivated.
 */
export class ViewRegistry {
  /** Map of view type → view registration (includes creator + pluginId) */
  private readonly registrations: Map<string, ViewRegistration> = new Map()
  /**
   * Obsidian's `ViewRegistry` is an `Events` object: `view-registered` / `view-unregistered` carry the
   * view type, `extensions-updated` fires when file extensions are (un)registered. Shared by every
   * plugin's `app.viewRegistry`.
   */
  readonly events: EventSurface = createEventSurface()
  /**
   * All active leaves with their metadata. Keyed by the raw (unwrapped)
   * WorkspaceLeaf instance — internal methods (`notifyViewActivated()`, the
   * `this.leaves.get(leaf)` lookup in `detachLeavesOfType()`, `WorkspaceLeaf`'s
   * own `detach()` calling `removeLeaf(this)`) all operate on raw identity, so
   * the map has to be too. Methods that hand leaves back to plugins translate
   * to the proxy via `toExternalLeaf()`/`rawToProxy` before returning.
   */
  private readonly leaves: Map<WorkspaceLeaf, LeafEntry> = new Map()
  /** Raw leaf → its Proxy-wrapped external identity (see `leaves` above). */
  private readonly rawToProxy = new WeakMap<WorkspaceLeaf, WorkspaceLeaf>()
  /** Reverse of `rawToProxy` — needed by `moveLeafToSide()`, which only ever receives the external (Proxy) identity plugin-context hands out via `SidebarViewInfo.leaf`. */
  private readonly proxyToRaw = new WeakMap<WorkspaceLeaf, WorkspaceLeaf>()
  /** Callback for UI updates when a main view is activated */
  private onViewActivated: ViewActivatedCallback | null = null
  /** Callback for UI updates when a view is deactivated */
  private onViewDeactivated: ViewDeactivatedCallback | null = null
  /** Callback for UI updates when a sidebar view is activated */
  private onSidebarViewActivated: SidebarViewActivatedCallback | null = null
  /** Callback for UI updates when a sidebar view is deactivated */
  private onSidebarViewDeactivated: SidebarViewDeactivatedCallback | null = null
  /** Callback for UI updates when a left-sidebar view is activated */
  private onLeftSidebarViewActivated: LeftSidebarViewActivatedCallback | null = null
  /** Callback for UI updates when a left-sidebar view is deactivated */
  private onLeftSidebarViewDeactivated: LeftSidebarViewDeactivatedCallback | null = null

  /** Search of the vault the plugins run in; backs the `search` view of a plugin-owned split. */
  private searchProvider: SearchProvider | null = null

  /** Connects the vault search that the `search` view of a plugin-owned split reads its results from. */
  setSearchProvider(provider: SearchProvider | null): void {
    this.searchProvider = provider
  }

  /** The vault search connected with `setSearchProvider()`, or `null` before the plugin system has one. */
  getSearchProvider(): SearchProvider | null {
    return this.searchProvider
  }

  /**
   * Register a view type with its factory function.
   * Called by plugins via `workspace.registerView(type, creator)`.
   *
   * Input validation rules:
   * - viewType must be a non-empty, non-whitespace-only string (max 128 chars)
   * - creator must be a callable function
   * Invalid inputs are ignored with a `console.warn`.
   *
   * @param viewType - Unique view type identifier (1–128 chars)
   * @param creator - Factory function that creates a view instance given a leaf
   * @param pluginId - ID of the plugin that owns this registration (defaults to 'unknown')
   */
  registerView(viewType: string, creator: (leaf: WorkspaceLeaf) => unknown, pluginId: string = 'unknown'): void {
    // Validate viewType: must be non-empty string after trimming
    if (typeof viewType !== 'string' || viewType.trim().length === 0) {
      console.warn('[ViewRegistry] registerView ignored: viewType must be a non-empty string')
      return
    }

    // Validate viewType: max 128 characters
    if (viewType.length > 128) {
      console.warn(`[ViewRegistry] registerView ignored: viewType exceeds 128 characters (got ${viewType.length})`)
      return
    }

    // Validate creator: must be callable
    if (typeof creator !== 'function') {
      console.warn('[ViewRegistry] registerView ignored: creator must be a callable function')
      return
    }

    this.registrations.set(viewType, { viewType, creator, pluginId })
    this.events.trigger('view-registered', viewType)
    this.openDeferredLeaves(viewType)
  }

  /** Opens the leaves that asked for `viewType` before it was registered (Obsidian's deferred leaves). */
  private openDeferredLeaves(viewType: string): void {
    for (const leaf of [...this.leaves.keys()]) {
      const pending = leaf.pendingViewState
      if (leaf.view || pending?.type !== viewType) continue
      leaf.setViewState(pending).catch((err: unknown) => {
        console.error(`[ViewRegistry] Opening the deferred leaf of type "${viewType}" failed:`, err)
      })
    }
  }

  /**
   * Unregister a view type, removing its registration from the registry.
   *
   * @param viewType - The view type to unregister
   */
  unregisterView(viewType: string): void {
    // As in Obsidian, a type that was never registered changes nothing and triggers nothing.
    if (this.registrations.delete(viewType)) this.events.trigger('view-unregistered', viewType)
  }

  /**
   * Remove all view registrations belonging to the given plugin.
   * Used during plugin deactivation to clean up all registered view types.
   *
   * @param pluginId - The plugin ID whose registrations should be removed
   */
  unregisterAllForPlugin(pluginId: string): void {
    for (const [viewType, registration] of this.registrations) {
      if (registration.pluginId === pluginId) {
        this.registrations.delete(viewType)
        this.events.trigger('view-unregistered', viewType)
      }
    }
  }

  /**
   * Get the creator function for a view type.
   */
  getViewCreator(viewType: string): ((leaf: WorkspaceLeaf) => unknown) | undefined {
    return this.registrations.get(viewType)?.creator
  }

  /**
   * Get the ID of the plugin that registered a view type.
   *
   * This is used to attach the CSS-isolation attribute to a view's DOM root.
   */
  getPluginIdForView(viewType: string): string | undefined {
    return this.registrations.get(viewType)?.pluginId
  }

  /**
   * Check if a view type is registered.
   */
  hasViewType(viewType: string): boolean {
    return this.registrations.has(viewType)
  }

  /**
   * Get all registered view types.
   */
  getRegisteredViewTypes(): string[] {
    return [...this.registrations.keys()]
  }

  /**
   * Create a new leaf attached to this registry.
   *
   * @param app - The app instance
   * @param location - Where the leaf should be placed ('main' or 'right-sidebar')
   * @param pluginId - Optional ID of the plugin that owns this leaf
   */
  createLeaf(app: unknown, location: LeafLocation = 'main', pluginId?: string): WorkspaceLeaf {
    const leaf = new WorkspaceLeaf(app, this, location)
    this.leaves.set(leaf, {
      location,
      pluginId: pluginId ?? null,
      viewType: null
    })
    const proxy = WorkspaceLeaf.wrapWithProxy(leaf)
    this.rawToProxy.set(leaf, proxy)
    this.proxyToRaw.set(proxy, leaf)
    return proxy
  }

  /**
   * Translate a raw leaf to the Proxy-wrapped identity plugins hold (falls
   * back to the raw leaf itself if it was never registered through
   * `createLeaf()`, which shouldn't happen outside tests constructing a
   * `WorkspaceLeaf` directly).
   */
  private toExternalLeaf(leaf: WorkspaceLeaf): WorkspaceLeaf {
    return this.rawToProxy.get(leaf) ?? leaf
  }

  /**
   * Remove a leaf from tracking. Takes the raw leaf — always called from
   * `WorkspaceLeaf.detach()` as `this.registry.removeLeaf(this)`, where `this`
   * is raw (see `WorkspaceLeaf.wrapWithProxy()`'s doc comment).
   */
  removeLeaf(leaf: WorkspaceLeaf): void {
    this.leaves.delete(leaf)
  }

  /** Raw-identity leaves matching a view type — for internal use only (see `getLeavesOfType()`). */
  private getRawLeavesOfType(viewType: string): WorkspaceLeaf[] {
    return [...this.leaves.keys()].filter(l => l.view?.getViewType() === viewType)
  }

  /**
   * Get all leaves that have a view of the given type. This is `workspace.
   * getLeavesOfType()` itself (WorkspaceShim delegates straight through), so
   * it returns the plugin-facing Proxy identity — internal callers that need
   * to key back into `this.leaves` (`detachLeavesOfType()`) use
   * `getRawLeavesOfType()` instead.
   */
  getLeavesOfType(viewType: string): WorkspaceLeaf[] {
    return this.getRawLeavesOfType(viewType).map(l => this.toExternalLeaf(l))
  }

  /**
   * Get all tracked leaves.
   */
  getAllLeaves(): WorkspaceLeaf[] {
    return [...this.leaves.keys()].map(l => this.toExternalLeaf(l))
  }

  /**
   * Get all leaves located in the main area.
   */
  getMainLeaves(): WorkspaceLeaf[] {
    return [...this.leaves.entries()]
      .filter(([, entry]) => entry.location === 'main')
      .map(([leaf]) => this.toExternalLeaf(leaf))
  }

  /**
   * Get all leaves located in the right sidebar.
   */
  getSidebarLeaves(): WorkspaceLeaf[] {
    return [...this.leaves.entries()]
      .filter(([, entry]) => entry.location === 'right-sidebar')
      .map(([leaf]) => this.toExternalLeaf(leaf))
  }

  /**
   * Get all leaves located in the left sidebar.
   */
  getLeftSidebarLeaves(): WorkspaceLeaf[] {
    return [...this.leaves.entries()]
      .filter(([, entry]) => entry.location === 'left-sidebar')
      .map(([leaf]) => this.toExternalLeaf(leaf))
  }

  /**
   * Moves an active sidebar leaf to the other side (left ⇄ right) in place —
   * used by cross-panel drag-and-drop (dragging a plugin's Context Panel tab
   * into the left Sidebar Panel, or vice versa). Unlike detach+recreate, this
   * keeps the same View instance and containerEl alive (no onClose/onOpen,
   * no lost view-internal state) — only the tracked location changes, plus a
   * deactivate/activate callback pair so plugin-context's two view maps (and,
   * through their existing sync effects, each panel's reducer state) follow.
   *
   * No-op if `externalLeaf` isn't a currently tracked, active sidebar leaf,
   * or is already on `targetSide`.
   */
  moveLeafToSide(externalLeaf: WorkspaceLeaf, targetSide: 'left' | 'right'): void {
    const rawLeaf = this.proxyToRaw.get(externalLeaf)
    if (!rawLeaf) return
    const entry = this.leaves.get(rawLeaf)
    if (!entry || !entry.viewType || !rawLeaf.view) return
    if (entry.location !== 'left-sidebar' && entry.location !== 'right-sidebar') return

    const targetLocation: LeafLocation = targetSide === 'left' ? 'left-sidebar' : 'right-sidebar'
    if (entry.location === targetLocation) return

    const sourceLocation = entry.location
    const viewType = entry.viewType
    const view = rawLeaf.view

    entry.location = targetLocation
    rawLeaf.location = targetLocation

    if (sourceLocation === 'right-sidebar') {
      this.onSidebarViewDeactivated?.(viewType, view)
    } else {
      this.onLeftSidebarViewDeactivated?.(viewType, view)
    }

    if (targetLocation === 'right-sidebar') {
      this.onSidebarViewActivated?.(viewType, view, externalLeaf)
    } else {
      this.onLeftSidebarViewActivated?.(viewType, view, externalLeaf)
    }
  }

  /**
   * Get the first leaf with a view of the given type (for deduplication checks).
   */
  getLeafByViewType(viewType: string): WorkspaceLeaf | undefined {
    for (const [leaf, entry] of this.leaves) {
      if (entry.viewType === viewType || leaf.view?.getViewType() === viewType) {
        return this.toExternalLeaf(leaf)
      }
    }
    return undefined
  }

  /**
   * Notify any open view whose file was just renamed — real Obsidian's
   * counterpart to the vault's own 'rename' event (which plugins listening via
   * `vault.on('rename', ...)` already get independently of this).
   *
   * Matched by `oldPath`, not object identity: `vault.getAbstractFileByPath()`
   * builds a fresh TFile on every call (see treeNodeToTFile in vault-shim.ts),
   * so a view's `.file` is essentially never the exact same object `rename()`
   * was called with, even when they describe the same file. `view.file` is
   * updated to the renamed object unconditionally (matching real Obsidian's
   * guarantee that a FileView's `.file` always reflects the file's current
   * path) — `onRename()` is only the optional notification hook on top.
   */
  notifyFileRenamed(file: { path: string }, oldPath: string): void {
    for (const [leaf] of this.leaves) {
      const view = leaf.view as unknown as {
        file?: { path?: string } | null
        onRename?: (f: unknown) => unknown
        getViewType?: () => string
      } | null
      if (!view || view.file == null || view.file.path !== oldPath) continue

      view.file = file

      if (typeof view.onRename !== 'function') continue
      try {
        const result = view.onRename(file)
        if (result && typeof (result as { catch?: unknown }).catch === 'function') {
          (result as Promise<unknown>).catch((err: unknown) => {
            console.error(`[ViewRegistry] onRename rejected for view "${view.getViewType?.() ?? 'unknown'}":`, err)
          })
        }
      } catch (err) {
        console.error(`[ViewRegistry] onRename threw for view "${view.getViewType?.() ?? 'unknown'}":`, err)
      }
    }
  }

  /**
   * Detach all leaves with a given view type.
   * Calls `onSidebarViewDeactivated` for sidebar leaves and `onViewDeactivated` for main leaves.
   *
   * Many Obsidian plugins (Recent Files among them) open their pane via the
   * idiom `detachLeavesOfType(TYPE); await getRightLeaf(false).setViewState({
   * type: TYPE }); revealLeaf(...)` — real Obsidian's `detachLeavesOfType` is
   * synchronous, so plugins call it without awaiting. This method awaits
   * `leaf.detach()` per matching leaf (running the view's own async
   * `onClose()`), so its deactivation notification can resolve *after* the
   * very next line's `setViewState()` has already activated a brand-new leaf
   * of the same view type. The deactivated-callback therefore always carries
   * the specific `view` instance it just tore down, not just the `viewType`
   * string — so plugin-context's React state updater can tell this stale
   * notification apart from the newer view and leave the newer one in place
   * instead of deleting it out from under the just-opened pane.
   */
  async detachLeavesOfType(viewType: string): Promise<void> {
    const matching = this.getRawLeavesOfType(viewType)
    for (const leaf of matching) {
      const entry = this.leaves.get(leaf)
      const location = entry?.location
      const view = leaf.view
      await leaf.detach()
      if (!view) continue
      if (location === 'right-sidebar') {
        this.onSidebarViewDeactivated?.(viewType, view)
      } else if (location === 'left-sidebar') {
        this.onLeftSidebarViewDeactivated?.(viewType, view)
      } else {
        this.onViewDeactivated?.(viewType, view)
      }
    }
  }

  /**
   * Detach all leaves belonging to a given plugin.
   * Calls `onClose()` on each view, continues on error for per-leaf isolation.
   * After all leaves are processed, also unregisters all view types for that plugin.
   *
   * Used during plugin deactivation to clean up both active views AND registrations.
   *
   * @param pluginId - The plugin ID whose leaves and registrations should be removed
   */
  async detachAllForPlugin(pluginId: string): Promise<void> {
    const pluginLeaves: WorkspaceLeaf[] = []
    // Keyed by viewType, valued by the specific view instance being torn
    // down — see `detachLeavesOfType()`'s doc comment for why identity (not
    // just the viewType string) matters for the deactivated callbacks.
    const sidebarViews = new Map<string, ItemView>()
    const leftSidebarViews = new Map<string, ItemView>()
    const mainViews = new Map<string, ItemView>()

    for (const [leaf, entry] of this.leaves) {
      if (entry.pluginId === pluginId) {
        pluginLeaves.push(leaf)
        if (entry.viewType && leaf.view) {
          if (entry.location === 'right-sidebar') {
            sidebarViews.set(entry.viewType, leaf.view)
          } else if (entry.location === 'left-sidebar') {
            leftSidebarViews.set(entry.viewType, leaf.view)
          } else {
            mainViews.set(entry.viewType, leaf.view)
          }
        }
      }
    }

    for (const leaf of pluginLeaves) {
      try {
        await leaf.detach()
      } catch (err) {
        console.error(`[ViewRegistry] Error detaching leaf for plugin "${pluginId}":`, err)
      }
    }

    // Notify React state about deactivated views
    for (const [viewType, view] of sidebarViews) {
      this.onSidebarViewDeactivated?.(viewType, view)
    }
    for (const [viewType, view] of leftSidebarViews) {
      this.onLeftSidebarViewDeactivated?.(viewType, view)
    }
    for (const [viewType, view] of mainViews) {
      this.onViewDeactivated?.(viewType, view)
    }

    // Also remove all view type registrations for this plugin
    this.unregisterAllForPlugin(pluginId)
  }

  /**
   * Notify that a view was activated (called by WorkspaceLeaf).
   * Updates the LeafEntry's viewType and triggers the appropriate callback
   * based on the leaf's location.
   */
  notifyViewActivated(viewType: string, view: ItemView): void {
    // Find the leaf for this view and update its viewType in the entry
    for (const [leaf, entry] of this.leaves) {
      if (leaf.view === view) {
        entry.viewType = viewType
        const registration = this.registrations.get(viewType)
        if (registration) {
          entry.pluginId = registration.pluginId
        }
        if (entry.location === 'right-sidebar') {
          // Proxy identity: this leaf typically ends up in React state and
          // later flows back into workspace.setActiveLeaf()/revealLeaf(),
          // whose `allLeaves.includes(leaf)` check needs the same object
          // reference getAllLeaves() hands out (see toExternalLeaf()).
          this.onSidebarViewActivated?.(viewType, view, this.toExternalLeaf(leaf))
        } else if (entry.location === 'left-sidebar') {
          this.onLeftSidebarViewActivated?.(viewType, view, this.toExternalLeaf(leaf))
        } else {
          this.onViewActivated?.(viewType, view)
        }
        return
      }
    }
    // Fallback: if leaf not found in map (shouldn't happen), still notify main callback
    this.onViewActivated?.(viewType, view)
  }

  /**
   * Set the callback for view activation events (for React integration).
   */
  setOnViewActivated(callback: ViewActivatedCallback | null): void {
    this.onViewActivated = callback
  }

  /**
   * Set the callback for view deactivation events (for React integration).
   */
  setOnViewDeactivated(callback: ViewDeactivatedCallback | null): void {
    this.onViewDeactivated = callback
  }

  /**
   * Set the callback for sidebar view activation events.
   * Called when a view in a right-sidebar leaf is activated.
   */
  setOnSidebarViewActivated(callback: SidebarViewActivatedCallback | null): void {
    this.onSidebarViewActivated = callback
  }

  /**
   * Set the callback for sidebar view deactivation events.
   * Called when a sidebar view is detached.
   */
  setOnSidebarViewDeactivated(callback: SidebarViewDeactivatedCallback | null): void {
    this.onSidebarViewDeactivated = callback
  }

  /**
   * Set the callback for left-sidebar view activation events.
   * Called when a view in a left-sidebar leaf is activated.
   */
  setOnLeftSidebarViewActivated(callback: LeftSidebarViewActivatedCallback | null): void {
    this.onLeftSidebarViewActivated = callback
  }

  /**
   * Set the callback for left-sidebar view deactivation events.
   * Called when a left-sidebar view is detached.
   */
  setOnLeftSidebarViewDeactivated(callback: LeftSidebarViewDeactivatedCallback | null): void {
    this.onLeftSidebarViewDeactivated = callback
  }

  /**
   * Clear all registrations and detach all leaves.
   * Each leaf's `onClose()` is wrapped in a try/catch for per-leaf error isolation.
   * Errors are logged but do not block cleanup of remaining leaves.
   */
  async clear(): Promise<void> {
    for (const [leaf] of this.leaves) {
      if (leaf.view) {
        const view = leaf.view
        leaf.view = null
        try {
          if (typeof view.onClose === 'function') {
            await view.onClose()
          }
        } catch (err) {
          console.error(`[ViewRegistry] Error closing view "${view.getViewType?.() ?? 'unknown'}" during clear:`, err)
        }
        try {
          view.containerEl?.remove()
        } catch {
          // containerEl may already be detached or undefined
        }
      }
    }
    this.leaves.clear()
    this.registrations.clear()
  }
}
