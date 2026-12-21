/**
 * core-commands-app — Obsidian's built-in commands that need app-level context.
 *
 * `core-commands.ts` covers `editor:*` commands that only touch document text via
 * `IEditor`. Everything else — tab management (`workspace:*`), the file tree
 * (`file-explorer:*`), app chrome (`app:*`, `theme:*`), Graph/Canvas/Daily Notes,
 * and the side panels (outline/backlinks/tags/bookmarks/search) — needs access to
 * Slatebase's own React state (tabs, the API client, the context/sidebar panels),
 * which only exists inside the component tree, not the vault-scoped plugin shims.
 *
 * `CommandPaletteContainer` is where that state already lives (it's also where the
 * user-facing `slatebase:*` palette commands are built), so it calls
 * `registerCoreAppCommands` once and keeps it fed with fresh state via a ref —
 * see that component for the wiring.
 *
 * Where Slatebase has no equivalent feature at all (native window management,
 * Obsidian's Bases tables, split panes, ...), the command is still registered —
 * see core-commands.ts's docstring for why — but as an `unsupported` spec: it
 * names the gap, and running it says what is missing instead of doing nothing.
 *
 * @module core-commands-app
 */

import { requestGraphTimelapse } from '../../components/graph-timelapse'
import type { Dispatch } from 'react'
import { openSearchPanel } from '@codemirror/search'
import { EditorView } from '@codemirror/view'
import type { ICommandRegistry } from './command-registry'
import type { IEditor } from './editor-shim'
import type { IApiClient } from '../../api'
import type { AppAction } from '../../types'
import type { DirectoryTree } from '../../types'
import type { TabState, TabAction, TabEntry } from '../../state/tabState'
import { openTab, saveTab, undoCloseTab } from '../../state/tabActions'
import type { AuthState, AuthAction } from '../../state/authState'
import type { PanelAction, PanelViewId, PanelSplitSection } from '../../state/panelState'
import type { SettingsCategory, SettingsSection } from '../../state/settingsState'
import { MAX_BOOKMARK_ITEMS } from '@slatebase/shared-contracts'
import { favoritesStore } from '../../state/favoritesStore'
import { requestReveal } from '../../state/revealFileBridge'
import { requestViewTab } from '../../state/viewTabBridge'
import { getActiveEditorView } from '../../editor/plugin-extensions'
import { showToast } from '../../components/ToastNotification'
import { showPromptDialog, showConfirmDialog, showFolderPickerDialog, showNotePickerDialog } from '../../state/dialogBridge'
import { translateNow } from '../../i18n'
import { mergeNotes } from '../../state/mergeNotes'
import { buildActiveTabLink, copyLinkWithFeedback, isVaultFileTabPath } from '../../deep-link/copyDeepLink'
import type { Locale } from '../../i18n'
import { translateCoreCommandName, unsupportedCommandMessage, type UnsupportedReason } from './core-command-i18n'
import { parseFrontmatter } from '../../components/context-panel/utils/parseFrontmatter'
import { locateFrontmatterBlock, serializeFrontmatter } from '../../utils/frontmatterWriter'
import { getActiveCanvasController } from '../../state/activeCanvasBridge'
import { getActiveBasesController } from '../../state/activeBasesBridge'
import { parseCanvas } from '../../canvas'
import { canvasToMarkdown } from '../../canvas/canvasToMarkdown'
import { zoomIn, zoomOut, resetZoom } from '../../state/zoomStore'
import { increaseFontSize, decreaseFontSize } from '../../state/fontSizeCommands'
import { copyNoteAsMarkdown } from '../../utils/copyNoteAsMarkdown'
import { extractErrorMessage } from '../../utils/error'
import { defaultHotkeysFor } from './core-default-hotkeys'
import { findHeadingSectionAtCursor, sanitizeFileNameFromHeading, extractRangeToNewFile } from '../../state/noteComposer'

/** Pages the CommandPalette / core commands can navigate to (mirrors CommandPaletteContainer's NavigablePage). */
export type NavigablePage =
  | 'chat' | 'mcp-tokens'
  | 'admin-users' | 'admin-vaults' | 'admin-config' | 'admin-audit' | 'admin-logs'
  | 'trash' | 'plugins'

/** All the app-level state and callbacks core commands outside `editor:*` need. */
export interface CoreAppCommandHandlers {
  vaultId: string | null
  vaultName: string
  /** Active vault's directory tree, for link resolution (e.g. Note Composer link rewrite on extract). */
  directoryTree: DirectoryTree | null
  apiClient: IApiClient
  tabState: TabState
  tabDispatch: Dispatch<TabAction>
  appDispatch: Dispatch<AppAction>
  authState: AuthState
  authDispatch: Dispatch<AuthAction>
  showSidebar: boolean
  showRightPanel: boolean
  /** Both panels' sections/dispatch are available since any built-in view can now live on either side. */
  rightPanelSections: PanelSplitSection[]
  rightPanelDispatch: Dispatch<PanelAction>
  leftPanelSections: PanelSplitSection[]
  leftPanelDispatch: Dispatch<PanelAction>
  onToggleSidebar: () => void
  onToggleRightPanel: () => void
  onOpenSettings: (nav?: { category: SettingsCategory; section: SettingsSection }) => void
  onNavigate: (page: NavigablePage) => void
  onCreateFile: () => void
  onCreateFolder: () => void
  onCreateCanvas: () => void
  /** Creates a new empty `.base` file in the current vault (feature `bases`). */
  onCreateBase: () => void
  onOpenGraph: () => void
  onOpenLocalGraph: (filePath: string) => void
  onDailyNote: () => void
  onDailyNoteOffset: (offsetDays: number) => void
  onCreateWelcomeVault: () => void
  /** Opens the welcome (tutorial) vault's start note, creating the vault first if the user has none. */
  onOpenHelp: () => void
  onOpenTemplateSelector: () => void
  /** Inserts a template into the note that is already open (Templates: Insert template). */
  onInsertTemplate: () => void
  /** Opens a random note from the current vault. */
  onOpenRandomNote: () => void
  /** Creates a timestamp-prefixed unique note and opens it. */
  onCreateUniqueNote: () => void
  /** Opens the web-viewer URL prompt. */
  onOpenWebViewer: () => void
  /** Starts recording the microphone into a vault attachment (`audio-recorder:start`). */
  onStartAudioRecording: () => void
  /** Ends the running recording and saves it (`audio-recorder:stop`). */
  onStopAudioRecording: () => void
  /** Opens the "save current layout as workspace" prompt. */
  onSaveWorkspace: () => void
  /** Opens the workspace load/manage list. */
  onLoadWorkspace: () => void
  /** Shows/hides the app toolbar (Obsidian's "ribbon"). */
  onToggleToolbar: () => void
  onOpenReleaseNotes: () => void
  onOpenDebugInfo: () => void
  /** Starts the full-screen presentation of the active note (`slides:start`). */
  onStartSlides: () => void
  onNavigateBack: () => void
  onNavigateForward: () => void
  onOpenQuickSwitcher: () => void
  /**
   * Split the active pane in a direction, moving the active tab into the new
   * pane (Split Panes). A no-op when the active pane has no active tab.
   */
  onSplitPane: (direction: 'horizontal' | 'vertical') => void
  /**
   * Move focus to the pane adjacent to the active one in a direction (Split
   * Panes keyboard navigation). A no-op when there is no pane that way.
   */
  onFocusPaneDirection: (direction: 'left' | 'right' | 'up' | 'down') => void
  /** Toggles stacked tabs for the active pane. */
  onToggleStackedTabs: () => void
  /** Current vault-search panel query/flags, for `bookmarks:bookmark-current-search`. */
  searchQuery: string
  searchCaseSensitive: boolean
  searchRegex: boolean
  /** Whether the `bases` feature is on; `bases:insert` only inserts a block while it is (else it would not render). */
  basesEnabled?: boolean
}

function getActiveTab(h: CoreAppCommandHandlers): TabEntry | null {
  return h.tabState.tabs.find((t) => t.id === h.tabState.activeTabId) ?? null
}

function refreshTree(h: CoreAppCommandHandlers): void {
  if (!h.vaultId) return
  const vaultId = h.vaultId
  h.apiClient.fetchVaultTree(vaultId).then(
    (tree) => h.appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree } }),
    () => { /* ignore — tree stays stale until the next successful refresh */ },
  )
}

// ─── Tabs (workspace:*) ─────────────────────────────────────────────────────

function closeTab(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  if (tab) h.tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
}

function closeOtherTabs(h: CoreAppCommandHandlers): void {
  const activeId = h.tabState.activeTabId
  for (const tab of h.tabState.tabs) {
    if (tab.id !== activeId && !tab.pinned) h.tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
  }
}

function toggleActiveTabPin(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  if (tab) h.tabDispatch({ type: 'TOGGLE_PIN', payload: { tabId: tab.id } })
}

function activateTabByOffset(h: CoreAppCommandHandlers, offset: number): void {
  const { tabs, activeTabId } = h.tabState
  if (tabs.length === 0) return
  const currentIndex = tabs.findIndex((t) => t.id === activeTabId)
  const nextIndex = ((currentIndex === -1 ? 0 : currentIndex) + offset + tabs.length) % tabs.length
  h.tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: tabs[nextIndex]!.id } })
}

function activateTabByIndex(h: CoreAppCommandHandlers, index: number): void {
  const tab = h.tabState.tabs[index]
  if (tab) h.tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: tab.id } })
}

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch { /* clipboard unavailable (insecure context / permissions) — nothing more we can do */ }
}

async function renameActiveFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId) return
  const dir = tab.filePath.includes('/') ? tab.filePath.slice(0, tab.filePath.lastIndexOf('/') + 1) : ''
  const next = await showPromptDialog({ title: translateNow('dialogs.renameFile'), defaultValue: tab.fileName })
  if (next === null || next.trim() === '') return
  const newPath = `${dir}${next.trim()}`
  try {
    await h.apiClient.moveContent(h.vaultId, tab.filePath, newPath)
    h.tabDispatch({ type: 'UPDATE_TAB_PATHS', payload: { oldPathPrefix: tab.filePath, newPathPrefix: newPath } })
    refreshTree(h)
  } catch { /* ignore — surfaced to the user only via the FileExplorer's own rename UI today */ }
}

// ─── File explorer ──────────────────────────────────────────────────────────

function ensureSidebarVisible(h: CoreAppCommandHandlers): void {
  if (!h.showSidebar) h.onToggleSidebar()
}

/**
 * Activates a built-in view wherever it currently lives — left or right —
 * since any of these can now be dragged to the other panel. Checks the right
 * panel first (where outline/links/tags/properties start by default),
 * falling back to the left (explorer/search/favorites/recent's default side).
 */
function setPanelView(h: CoreAppCommandHandlers, viewId: PanelViewId): void {
  const rightSection = h.rightPanelSections.find((s) => s.viewIds.includes(viewId))
  if (rightSection) {
    ensureRightPanelVisible(h)
    h.rightPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: rightSection.id, viewId })
    return
  }
  const leftSection = h.leftPanelSections.find((s) => s.viewIds.includes(viewId))
  if (leftSection) {
    ensureSidebarVisible(h)
    h.leftPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: leftSection.id, viewId })
  }
}

/** `workspace:copy-url`: copies a deep link to the active file (or the vault when the tab is no file). */
function copyActiveLink(h: CoreAppCommandHandlers): Promise<void> {
  return copyLinkWithFeedback(h.vaultId, getActiveTab(h)?.filePath ?? null)
}

/** Opens a deep link in a new browser tab: the nearest thing a web app has to Obsidian's second window. */
function openLinkInNewBrowserTab(link: string | null): void {
  if (!link) {
    showToast('error', 'Kein Vault geöffnet')
    return
  }
  window.open(link, '_blank', 'noopener,noreferrer')
}

/** `workspace:open-in-new-window`: the active file (or the vault, for a non-file tab) in a new browser tab. */
function openActiveTabInNewWindow(h: CoreAppCommandHandlers): void {
  openLinkInNewBrowserTab(buildActiveTabLink(window.location.origin, h.vaultId, getActiveTab(h)?.filePath ?? null))
}

/** `workspace:new-window`: the open vault, without a file, in a new browser tab. */
function openNewWindow(h: CoreAppCommandHandlers): void {
  openLinkInNewBrowserTab(buildActiveTabLink(window.location.origin, h.vaultId, null))
}

/**
 * `open-with-default-app:open`: hands the raw file to the browser, which opens what it can show
 * and downloads the rest. The file lives on the server, so this is the closest thing to a default app.
 */
function openActiveFileRaw(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId || !isVaultFileTabPath(tab.filePath)) {
    showToast('info', 'Kein Datei-Tab geöffnet')
    return
  }
  window.open(`/api/v1/vaults/${encodeURIComponent(h.vaultId)}/files?path=${encodeURIComponent(tab.filePath)}&raw=true`, '_blank', 'noopener,noreferrer')
}

function revealActiveFile(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  if (!tab) return
  setPanelView(h, 'explorer')
  requestReveal(tab.filePath)
}

async function duplicateActiveFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId) return
  const lastSlash = tab.filePath.lastIndexOf('/')
  const dir = lastSlash >= 0 ? tab.filePath.slice(0, lastSlash + 1) : ''
  const nameOnly = tab.filePath.slice(dir.length)
  const dotIndex = nameOnly.lastIndexOf('.')
  const base = dotIndex > 0 ? nameOnly.slice(0, dotIndex) : nameOnly
  const ext = dotIndex > 0 ? nameOnly.slice(dotIndex) : ''
  const newPath = `${dir}${base}-Kopie${ext}`
  try {
    const { content } = await h.apiClient.fetchFileContent(h.vaultId, tab.filePath)
    await h.apiClient.saveFile(h.vaultId, newPath, content)
    refreshTree(h)
  } catch { /* ignore */ }
}

async function convertCanvasToFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId || !tab.filePath.endsWith('.canvas')) {
    showToast('error', 'Kein Canvas geöffnet')
    return
  }
  const vaultId = h.vaultId
  try {
    const { content } = await h.apiClient.fetchFileContent(vaultId, tab.filePath)
    const result = parseCanvas(content)
    if (!result.success || !result.document) {
      showToast('error', 'Canvas konnte nicht gelesen werden')
      return
    }
    const markdown = canvasToMarkdown(result.document)
    const newPath = `${tab.filePath.slice(0, -'.canvas'.length)}.md`
    await h.apiClient.saveFile(vaultId, newPath, markdown)
    refreshTree(h)
    const fileName = newPath.split('/').pop() ?? newPath
    await openTab(h.tabDispatch, h.appDispatch, h.apiClient, vaultId, newPath, fileName)
  } catch {
    showToast('error', 'Canvas konnte nicht konvertiert werden')
  }
}

// ─── Note Composer (note-composer:split-file/extract-heading/merge-file) ──

async function splitFileFromSelection(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  const view = getActiveEditorView()
  if (!tab || !view || !h.vaultId || tab.isBinary) {
    showToast('error', 'Keine aktive Datei zum Aufteilen')
    return
  }
  const { from, to } = view.state.selection.main
  if (from === to) {
    showToast('error', 'Bitte zuerst Text auswählen')
    return
  }
  const fileName = await showPromptDialog({ title: translateNow('dialogs.newFileName') })
  if (fileName === null || fileName.trim() === '') return
  try {
    await extractRangeToNewFile(view, { from, to }, tab.filePath, fileName.trim(), h.vaultId, h.apiClient, h.directoryTree)
    refreshTree(h)
  } catch {
    showToast('error', 'Datei konnte nicht erstellt werden')
  }
}

async function extractHeadingToFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  const view = getActiveEditorView()
  if (!tab || !view || !h.vaultId || tab.isBinary) {
    showToast('error', 'Keine aktive Datei zum Extrahieren')
    return
  }
  const section = findHeadingSectionAtCursor(view)
  if (!section) {
    showToast('error', 'Keine Überschrift oberhalb des Cursors gefunden')
    return
  }
  try {
    await extractRangeToNewFile(view, section, tab.filePath, sanitizeFileNameFromHeading(section.headingText), h.vaultId, h.apiClient, h.directoryTree)
    refreshTree(h)
  } catch {
    showToast('error', 'Datei konnte nicht erstellt werden')
  }
}

async function mergeActiveFileInto(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId || tab.isBinary) {
    showToast('error', 'Keine aktive Datei zum Zusammenführen')
    return
  }
  const vaultId = h.vaultId
  const targetPath = await showNotePickerDialog({ vaultId, itemName: tab.fileName, itemPath: tab.filePath })
  if (targetPath === null || targetPath === '') return
  try {
    await mergeNotes({
      apiClient: h.apiClient, vaultId, sourcePath: tab.filePath, targetPath,
      tabs: h.tabState.tabs, tabDispatch: h.tabDispatch,
    })
    refreshTree(h)
  } catch (err) {
    showToast('error', extractErrorMessage(err, translateNow('fileOps.mergeError')))
  }
}

/**
 * `workspace:export-pdf` — switches the active tab to reading mode (printing
 * the raw editor would look wrong) and defers to the browser's native print
 * dialog, whose "Save as PDF" destination is the actual export mechanism —
 * see the `.view-mode` print-isolation rules in App.css.
 */
function exportActiveFileToPdf(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  if (!tab || tab.isBinary) {
    showToast('error', 'Keine Datei zum Exportieren geöffnet')
    return
  }
  if (tab.mode !== 'reading') {
    h.tabDispatch({ type: 'SET_MODE', payload: { tabId: tab.id, mode: 'reading' } })
  }
  // One frame is enough for the mode-switch re-render to paint the reading view.
  requestAnimationFrame(() => window.print())
}

async function moveActiveFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId) return
  const destination = await showFolderPickerDialog({ vaultId: h.vaultId, itemName: tab.fileName, itemPath: tab.filePath })
  if (destination === null) return
  const fileName = tab.filePath.split('/').pop() ?? tab.filePath
  const newPath = destination.trim() ? `${destination.trim().replace(/\/$/, '')}/${fileName}` : fileName
  try {
    await h.apiClient.moveContent(h.vaultId, tab.filePath, newPath)
    h.tabDispatch({ type: 'UPDATE_TAB_PATHS', payload: { oldPathPrefix: tab.filePath, newPathPrefix: newPath } })
    refreshTree(h)
  } catch { /* ignore */ }
}

async function deleteActiveFile(h: CoreAppCommandHandlers): Promise<void> {
  const tab = getActiveTab(h)
  if (!tab || !h.vaultId) return
  if (!await showConfirmDialog({ title: translateNow('contextMenu.delete'), message: translateNow('dialogs.deleteConfirm', { name: tab.fileName }), confirmLabel: translateNow('contextMenu.delete') })) return
  try {
    await h.apiClient.deleteContent(h.vaultId, tab.filePath)
    h.tabDispatch({ type: 'CLOSE_TABS_BY_PATH', payload: { pathPrefix: tab.filePath } })
    refreshTree(h)
  } catch (err) {
    console.error(`[Commands] Failed to delete "${tab.filePath}":`, err)
    showToast('error', extractErrorMessage(err, 'Fehler beim Löschen'))
  }
}

// ─── Theme ───────────────────────────────────────────────────────────────────

async function cycleTheme(h: CoreAppCommandHandlers, options: Array<'light' | 'dark' | 'system'>): Promise<void> {
  const current = h.authState.user?.colorScheme ?? 'system'
  const index = options.indexOf(current)
  const next = options[(index + 1) % options.length]!
  try {
    const updatedUser = await h.apiClient.updateProfile({ colorScheme: next })
    h.authDispatch({ type: 'PROFILE_UPDATED', payload: { user: updatedUser } })
  } catch { /* ignore — theme stays as-is until the next successful save */ }
}

// ─── Side panels (outline/backlinks/tags/bookmarks) ────────────────────────

function ensureRightPanelVisible(h: CoreAppCommandHandlers): void {
  if (!h.showRightPanel) h.onToggleRightPanel()
}

// ─── Follow link (editor:follow-link / open-link-in-new-*) ────────────────
// No split-pane or popout-window support exists (see the `unsupported` workspace:*
// specs below), so "open in new tab/split/window" all degenerate to "open in a tab".

function followLink(h: CoreAppCommandHandlers, editor: IEditor): void {
  const cursor = editor.getCursor('head')
  const line = editor.getLine(cursor.line)
  let target: string | null = null

  for (const re of [/\[\[([^\]|#]+)[^\]]*\]\]/g, /\[[^\]]*\]\(([^)]+)\)/g]) {
    re.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(line))) {
      if (cursor.ch >= match.index && cursor.ch <= match.index + match[0].length) {
        target = match[1]!.trim()
        break
      }
    }
    if (target) break
  }
  if (!target) return

  if (/^https?:\/\//.test(target)) {
    window.open(target, '_blank', 'noopener,noreferrer')
    return
  }
  if (!h.vaultId) return
  const filePath = /\.[a-zA-Z0-9]+$/.test(target) ? target : `${target}.md`
  const fileName = filePath.split('/').pop() ?? filePath
  void openTab(h.tabDispatch, h.appDispatch, h.apiClient, h.vaultId, filePath, fileName)
}

// ─── Insert current date/time (unprefixed core "Templates" commands) ──────

function insertCurrentDate(editor: IEditor): void {
  const now = new Date()
  const formatted = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  editor.replaceSelection(formatted)
}

function insertCurrentTime(editor: IEditor): void {
  const now = new Date()
  const formatted = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  editor.replaceSelection(formatted)
}

// ─── Bookmarks: heading/block/search/all-tabs (Requirements 11-14) ────────
// The four `bookmarks:bookmark-*` commands below (see buildSpecs) complete the
// bookmark types beyond plain file favorites, which already run through
// `bookmarks:bookmark-current-view`/`unbookmark-current-view` above.

/** Same pattern as `plugins/block-ref/marker-parser.ts`'s (unexported) block-marker regex. */
const BLOCK_MARKER_REGEX = / \^([a-zA-Z0-9][a-zA-Z0-9-]*)\r?$/

/** Nearest Markdown heading at or above the cursor's line (Requirement 11.1). */
function findHeadingBeforeCursor(view: EditorView): string | null {
  const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number
  for (let lineNo = cursorLine; lineNo >= 1; lineNo--) {
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(view.state.doc.line(lineNo).text)
    if (match) return match[1]!.trim()
  }
  return null
}

function bookmarkCurrentHeading(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  const view = getActiveEditorView()
  if (!tab || !h.vaultId || !view) return

  const heading = findHeadingBeforeCursor(view)
  if (!heading) {
    showToast('error', 'Keine Überschrift oberhalb des Cursors gefunden')
    return
  }
  favoritesStore.addHeadingBookmark(h.vaultId, tab.filePath, heading)
}

function bookmarkCurrentSearch(h: CoreAppCommandHandlers): void {
  if (!h.vaultId || h.searchQuery.trim() === '') {
    showToast('error', 'Keine aktive Suchanfrage vorhanden')
    return
  }
  favoritesStore.addSearchBookmark(h.vaultId, h.searchQuery, h.searchCaseSensitive, h.searchRegex)
}

/** Last line of the paragraph (consecutive non-blank lines) containing `lineNo`. */
function findParagraphEndLine(view: EditorView, lineNo: number): number {
  const doc = view.state.doc
  let toLine = lineNo
  while (toLine < doc.lines && doc.line(toLine + 1).text.trim() !== '') toLine++
  return toLine
}

/** A block ID not already used by any `^id` marker in the document. */
function generateUniqueBlockId(content: string): string {
  const used = new Set<string>()
  const re = /\^([a-zA-Z0-9][a-zA-Z0-9-]*)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(content))) used.add(m[1]!)
  let id: string
  do {
    id = Math.random().toString(36).slice(2, 8)
  } while (used.has(id))
  return id
}

/** Inline Base skeleton: one table view, which `BasesEmbed` renders read-only in the note. */
export const INLINE_BASE_TEMPLATE = '```base\nviews:\n  - type: table\n    name: Table\n```\n'

/** Insert an empty inline ```` ```base ```` block at the cursor, starting on its own line. */
function insertInlineBase(editor: IEditor): void {
  const cursor = editor.getCursor('to')
  editor.replaceRange(`${cursor.ch === 0 ? '' : '\n'}${INLINE_BASE_TEMPLATE}`, cursor)
}

function bookmarkCurrentBlock(h: CoreAppCommandHandlers): void {
  const tab = getActiveTab(h)
  const view = getActiveEditorView()
  if (!tab || !h.vaultId || !view) return

  const cursorLine = view.state.doc.lineAt(view.state.selection.main.head).number
  const endLine = findParagraphEndLine(view, cursorLine)
  const lastLine = view.state.doc.line(endLine)
  const existing = BLOCK_MARKER_REGEX.exec(lastLine.text)

  if (existing) {
    favoritesStore.addBlockBookmark(h.vaultId, tab.filePath, existing[1]!)
    return
  }

  const blockId = generateUniqueBlockId(view.state.doc.toString())
  view.dispatch({ changes: { from: lastLine.to, insert: ` ^${blockId}` } })
  favoritesStore.addBlockBookmark(h.vaultId, tab.filePath, blockId)
}

/** True for tabs backing a real vault file (excludes plugin-view tabs and the graph tab). */
function isFileTab(tab: TabEntry): boolean {
  return !tab.filePath.startsWith('__view::') && tab.filePath !== '__graph__'
}

function bookmarkAllTabs(h: CoreAppCommandHandlers): void {
  if (!h.vaultId) return
  const vaultId = h.vaultId
  const fileTabs = h.tabState.tabs.filter(isFileTab)
  if (fileTabs.length === 0) return

  if (fileTabs.every((t) => favoritesStore.isFavorite(vaultId, t.filePath))) {
    showToast('info', 'Alle offenen Tabs sind bereits favorisiert')
    return
  }

  let added = 0
  let limitReached = false
  for (const tab of fileTabs) {
    if (favoritesStore.isFavorite(vaultId, tab.filePath)) continue
    const before = favoritesStore.getForVault(vaultId).length
    favoritesStore.add(vaultId, tab.filePath)
    if (favoritesStore.getForVault(vaultId).length > before) {
      added++
    } else {
      limitReached = true
      break
    }
  }

  if (limitReached) {
    showToast('info', `Limit von ${MAX_BOOKMARK_ITEMS} Lesezeichen erreicht — ${added} Tab(s) hinzugefügt`)
  }
}

// ─── Frontmatter properties (markdown:add-alias/add-metadata-property/clear-metadata-properties) ──
// Deliberately duplicates widget-decorations.ts's `commitData` pattern rather than
// importing it — that version is private to the FrontmatterWidget class and also
// carries CM6-measurement/React-render concerns that don't apply to a one-shot
// command. Unlike the widget (which only ever edits an already-open frontmatter
// block), this also handles the "no block yet" case via a full prepend, since a
// command can fire on any file, not just one already showing its properties UI.

function getFrontmatterEditingContext(h: CoreAppCommandHandlers): { view: EditorView; content: string } | null {
  const tab = getActiveTab(h)
  const view = getActiveEditorView()
  if (!tab || !view || tab.isBinary) {
    showToast('error', 'Keine aktive Datei zum Bearbeiten')
    return null
  }
  return { view, content: view.state.doc.toString() }
}

function commitFrontmatterData(view: EditorView, content: string, newData: Record<string, unknown>): void {
  const location = locateFrontmatterBlock(content)
  // Matches serializeFrontmatter: null is a blank property that keeps its line.
  const remaining = Object.entries(newData).filter(([, v]) => v !== undefined)

  if (!location) {
    if (remaining.length === 0) return
    view.dispatch({ changes: { from: 0, insert: `---\n${serializeFrontmatter(newData)}\n---\n` } })
    return
  }

  if (remaining.length === 0) {
    const blockEnd = content.indexOf('\n', location.to + 1)
    const to = blockEnd === -1 ? content.length : blockEnd + 1
    view.dispatch({ changes: { from: 0, to, insert: '' } })
    return
  }

  view.dispatch({ changes: { from: location.from, to: location.to, insert: serializeFrontmatter(newData) } })
}

function addAliasProperty(h: CoreAppCommandHandlers): void {
  const ctx = getFrontmatterEditingContext(h)
  if (!ctx) return
  const data = parseFrontmatter(ctx.content).data ?? {}
  if (Array.isArray(data.aliases)) return // already present — nothing to do
  commitFrontmatterData(ctx.view, ctx.content, { ...data, aliases: [] })
}

function addMetadataProperty(h: CoreAppCommandHandlers): void {
  const ctx = getFrontmatterEditingContext(h)
  if (!ctx) return
  const data = parseFrontmatter(ctx.content).data ?? {}
  const existingKeys = Object.keys(data)
  let keyName = 'property'
  let counter = 1
  while (existingKeys.includes(keyName)) {
    keyName = `property-${counter}`
    counter++
  }
  commitFrontmatterData(ctx.view, ctx.content, { ...data, [keyName]: '' })
}

function clearMetadataProperties(h: CoreAppCommandHandlers): void {
  const ctx = getFrontmatterEditingContext(h)
  if (!ctx) return
  if (!locateFrontmatterBlock(ctx.content)) return // nothing to clear
  commitFrontmatterData(ctx.view, ctx.content, {})
}

/** Matches the `[^label]:` that opens a footnote definition line. */
const FOOTNOTE_DEFINITION_RE = /^ {0,3}\[\^[^\]\s]+\]:/m

/**
 * Obsidian shows footnotes in a side panel; Slatebase shows them in the note
 * itself — raised markers in the text, their definitions at its foot — so
 * "show footnotes" jumps to where they already are. In the editor that is the
 * first `[^label]:` line, in a rendered view (a hover preview, an embedded
 * note) the footnote list that closes it.
 */
function showFootnotes(h: CoreAppCommandHandlers): void {
  const view = getActiveEditorView()
  const match = view ? FOOTNOTE_DEFINITION_RE.exec(view.state.doc.toString()) : null
  if (view && match) {
    view.dispatch({
      selection: { anchor: match.index },
      effects: EditorView.scrollIntoView(match.index, { y: 'center' }),
    })
    view.focus()
    return
  }

  const rendered = document.querySelector('.view-mode-footnotes')
  if (rendered) {
    rendered.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }

  const tab = getActiveTab(h)
  showToast('info', tab
    ? 'Diese Notiz hat keine Fußnoten. Eine fügst du mit „Fußnote einfügen“ hinzu.'
    : 'Keine Notiz geöffnet.')
}

/** Runs a font-size change; a read-only vault or a failed write ends in a toast, not a silent no-op. */
async function changeFontSizeOrToast(change: () => Promise<void>): Promise<void> {
  try {
    await change()
  } catch (error: unknown) {
    showToast('error', `Schriftgröße konnte nicht geändert werden: ${extractErrorMessage(error)}`)
  }
}

/**
 * A command Slatebase implements, or one it only registers so plugin lookups
 * find something: `unsupported` names the gap, and `registerCoreAppCommands`
 * turns it into a message instead of a callback that quietly does nothing.
 */
type CoreAppCommandSpec =
  | {
    /** Full Obsidian command ID, e.g. `'workspace:close'` or the unprefixed `'daily-notes'`. */
    id: string
    name: string
    /** When true, registers as editorCallback (only fires with an active editor) and `run` receives it. */
    editor?: boolean
    run: (h: CoreAppCommandHandlers, editor: IEditor) => void | Promise<void>
    unsupported?: never
  }
  | {
    id: string
    name: string
    unsupported: UnsupportedReason
    editor?: never
    run?: never
  }

function splitId(fullId: string): { pluginId: string; id: string } {
  const i = fullId.indexOf(':')
  return i === -1 ? { pluginId: '', id: fullId } : { pluginId: fullId.slice(0, i), id: fullId.slice(i + 1) }
}

function buildSpecs(): CoreAppCommandSpec[] {
  const specs: CoreAppCommandSpec[] = [
    // ── workspace:* (tabs) ──
    { id: 'workspace:close', name: 'Close current tab', run: closeTab },
    { id: 'workspace:close-others', name: 'Close all other tabs', run: closeOtherTabs },
    { id: 'workspace:close-tab-group', name: 'Close this tab group', run: closeTab },
    { id: 'workspace:close-others-tab-group', name: 'Close others in tab group', run: closeOtherTabs },
    { id: 'workspace:next-tab', name: 'Go to next tab', run: (h) => activateTabByOffset(h, 1) },
    { id: 'workspace:previous-tab', name: 'Go to previous tab', run: (h) => activateTabByOffset(h, -1) },
    { id: 'workspace:goto-last-tab', name: 'Go to last tab', run: (h) => activateTabByIndex(h, h.tabState.tabs.length - 1) },
    { id: 'workspace:copy-path', name: 'Copy current file path from vault folder', run: (h) => { const t = getActiveTab(h); if (t) void copyToClipboard(t.filePath) } },
    { id: 'workspace:copy-full-path', name: 'Copy current file path from system root', run: (h) => { const t = getActiveTab(h); if (t) void copyToClipboard(`${h.vaultName}/${t.filePath}`) } },
    { id: 'workspace:edit-file-title', name: 'Rename file', run: renameActiveFile },
    { id: 'workspace:show-trash', name: 'Show trash', run: (h) => h.onNavigate('trash') },
    // The `unsupported` specs below each name the concept Slatebase lacks; pinning
    // and closed-tab history sit among them because they *do* have an equivalent.
    // No empty tab exists; the quick switcher is the closest thing to Obsidian's blank tab ("open a file").
    // Obsidian's new tab is an empty one with actions; the switcher is the fallback when no tab host is mounted.
    { id: 'workspace:new-tab', name: 'New tab', run: (h) => { if (!requestViewTab({ type: 'empty' })) h.onOpenQuickSwitcher() } },
    { id: 'workspace:toggle-pin', name: 'Toggle pin', run: toggleActiveTabPin },
    { id: 'workspace:split-vertical', name: 'Split right', run: (h) => h.onSplitPane('horizontal') },
    { id: 'workspace:split-horizontal', name: 'Split down', run: (h) => h.onSplitPane('vertical') },
    // Directional pane focus (Split Panes). Obsidian namespaces these under
    // `editor:` even though they move pane focus rather than edit text; kept
    // here (not in core-commands.ts) because they need the pane tree, which
    // only the app-level handler context reaches.
    { id: 'editor:focus-left', name: 'Focus on tab group to the left', run: (h) => h.onFocusPaneDirection('left') },
    { id: 'editor:focus-right', name: 'Focus on tab group to the right', run: (h) => h.onFocusPaneDirection('right') },
    { id: 'editor:focus-top', name: 'Focus on tab group above', run: (h) => h.onFocusPaneDirection('up') },
    { id: 'editor:focus-bottom', name: 'Focus on tab group below', run: (h) => h.onFocusPaneDirection('down') },
    { id: 'workspace:undo-close-pane', name: 'Undo close tab', run: (h) => { void undoCloseTab(h.tabDispatch, h.appDispatch, h.apiClient, h.tabState.closedTabsHistory) } },
    { id: 'workspace:move-to-new-window', name: 'Move current tab to new window', unsupported: 'native-windows' },
    { id: 'workspace:new-window', name: 'New window', run: openNewWindow },
    { id: 'workspace:close-window', name: 'Close window', unsupported: 'native-windows' },
    { id: 'workspace:open-in-new-window', name: 'Open current tab in new window', run: openActiveTabInNewWindow },
    { id: 'workspace:toggle-stacked-tabs', name: 'Toggle stacked tabs', run: (h) => h.onToggleStackedTabs() },
    { id: 'workspace:copy-url', name: 'Copy Obsidian URL for current file', run: copyActiveLink },
    { id: 'slatebase:copy-as-markdown', name: 'Copy as Markdown', run: (h) => copyNoteAsMarkdown(getActiveTab(h)) },
    { id: 'workspace:export-pdf', name: 'Export to PDF...', run: exportActiveFileToPdf },

    // ── file-explorer:* ──
    { id: 'file-explorer:new-file', name: 'Create new note', run: (h) => h.onCreateFile() },
    { id: 'file-explorer:new-file-in-current-tab', name: 'Create new note in current tab', run: (h) => h.onCreateFile() },
    { id: 'file-explorer:new-file-in-new-pane', name: 'Create note to the right', run: (h) => h.onCreateFile() },
    { id: 'file-explorer:new-folder', name: 'Files: Create new folder', run: (h) => h.onCreateFolder() },
    { id: 'file-explorer:open', name: 'Files: Show file explorer', run: (h) => setPanelView(h, 'explorer') },
    { id: 'file-explorer:reveal-active-file', name: 'Files: Reveal current file in navigation', run: revealActiveFile },
    { id: 'file-explorer:duplicate-file', name: 'Make a copy of the current file', run: duplicateActiveFile },
    { id: 'file-explorer:move-file', name: 'Move current file to another folder', run: moveActiveFile },

    // ── app:* ──
    { id: 'app:reload', name: 'Reload app without saving', run: () => window.location.reload() },
    { id: 'app:open-settings', name: 'Open settings', run: (h) => h.onOpenSettings() },
    { id: 'app:toggle-left-sidebar', name: 'Toggle left sidebar', run: (h) => h.onToggleSidebar() },
    { id: 'app:toggle-right-sidebar', name: 'Toggle right sidebar', run: (h) => h.onToggleRightPanel() },
    { id: 'app:delete-file', name: 'Delete current file', run: deleteActiveFile },
    { id: 'app:open-vault', name: 'Manage vaults', run: (h) => h.onOpenSettings({ category: 'account', section: 'my-vaults' }) },
    { id: 'app:switch-vault', name: 'Change vault...', run: (h) => h.onOpenSettings({ category: 'account', section: 'my-vaults' }) },
    { id: 'app:open-another-vault', name: 'Open vault...', run: (h) => h.onOpenSettings({ category: 'account', section: 'my-vaults' }) },
    // Obsidian's "ribbon" is Slatebase's toolbar (SidebarToolbar) — same idea,
    // same command. The sandbox vault and the help page both map to the welcome
    // vault; the split-pane default-mode setting has nothing to map to.
    { id: 'app:toggle-ribbon', name: 'Toggle ribbon', run: (h) => h.onToggleToolbar() },
    { id: 'app:go-back', name: 'Navigate back', run: (h) => h.onNavigateBack() },
    { id: 'app:go-forward', name: 'Navigate forward', run: (h) => h.onNavigateForward() },
    { id: 'app:open-sandbox-vault', name: 'Open sandbox vault', run: (h) => h.onCreateWelcomeVault() },
    { id: 'app:open-help', name: 'Open help', run: (h) => h.onOpenHelp() },
    { id: 'slides:start', name: 'Start presentation', run: (h) => h.onStartSlides() },
    { id: 'app:show-debug-info', name: 'Show debug info', run: (h) => h.onOpenDebugInfo() },
    { id: 'app:show-release-notes', name: 'Show release notes', run: (h) => h.onOpenReleaseNotes() },
    { id: 'app:toggle-default-new-pane-mode', name: 'Toggle default mode for new tabs', unsupported: 'new-tab-defaults' },

    // ── theme:* ──
    { id: 'theme:toggle-light-dark', name: 'Toggle light/dark mode', run: (h) => cycleTheme(h, ['light', 'dark']) },
    { id: 'theme:switch', name: 'Change theme...', run: (h) => cycleTheme(h, ['light', 'dark', 'system']) },

    // ── window:* — no window/UI-scale management exists in a browser tab ──
    { id: 'window:zoom-in', name: 'Zoom in', run: () => zoomIn() },
    { id: 'window:zoom-out', name: 'Zoom out', run: () => zoomOut() },
    { id: 'window:reset-zoom', name: 'Reset zoom', run: () => resetZoom() },
    // Obsidian 1.14: unlike zoom, these change the vault's base font size (appearance.json).
    { id: 'app:increase-font-size', name: 'Increase font size', run: () => changeFontSizeOrToast(increaseFontSize) },
    { id: 'app:decrease-font-size', name: 'Decrease font size', run: () => changeFontSizeOrToast(decreaseFontSize) },
    { id: 'window:toggle-always-on-top', name: 'Toggle window always on top', unsupported: 'native-windows' },

    // ── Graph / Canvas / Daily Notes ──
    { id: 'graph:open', name: 'Graph view: Open graph view', run: (h) => h.onOpenGraph() },
    { id: 'graph:open-local', name: 'Graph view: Open local graph', run: (h) => { const t = getActiveTab(h); if (t && !t.filePath.startsWith('__')) h.onOpenLocalGraph(t.filePath) } },
    { id: 'graph:animate', name: 'Graph view: Start graph time-lapse animation', run: (h) => { h.onOpenGraph(); requestGraphTimelapse() } },
    { id: 'canvas:new-file', name: 'Canvas: Create new canvas', run: (h) => h.onCreateCanvas() },
    { id: 'bases:new-file', name: 'Bases: Create new base', run: (h) => h.onCreateBase() },
    {
      id: 'canvas:jump-to-group',
      name: 'Canvas: Jump to group',
      run: () => {
        const controller = getActiveCanvasController()
        if (!controller?.jumpToSelectedGroup()) {
          showToast('error', 'Keine einzelne Gruppe ausgewählt')
        }
      },
    },
    {
      id: 'canvas:export-as-image',
      name: 'Canvas: Export as image',
      run: () => {
        const controller = getActiveCanvasController()
        if (!controller) {
          showToast('error', 'Kein Canvas-Tab geöffnet')
          return
        }
        void controller.exportAsImage()
      },
    },
    { id: 'canvas:convert-to-file', name: 'Canvas: Convert to file...', run: (h) => { void convertCanvasToFile(h) } },
    { id: 'daily-notes', name: "Daily notes: Open today's daily note", run: (h) => h.onDailyNote() },
    { id: 'daily-notes:goto-next', name: 'Daily notes: Open next daily note', run: (h) => h.onDailyNoteOffset(1) },
    { id: 'daily-notes:goto-prev', name: 'Daily notes: Open previous daily note', run: (h) => h.onDailyNoteOffset(-1) },
    { id: 'insert-template', name: 'Templates: Insert template', run: (h) => h.onInsertTemplate() },
    { id: 'random-note', name: 'Random note: Open random note', run: (h) => h.onOpenRandomNote() },
    { id: 'unique-note:create-today', name: 'Unique note: Create new unique note', run: (h) => h.onCreateUniqueNote() },
    { id: 'webviewer:open', name: 'Web viewer: Open a web page', run: (h) => h.onOpenWebViewer() },
    { id: 'audio-recorder:start', name: 'Audio recorder: Start recording', run: (h) => h.onStartAudioRecording() },
    { id: 'audio-recorder:stop', name: 'Audio recorder: Stop recording', run: (h) => h.onStopAudioRecording() },
    { id: 'workspaces:save', name: 'Workspaces: Save current layout', run: (h) => h.onSaveWorkspace() },
    { id: 'workspaces:load', name: 'Workspaces: Load layout', run: (h) => h.onLoadWorkspace() },
    // Obsidian's own IDs for the same actions (the unique note creator is `zk-prefixer` there).
    { id: 'zk-prefixer', name: 'Unique note creator: Create new unique note', run: (h) => h.onCreateUniqueNote() },
    { id: 'workspaces:open-modal', name: 'Workspaces: Manage workspaces', run: (h) => h.onLoadWorkspace() },
    { id: 'workspaces:save-and-load', name: 'Workspaces: Save and load', run: (h) => h.onLoadWorkspace() },
    { id: 'app:open-file', name: 'Open file', run: (h) => h.onOpenQuickSwitcher() },
    // ── Obsidian commands Slatebase has no counterpart for: registered so lookups resolve, each says why ──
    { id: 'insert-unique-link', name: 'Unique note creator: Add unique internal link', unsupported: 'unique-link' },
    { id: 'app:migrate-frontmatter', name: 'Migrate frontmatter to the current format', unsupported: 'legacy-frontmatter' },
    { id: 'mobile:quick-action', name: 'Mobile quick action', unsupported: 'mobile-only' },
    { id: 'sync:setup', name: 'Sync: Set up Sync', unsupported: 'obsidian-sync' },
    { id: 'sync:view-version-history', name: 'Sync: View version history', unsupported: 'obsidian-sync' },
    { id: 'sync:open-sync-view', name: 'Sync: Open sync view', unsupported: 'obsidian-sync' },
    { id: 'sync:open-sync-log', name: 'Sync: Open sync log', unsupported: 'obsidian-sync' },
    { id: 'publish:view-changes', name: 'Publish: View changes', unsupported: 'obsidian-publish' },
    { id: 'publish:publish-file', name: 'Publish: Publish current file', unsupported: 'obsidian-publish' },
    { id: 'publish:open-in-live-site', name: 'Publish: Open on live site', unsupported: 'obsidian-publish' },
    { id: 'webviewer:search', name: 'Web viewer: Search', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:open-history', name: 'Web viewer: Open history', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:toggle-reader-mode', name: 'Web viewer: Toggle reader mode', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:focus-address-bar', name: 'Web viewer: Focus address bar', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:zoom-in', name: 'Web viewer: Zoom in', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:zoom-reset', name: 'Web viewer: Reset zoom', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:zoom-out', name: 'Web viewer: Zoom out', unsupported: 'webviewer-chrome' },
    { id: 'webviewer:save-to-vault', name: 'Web viewer: Save page to vault', unsupported: 'webviewer-chrome' },

    // ── markdown:* ──
    { id: 'markdown:toggle-preview', name: 'Toggle reading view', run: (h) => { const t = getActiveTab(h); if (t) h.tabDispatch({ type: 'TOGGLE_MODE', payload: { tabId: t.id } }) } },
    // No standalone "properties" editing API to script against outside the panel UI.
    { id: 'markdown:add-alias', name: 'Add alias', run: (h) => addAliasProperty(h) },
    { id: 'markdown:add-metadata-property', name: 'Add file property', run: (h) => addMetadataProperty(h) },
    { id: 'markdown:clear-metadata-properties', name: 'Clear file properties', run: (h) => clearMetadataProperties(h) },

    // ── Side panels ──
    { id: 'outline:open', name: 'Outline: Show outline', run: (h) => setPanelView(h, 'outline') },
    { id: 'outline:open-for-current', name: 'Outline: Open outline of the current file', run: (h) => setPanelView(h, 'outline') },
    { id: 'backlink:open', name: 'Backlinks: Show backlinks', run: (h) => setPanelView(h, 'links') },
    { id: 'backlink:open-backlinks', name: 'Backlinks: Open backlinks for the current note', run: (h) => setPanelView(h, 'links') },
    { id: 'backlink:toggle-backlinks-in-document', name: 'Backlinks: Toggle backlinks in document', run: (h) => setPanelView(h, 'links') },
    { id: 'outgoing-links:open', name: 'Outgoing links: Show outgoing links', run: (h) => setPanelView(h, 'links') },
    { id: 'outgoing-links:open-for-current', name: 'Outgoing links: Open outgoing links for the current file', run: (h) => setPanelView(h, 'links') },
    { id: 'tag-pane:open', name: 'Tags view: Show tags', run: (h) => setPanelView(h, 'tags') },
    { id: 'bookmarks:open', name: 'Bookmarks: Show bookmarks', run: (h) => setPanelView(h, 'favorites') },
    { id: 'properties:open', name: 'Properties view: Show all properties', run: (h) => setPanelView(h, 'properties') },
    { id: 'properties:open-local', name: 'Properties view: Show file properties', run: (h) => setPanelView(h, 'properties') },
    { id: 'bookmarks:bookmark-current-view', name: 'Bookmarks: Bookmark...', run: (h) => { const t = getActiveTab(h); if (t && h.vaultId) favoritesStore.add(h.vaultId, t.filePath) } },
    { id: 'bookmarks:unbookmark-current-view', name: 'Bookmarks: Remove bookmark for the current file', run: (h) => { const t = getActiveTab(h); if (t && h.vaultId) favoritesStore.remove(h.vaultId, t.filePath) } },
    { id: 'file-recovery:open', name: 'File recovery: Open local history', run: (h) => { const t = getActiveTab(h); if (t) window.dispatchEvent(new CustomEvent('slatebase:open-file-recovery', { detail: { vaultId: t.vaultId, filePath: t.filePath } })) } },
    // "Open in default app" / "show in system explorer" are desktop-only
    // concepts that cannot exist for a file stored on a remote server.
    { id: 'footnotes:open', name: 'Show footnotes', run: showFootnotes },
    { id: 'note-composer:extract-heading', name: 'Note composer: Extract this heading...', run: (h) => { void extractHeadingToFile(h) } },
    { id: 'note-composer:merge-file', name: 'Note composer: Merge current file with another file...', run: (h) => { void mergeActiveFileInto(h) } },
    { id: 'note-composer:split-file', name: 'Note composer: Extract current selection...', run: (h) => { void splitFileFromSelection(h) } },
    // bases:new-file is registered with the canvas commands above.
    { id: 'bases:add-item', name: 'Bases: Add item', run: async () => {
      const controller = getActiveBasesController()
      if (!controller) { showToast('error', 'Keine Base geöffnet'); return }
      const path = await controller.addItem()
      if (path) showToast('success', 'Neue Notiz angelegt')
      else showToast('error', 'Notiz konnte nicht angelegt werden')
    } },
    { id: 'bases:insert', name: 'Bases: Insert new base', editor: true, run: (h, editor) => {
      if (!h.basesEnabled) { showToast('info', 'Bases ist nicht aktiviert — ein Administrator kann es unter Feature-Toggles einschalten'); return }
      insertInlineBase(editor)
    } },
    {
      id: 'bases:add-view',
      name: 'Bases: Add view',
      run: () => { if (!getActiveBasesController()?.addView()) showToast('error', 'Keine bearbeitbare Base geöffnet') },
    },
    {
      id: 'bases:change-view',
      name: 'Bases: Change view',
      run: () => {
        const controller = getActiveBasesController()
        if (!controller) showToast('info', translateNow('basesUi.noBaseOpen'))
        else if (!controller.nextView()) showToast('info', translateNow('basesUi.onlyOneView'))
      },
    },
    {
      id: 'bases:copy-table',
      name: 'Bases: Copy table to clipboard',
      run: async () => {
        const controller = getActiveBasesController()
        if (!controller) showToast('error', translateNow('basesUi.noBaseOpen'))
        else if (await controller.copyTable()) showToast('success', translateNow('basesUi.tableCopied'))
        else showToast('error', translateNow('basesUi.tableCopyFailed'))
      },
    },
    {
      id: 'bases:export-csv',
      name: 'Bases: Export table as CSV',
      run: () => {
        const controller = getActiveBasesController()
        if (!controller) showToast('error', translateNow('basesUi.noBaseOpen'))
        else if (controller.exportCsv()) showToast('success', translateNow('basesUi.tableExported'))
        else showToast('error', translateNow('basesUi.tableExportFailed'))
      },
    },
    { id: 'open-with-default-app:open', name: 'Open in default app', run: openActiveFileRaw },
    { id: 'open-with-default-app:show', name: 'Show in system explorer', run: revealActiveFile },
    { id: 'switcher:open', name: 'Quick switcher: Open quick switcher', run: (h) => h.onOpenQuickSwitcher() },
    { id: 'bookmarks:bookmark-all-tabs', name: 'Bookmarks: Bookmark all tabs...', run: bookmarkAllTabs },
    { id: 'bookmarks:bookmark-current-heading', name: 'Bookmarks: Bookmark heading under cursor...', run: bookmarkCurrentHeading },
    { id: 'bookmarks:bookmark-current-search', name: 'Bookmarks: Bookmark current search...', run: bookmarkCurrentSearch },
    { id: 'bookmarks:bookmark-current-section', name: 'Bookmarks: Bookmark block under cursor...', run: bookmarkCurrentBlock },

    // ── Search / command palette — real, via the same window events the app itself uses ──
    { id: 'global-search:open', name: 'Search: Search in all files', run: () => window.dispatchEvent(new CustomEvent('slatebase:open-search')) },
    { id: 'command-palette:open', name: 'Command palette: Open command palette', run: () => window.dispatchEvent(new CustomEvent('slatebase:open-command-palette')) },

    // ── editor:* commands needing app context (not just IEditor) ──
    { id: 'editor:save-file', name: 'Save current file', editor: true, run: (h) => { const t = getActiveTab(h); if (t && h.vaultId) void saveTab(h.tabDispatch, h.apiClient, h.vaultId, t.filePath, t.editBuffer ?? t.content) } },
    { id: 'editor:toggle-source', name: 'Toggle Live Preview/Source mode', editor: true, run: (h) => { const t = getActiveTab(h); if (t) h.tabDispatch({ type: 'SET_MODE', payload: { tabId: t.id, mode: t.mode === 'source' ? 'live-preview' : t.mode === 'live-preview' ? 'source' : t.lastEditMode } }) } },
    { id: 'editor:toggle-line-numbers', name: 'Toggle line numbers', editor: true, run: () => window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action: 'toggleLineNumbers' } })) },
    { id: 'editor:follow-link', name: 'Follow link under cursor', editor: true, run: followLink },
    { id: 'editor:open-link-in-new-leaf', name: 'Open link under cursor in new tab', editor: true, run: followLink },
    { id: 'editor:open-link-in-new-split', name: 'Open link under cursor to the right', editor: true, run: followLink },
    { id: 'editor:open-link-in-new-window', name: 'Open link under cursor in new window', editor: true, run: followLink },
    { id: 'editor:open-search', name: 'Search current file', editor: true, run: () => { const view = getActiveEditorView(); if (view) openSearchPanel(view) } },
    { id: 'editor:open-search-replace', name: 'Search & replace in current file', editor: true, run: () => { const view = getActiveEditorView(); if (view) openSearchPanel(view) } },
    { id: 'insert-current-date', name: 'Templates: Insert current date', editor: true, run: (_h, editor) => insertCurrentDate(editor) },
    { id: 'insert-current-time', name: 'Templates: Insert current time', editor: true, run: (_h, editor) => insertCurrentTime(editor) },
  ]

  for (let i = 1; i <= 8; i++) {
    specs.push({ id: `workspace:goto-tab-${i}`, name: `Go to tab #${i}`, run: (h) => activateTabByIndex(h, i - 1) })
  }

  return specs
}

/**
 * Register every core command that isn't a pure `editor:*` text operation
 * (see `registerCoreEditorCommands` in `core-commands.ts` for those).
 *
 * `getHandlers` is called at EXECUTION time, not registration time — pass a
 * function backed by a ref (not a snapshot object) so commands always act on
 * current tab/vault/panel state. Safe to call once; re-registering is only
 * needed if the registry itself changes.
 */
export function registerCoreAppCommands(registry: ICommandRegistry, getHandlers: () => CoreAppCommandHandlers, locale: Locale): void {
  for (const spec of buildSpecs()) {
    const { pluginId, id } = splitId(spec.id)
    const name = translateCoreCommandName(spec.id, locale, spec.name)
    const hotkeys = defaultHotkeysFor(spec.id)
    if (spec.unsupported) {
      // Registered so `executeCommandById()` still resolves it, but saying so
      // beats a menu entry that swallows every click without a word.
      const message = unsupportedCommandMessage(name, spec.unsupported, locale)
      registry.addCommand(pluginId, { id, name, callback: () => { showToast('info', message) }, hotkeys })
    } else if (spec.editor) {
      registry.addCommand(pluginId, { id, name, editorCallback: (editor) => { void spec.run(getHandlers(), editor) }, hotkeys })
    } else {
      registry.addCommand(pluginId, { id, name, callback: () => { void spec.run(getHandlers(), null as unknown as IEditor) }, hotkeys })
    }
  }
}
