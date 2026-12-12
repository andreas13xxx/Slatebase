/**
 * Tab state management for the tabbed editor/viewer system.
 * Manages open tabs, active tab, mode switching, and edit buffers.
 */

import { getAppConfigFileValue } from './vaultAppConfigStore'

/** Whether a tab shows a Markdown note (not a binary file, a graph or a plugin view). */
function isNoteTab(filePath: string, isBinary: boolean): boolean {
  return !isBinary && !filePath.startsWith('__') && /\.md$/i.test(filePath)
}

/**
 * Display mode for a tab:
 * - `source`       — CM6 editor, raw Markdown source
 * - `live-preview` — CM6 editor, cursor-aware inline rendering
 * - `reading`      — read-only rendered Markdown (ViewMode, the reading view)
 */
export type TabMode = 'source' | 'live-preview' | 'reading'

/** The two editable modes, between which `editor:toggle-source` flips. */
export type EditTabMode = 'source' | 'live-preview'

/**
 * Normalizes a persisted `mode` value (from workspace/pane-tree storage) to a
 * current `TabMode`. Accepts the three current values and migrates the two
 * legacy ones: `'edit'` was the source editor → `source`, `'view'` was Live
 * Preview (not reading) → `live-preview`. Returns null for anything else.
 */
export function migratePersistedMode(value: unknown): TabMode | null {
  switch (value) {
    case 'source':
    case 'live-preview':
    case 'reading':
      return value
    case 'edit':
      return 'source'
    case 'view':
      return 'live-preview'
    default:
      return null
  }
}

/**
 * The vault's default editing mode (`livePreview` in `app.json`): Live Preview unless the file says
 * `false`, which is Obsidian's "Source mode" choice. An absent key means Live Preview, as in Obsidian.
 */
export function defaultEditMode(): EditTabMode {
  return getAppConfigFileValue('livePreview') === false ? 'source' : 'live-preview'
}

/** The editable mode a reading↔edit toggle should return to, derived from a mode. */
export function editModeFor(mode: TabMode): EditTabMode {
  return mode === 'reading' ? defaultEditMode() : mode
}

/** A single open tab entry with its associated state. */
export interface TabEntry {
  /** Unique tab ID derived from vaultId + filePath. */
  id: string
  vaultId: string
  /** Relative path from vault root. */
  filePath: string
  /** Filename portion of the path (last segment). */
  fileName: string
  /** Obsidian icon name, for plugin-view tabs (`filePath` starting with `__view::`). Unset for regular file tabs. */
  icon?: string
  mode: TabMode
  /**
   * The editable mode (`source`/`live-preview`) the tab last showed. Lets
   * `markdown:toggle-preview` and the reading↔edit toggle return to the mode
   * the user was actually editing in, instead of a fixed default. Defaults to
   * `live-preview`.
   */
  lastEditMode: EditTabMode
  isBinary: boolean
  /** Last loaded/saved content (server truth). */
  content: string
  /** Unsaved edits (null = no changes). */
  editBuffer: string | null
  loading: boolean
  error: string | null
  /** Pinned tabs survive `CLOSE_OTHER_TABS`/`workspace:close-others` and are visually marked. */
  pinned: boolean
}

/** Maximum number of recently-closed tabs kept for `workspace:undo-close-pane`. */
export const MAX_CLOSED_TABS_HISTORY = 20

/** Global tab state. */
export interface TabState {
  tabs: TabEntry[]
  activeTabId: string | null
  /** Recently-closed tabs, most-recent last, capped at MAX_CLOSED_TABS_HISTORY. */
  closedTabsHistory: TabEntry[]
}

/** Discriminated union of all tab actions. */
export type TabAction =
  | { type: 'OPEN_TAB'; payload: { vaultId: string; filePath: string; fileName: string; icon?: string } }
  | { type: 'CLOSE_TAB'; payload: { tabId: string } }
  | { type: 'ACTIVATE_TAB'; payload: { tabId: string } }
  | { type: 'TOGGLE_MODE'; payload: { tabId: string } }
  | { type: 'SET_MODE'; payload: { tabId: string; mode: TabMode } }
  | { type: 'TAB_CONTENT_LOADED'; payload: { tabId: string; content: string; isBinary: boolean } }
  | { type: 'TAB_LOADING'; payload: { tabId: string } }
  | { type: 'TAB_ERROR'; payload: { tabId: string; error: string } }
  | { type: 'UPDATE_EDIT_BUFFER'; payload: { tabId: string; content: string } }
  | { type: 'SAVE_SUCCESS'; payload: { tabId: string; content: string } }
  | { type: 'SAVE_ERROR'; payload: { tabId: string; error: string } }
  | { type: 'CLEAR_ALL_TABS' }
  | { type: 'UPDATE_TAB_PATHS'; payload: { oldPathPrefix: string; newPathPrefix: string } }
  | { type: 'CLOSE_TABS_BY_PATH'; payload: { pathPrefix: string } }
  | { type: 'REORDER_TABS'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'CLOSE_OTHER_TABS'; payload: { tabId: string } }
  | { type: 'CLOSE_TABS_TO_RIGHT'; payload: { tabId: string } }
  | { type: 'TOGGLE_PIN'; payload: { tabId: string } }
  | { type: 'POP_CLOSED_TAB' }

/** Initial tab state with no open tabs. */
export const initialTabState: TabState = {
  tabs: [],
  activeTabId: null,
  closedTabsHistory: [],
}

/**
 * Generates a deterministic tab ID from vault ID and file path.
 * Ensures the same file always maps to the same tab ID for duplicate detection.
 */
export function generateTabId(vaultId: string, filePath: string): string {
  return `${vaultId}::${filePath}`
}

/**
 * Pure reducer handling all tab state transitions.
 */
export function tabReducer(state: TabState, action: TabAction): TabState {
  switch (action.type) {
    case 'OPEN_TAB': {
      const { vaultId, filePath, fileName, icon } = action.payload
      const tabId = generateTabId(vaultId, filePath)

      // If tab already exists, activate it and update fileName/icon
      const existingTab = state.tabs.find((t) => t.id === tabId)
      if (existingTab) {
        const needsUpdate = existingTab.fileName !== fileName || existingTab.icon !== icon
        return {
          ...state,
          tabs: needsUpdate
            ? state.tabs.map((t) => t.id === tabId ? { ...t, fileName, icon } : t)
            : state.tabs,
          activeTabId: tabId,
        }
      }

      // Create new tab entry
      const newTab: TabEntry = {
        id: tabId,
        vaultId,
        filePath,
        fileName,
        icon,
        mode: 'reading', // default, will be confirmed on TAB_CONTENT_LOADED
        lastEditMode: defaultEditMode(),
        isBinary: false,
        content: '',
        editBuffer: null,
        loading: true,
        error: null,
        pinned: false,
      }

      return {
        ...state,
        tabs: [...state.tabs, newTab],
        activeTabId: tabId,
      }
    }

    case 'CLOSE_TAB': {
      const { tabId } = action.payload
      const closedIndex = state.tabs.findIndex((t) => t.id === tabId)
      if (closedIndex === -1) return state

      const closedTab = state.tabs[closedIndex]!
      const newTabs = state.tabs.filter((t) => t.id !== tabId)
      // Bounded stack for workspace:undo-close-pane — oldest entry dropped once
      // the cap is exceeded, newest always last (drop-in / pop-from-end).
      // Falls back to [] for TabState fixtures/legacy state predating this field.
      const closedTabsHistory = [...(state.closedTabsHistory ?? []), closedTab].slice(-MAX_CLOSED_TABS_HISTORY)

      // Determine new active tab
      let newActiveTabId: string | null = state.activeTabId

      if (state.activeTabId === tabId) {
        if (newTabs.length === 0) {
          newActiveTabId = null
        } else if (closedIndex < newTabs.length) {
          // Right neighbor (same index in the filtered array)
          newActiveTabId = newTabs[closedIndex].id
        } else {
          // Left neighbor (last item in filtered array)
          newActiveTabId = newTabs[closedIndex - 1].id
        }
      }

      return {
        ...state,
        tabs: newTabs,
        activeTabId: newActiveTabId,
        closedTabsHistory,
      }
    }

    case 'ACTIVATE_TAB': {
      const { tabId } = action.payload
      const exists = state.tabs.some((t) => t.id === tabId)
      if (!exists) return state

      return {
        ...state,
        activeTabId: tabId,
      }
    }

    case 'TOGGLE_MODE': {
      // "Toggle reading view" (markdown:toggle-preview): reading ⇄ the editable
      // mode the user last had open.
      const { tabId } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          // Binary files cannot toggle mode
          if (tab.isBinary) return tab
          return {
            ...tab,
            mode: tab.mode === 'reading' ? tab.lastEditMode : 'reading',
          }
        }),
      }
    }

    case 'SET_MODE': {
      const { tabId, mode } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          if (tab.isBinary) return tab
          return {
            ...tab,
            mode,
            // Remember the editable mode so a later reading⇄edit toggle returns here.
            lastEditMode: mode === 'reading' ? tab.lastEditMode : mode,
          }
        }),
      }
    }

    case 'TAB_CONTENT_LOADED': {
      const { tabId, content, isBinary } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          const firstLoad = tab.loading && tab.content === ''
          // Initial mode: a note opened for the first time follows the vault's `defaultViewMode`
          // (`preview` → reading view; anything else, an absent key included, → the editor in the
          // vault's default editing mode, `livePreview`). Every other kind of tab (graph, plugin
          // views, non-Markdown files) opens in the reading view. A reload of an already open tab
          // (e.g. after an external change via MCP) keeps the mode the user chose; only a file
          // that turned binary is forced to the reading view.
          const initialMode = isNoteTab(tab.filePath, isBinary) && getAppConfigFileValue('defaultViewMode') !== 'preview' ? defaultEditMode() : 'reading'
          const mode = firstLoad ? initialMode : isBinary ? 'reading' : tab.mode
          return {
            ...tab,
            content,
            isBinary,
            mode,
            lastEditMode: firstLoad ? defaultEditMode() : tab.lastEditMode,
            loading: false,
            error: null,
          }
        }),
      }
    }

    case 'TAB_LOADING': {
      const { tabId } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          return {
            ...tab,
            loading: true,
            error: null,
          }
        }),
      }
    }

    case 'TAB_ERROR': {
      const { tabId, error } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          return {
            ...tab,
            loading: false,
            error,
          }
        }),
      }
    }

    case 'UPDATE_EDIT_BUFFER': {
      const { tabId, content } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          return {
            ...tab,
            editBuffer: content,
          }
        }),
      }
    }

    case 'SAVE_SUCCESS': {
      const { tabId, content } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          return {
            ...tab,
            content,
            editBuffer: null,
            error: null,
          }
        }),
      }
    }

    case 'SAVE_ERROR': {
      const { tabId, error } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((tab) => {
          if (tab.id !== tabId) return tab
          return {
            ...tab,
            error,
          }
        }),
      }
    }

    case 'CLEAR_ALL_TABS': {
      return initialTabState
    }

    case 'UPDATE_TAB_PATHS': {
      const { oldPathPrefix, newPathPrefix } = action.payload

      const updatedTabs = state.tabs.map((tab) => {
        if (tab.filePath === oldPathPrefix) {
          // Exact match: replace entire path
          const newFilePath = newPathPrefix
          const newFileName = newFilePath.split('/').pop() ?? newFilePath
          return {
            ...tab,
            filePath: newFilePath,
            fileName: newFileName,
            id: generateTabId(tab.vaultId, newFilePath),
          }
        }
        if (tab.filePath.startsWith(oldPathPrefix + '/')) {
          // Prefix match: replace prefix portion
          const newFilePath = newPathPrefix + tab.filePath.slice(oldPathPrefix.length)
          const newFileName = newFilePath.split('/').pop() ?? newFilePath
          return {
            ...tab,
            filePath: newFilePath,
            fileName: newFileName,
            id: generateTabId(tab.vaultId, newFilePath),
          }
        }
        return tab
      })

      // Update activeTabId if it was affected
      let newActiveTabId = state.activeTabId
      if (state.activeTabId !== null) {
        const activeTab = state.tabs.find((t) => t.id === state.activeTabId)
        if (activeTab) {
          const updatedActiveTab = updatedTabs.find(
            (t) => t.vaultId === activeTab.vaultId && (
              activeTab.filePath === t.filePath ||
              t.id === generateTabId(activeTab.vaultId,
                activeTab.filePath === oldPathPrefix
                  ? newPathPrefix
                  : activeTab.filePath.startsWith(oldPathPrefix + '/')
                    ? newPathPrefix + activeTab.filePath.slice(oldPathPrefix.length)
                    : activeTab.filePath
              )
            )
          )
          newActiveTabId = updatedActiveTab?.id ?? state.activeTabId
        }
      }

      return {
        ...state,
        tabs: updatedTabs,
        activeTabId: newActiveTabId,
      }
    }

    case 'CLOSE_TABS_BY_PATH': {
      const { pathPrefix } = action.payload

      const newTabs = state.tabs.filter((tab) =>
        tab.filePath !== pathPrefix && !tab.filePath.startsWith(pathPrefix + '/')
      )

      // If the active tab was removed, select the next available tab
      let newActiveTabId = state.activeTabId
      if (state.activeTabId !== null && !newTabs.some((t) => t.id === state.activeTabId)) {
        if (newTabs.length === 0) {
          newActiveTabId = null
        } else {
          // Find the index of the first removed tab to pick a neighbor
          const removedIndex = state.tabs.findIndex((t) => t.id === state.activeTabId)
          if (removedIndex >= newTabs.length) {
            newActiveTabId = newTabs[newTabs.length - 1]?.id ?? null
          } else {
            newActiveTabId = newTabs[removedIndex]?.id ?? newTabs[0]?.id ?? null
          }
        }
      }

      return {
        ...state,
        tabs: newTabs,
        activeTabId: newActiveTabId,
      }
    }

    case 'CLOSE_OTHER_TABS': {
      const { tabId } = action.payload
      if (!state.tabs.some((t) => t.id === tabId)) return state
      // Pinned tabs survive "close others" (matches real Obsidian's pin behavior).
      return {
        ...state,
        tabs: state.tabs.filter((t) => t.id === tabId || t.pinned),
        activeTabId: tabId,
      }
    }

    case 'CLOSE_TABS_TO_RIGHT': {
      const { tabId } = action.payload
      const index = state.tabs.findIndex((t) => t.id === tabId)
      if (index === -1) return state
      const newTabs = state.tabs.slice(0, index + 1)
      const newActiveTabId = state.activeTabId !== null && newTabs.some((t) => t.id === state.activeTabId)
        ? state.activeTabId
        : tabId
      return {
        ...state,
        tabs: newTabs,
        activeTabId: newActiveTabId,
      }
    }

    case 'REORDER_TABS': {
      const { fromIndex, toIndex } = action.payload
      if (fromIndex === toIndex) return state
      if (fromIndex < 0 || fromIndex >= state.tabs.length) return state
      if (toIndex < 0 || toIndex >= state.tabs.length) return state

      // Pinned tabs stay in front: a tab never crosses the pinned/unpinned boundary,
      // whatever triggered the move (mouse drag, touch drag, menu).
      const pinnedCount = state.tabs.filter((t) => t.pinned).length
      const moving = state.tabs[fromIndex]
      const target = moving?.pinned
        ? Math.min(toIndex, pinnedCount - 1)
        : Math.max(toIndex, pinnedCount)
      if (target === fromIndex) return state

      const newTabs = [...state.tabs]
      const [movedTab] = newTabs.splice(fromIndex, 1)
      newTabs.splice(target, 0, movedTab)

      return {
        ...state,
        tabs: newTabs,
      }
    }

    case 'TOGGLE_PIN': {
      const { tabId } = action.payload
      return {
        ...state,
        tabs: state.tabs.map((t) => t.id === tabId ? { ...t, pinned: !t.pinned } : t),
      }
    }

    case 'POP_CLOSED_TAB': {
      if (!state.closedTabsHistory || state.closedTabsHistory.length === 0) return state
      return {
        ...state,
        closedTabsHistory: state.closedTabsHistory.slice(0, -1),
      }
    }
  }
}
