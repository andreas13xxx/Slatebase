import { updateCompanionSettings } from '../hooks/useCompanionSettings'
import { dateOfDayNote, todayLocal } from './timeline/timelineTab'
import { openTimelineDay } from './timeline/openTimelineDay'
import { notifyCompanion } from '../companion/companionBridge'
import { getVaultSettings } from '../state/vaultSettingsStore'
import { useState, useEffect, useLayoutEffect, useCallback, useRef, type Dispatch } from 'react'
import { EXPLORER_SORT_ORDERS } from '@slatebase/shared-contracts'
import { changeExplorerSortOrder, getExplorerSortLabels } from './file-explorer/explorer-sort-menu'
import { CommandPalette } from './CommandPalette'
import { usePluginContext } from '../plugins/compat/plugin-context'
import { setSidedockController } from '../plugins/compat/sidedock-bridge'
import { useFeatureContext } from '../state/featureContext'
import { openPublicShareDialog } from '../public-share/publicShareEvents'
import { useTabContext } from '../state/tabContext'
import { usePaneTree } from '../state/paneTreeContext'
import { generatePaneId, serializePaneTree, rehydratePaneTree } from '../state/paneTreeState'
import { splitActivePane, focusPaneInDirection, toggleStackedTabs } from './panes/pane-commands'
import type { FocusDirection } from './panes/pane-focus-direction'
import { useAppContext, loadVaults, selectVault } from '../state/index'
import { findHelpVault, helpVaultLanguage, HELP_START_NOTES } from '../state/helpVault'
import { useAuthContext } from '../state/authContext'
import { useNavigationHistory } from '../state/navigationHistoryContext'
import { openTab } from '../state/tabActions'
import { createUniqueNote } from '../state/uniqueNoteService'
import { onOpenInSplit } from '../state/openInSplitBridge'
import type { TabAction } from '../state/tabState'
import { TemplateSelector } from './TemplateSelector'
import { QuickSwitcher } from './QuickSwitcher'
import { WebViewerPrompt } from './WebViewerPrompt'
import { WorkspacesModal } from './WorkspacesModal'
import {
  buildWorkspace, saveWorkspace, getWorkspaces, findWorkspace,
  renameWorkspace, deleteWorkspace, onWorkspacesChange, workspaceSaveProblem,
} from '../state/workspacesStore'
import { fetchPaneTreeContent } from '../state/paneTreeRestore'
import { loadPanelLayout, savePanelLayout } from './side-panel/utils/persistence'
import { ReleaseNotesModal } from './ReleaseNotesModal'
import { DebugInfoModal } from './DebugInfoModal'
import { SlidesPresentation } from './SlidesPresentation'
import { matchesShortcut } from '../state/keybindingsStore'
import { useTranslation } from '../i18n'
import { buildSettingsNavCommands } from './settingsNavCommands'
import { showToast } from './ToastNotification'
import { extractErrorMessage } from '../utils/error'
import type { Command } from '../plugins/compat/command-registry'
import type { IApiClient } from '../api'
import type { SettingsCategory, SettingsSection } from '../state/settingsState'
import { useLeftPanelContext, useRightPanelContext } from '../state/panelContext'
import { useSearchContext } from '../state/searchContext'
import { registerCoreAppCommands, type CoreAppCommandHandlers, type NavigablePage } from '../plugins/compat/core-commands-app'
import { collectFilesSorted } from '../plugins/link-resolver'
import { getActiveEditorView } from '../editor/plugin-extensions'
import { getDictationController } from '../editor/dictation/dictation-controller'
import { getAudioRecorderController } from '../editor/audio-recorder/audio-recorder-controller'
import { getTranscriptionLanguage, getSaveAudioAttachment } from '../hooks/useTranscriptionLanguage'
import { useRegistryHotkeys } from '../hooks/useRegistryHotkeys'
import { toggleToolbarVisible } from '../state/toolbarStore'
import { togglePropertiesInDocument } from '../hooks/propertiesInDocument'
import { toggleShowInlineTitle } from '../hooks/useShowInlineTitle'
import { toggleShowUnsupportedFiles } from '../hooks/useShowUnsupportedFiles'
import { toggleAppConfigFlag } from '../hooks/appConfigToggle'
import { togglePinnedCommand, usePinnedCommands } from '../state/commandPaletteConfigStore'
import { toastFailure } from '../utils/reportFailure'

/**
 * Obsidian core-command IDs (from core-commands.ts / core-commands-app.ts) that do
 * exactly what an existing native `slatebase:*` command already does, mapped to the
 * ID of the native command that duplicates them. Those core commands stay registered
 * in the command registry — real community plugins still resolve them via
 * `executeCommandById()` — but are unconditionally hidden from the palette itself.
 *
 * This used to be conditional: hidden only while the native twin was actually
 * visible, falling back to showing the compat entry once the native command's own
 * gate (an open editor tab, a selected vault, ...) wasn't met — so e.g. "Fett
 * umschalten" wouldn't vanish outright just because no file was open. That fallback
 * turned out to be pointless rather than protective: whatever precondition hides
 * the native command is the *same* precondition the compat command's own callback
 * needs, so clicking the fallback is either a silent no-op (compat commands that
 * only run via `editorCallback`, which requires the same active-editor context the
 * native gate checks) or re-hits an identical guard inside the shared handler the
 * native command would have called anyway (e.g. `onCreateFile`'s own
 * `if (!state.selectedVaultId) return`). Either way nothing the user wants happens,
 * so there's nothing worth falling back to — hiding it unconditionally, same as the
 * native twin, is strictly less confusing.
 */
const DUPLICATE_OF_NATIVE_COMMAND = new Map<string, string>([
  ['app:open-settings', 'slatebase:open-settings'],
  ['app:toggle-left-sidebar', 'slatebase:toggle-sidebar'],
  ['app:toggle-right-sidebar', 'slatebase:toggle-right-panel'],
  ['app:open-vault', 'slatebase:navigate-my-vaults'],
  ['app:switch-vault', 'slatebase:navigate-my-vaults'],
  ['app:open-another-vault', 'slatebase:navigate-my-vaults'],
  ['app:go-back', 'slatebase:navigate-back'],
  ['app:go-forward', 'slatebase:navigate-forward'],
  ['workspace:show-trash', 'slatebase:open-trash'],
  ['graph:open', 'slatebase:open-graph'],
  ['daily-notes', 'slatebase:daily-note'],
  ['insert-template', 'slatebase:insert-template'],
  ['random-note', 'slatebase:open-random-note'],
  ['unique-note:create-today', 'slatebase:create-unique-note'],
  ['zk-prefixer', 'slatebase:create-unique-note'],
  ['app:toggle-ribbon', 'slatebase:toggle-toolbar'],
  ['command-palette:open', 'slatebase:open-command-palette'],
  ['file-explorer:new-file', 'slatebase:create-file'],
  ['file-explorer:new-file-in-current-tab', 'slatebase:create-file'],
  ['file-explorer:new-file-in-new-pane', 'slatebase:create-file'],
  ['markdown:toggle-preview', 'slatebase:toggle-mode'],
  ['editor:toggle-source', 'slatebase:toggle-mode'],
  ['global-search:open', 'slatebase:open-search'],
  ['switcher:open', 'slatebase:open-quick-switcher'],
  ['app:open-file', 'slatebase:open-quick-switcher'],
  ['editor:toggle-line-numbers', 'slatebase:editor-toggle-line-numbers'],
  ['editor:set-heading-1', 'slatebase:editor-heading1'],
  ['editor:set-heading-2', 'slatebase:editor-heading2'],
  ['editor:set-heading-3', 'slatebase:editor-heading3'],
  ['editor:toggle-bold', 'slatebase:editor-bold'],
  ['editor:toggle-italics', 'slatebase:editor-italic'],
  ['editor:toggle-strikethrough', 'slatebase:editor-strikethrough'],
  ['editor:toggle-code', 'slatebase:editor-code'],
  ['editor:insert-link', 'slatebase:editor-link'],
  ['editor:toggle-bullet-list', 'slatebase:editor-bullet-list'],
  ['editor:toggle-numbered-list', 'slatebase:editor-numbered-list'],
  ['editor:toggle-blockquote', 'slatebase:editor-quote'],
  ['editor:insert-horizontal-rule', 'slatebase:editor-horizontal-rule'],
  ['editor:insert-table', 'slatebase:editor-table'],
  ['editor:attach-file', 'slatebase:attach-file'],
  ['editor:fold-all', 'slatebase:editor-fold-all'],
  ['editor:fold-less', 'slatebase:editor-fold-less'],
  ['editor:fold-more', 'slatebase:editor-fold-more'],
  ['editor:toggle-fold', 'slatebase:editor-toggle-fold'],
  ['editor:toggle-fold-properties', 'slatebase:editor-toggle-fold-properties'],
  ['editor:unfold-all', 'slatebase:editor-unfold-all'],
  ['note-composer:extract-heading', 'slatebase:note-composer-extract-heading'],
  ['note-composer:merge-file', 'slatebase:note-composer-merge-file'],
  ['note-composer:split-file', 'slatebase:note-composer-split-file'],
  ['outline:open', 'slatebase:open-outline'],
  ['backlink:open', 'slatebase:open-backlinks'],
  ['tag-pane:open', 'slatebase:open-tags'],
  ['bookmarks:open', 'slatebase:open-bookmarks'],
  ['canvas:new-file', 'slatebase:canvas-new'],
  ['canvas:jump-to-group', 'slatebase:canvas-jump-to-group'],
  ['canvas:export-as-image', 'slatebase:canvas-export-image'],
  ['canvas:convert-to-file', 'slatebase:canvas-convert-to-file'],
])

/**
 * Props passed from AppContent to supply app-level action callbacks.
 */
export interface CommandPaletteContainerProps {
  onNavigate: (page: NavigablePage) => void
  onCreateVault: () => void
  onCreateFile: () => void
  onCreateFolder: () => void
  onCreateCanvas: () => void
  onCreateBase: () => void
  onImportFile: () => void
  onImportFolder: () => void
  onExportVault: () => void
  onOpenGraph: () => void
  onOpenActivity: () => void
  onOpenMail: () => void
  onOpenCalendar: () => void
  onOpenOwnTracksPlaces: () => void
  onOpenWhatsApp: () => void
  onOpenLocalGraph: (filePath: string) => void
  onDailyNote: () => void
  onDailyNoteOffset: (offsetDays: number) => void
  showSidebar: boolean
  showRightPanel: boolean
  onToggleSidebar: () => void
  onToggleRightPanel: () => void
  onOpenSettings: (nav?: { category: SettingsCategory; section: SettingsSection }) => void
  onLogout: () => void
  onToggleTheme: () => void
}

/**
 * CommandPaletteContainer — Renders the CommandPalette modal overlay and registers
 * the Ctrl+P / Cmd+P keyboard shortcut for opening it.
 *
 * Always renders (independent of obsidian-plugin-compat feature toggle).
 * Built-in commands are always available. Plugin commands are included
 * only when the obsidian-plugin-compat feature is enabled.
 *
 * This component is rendered at the root level of the authenticated app layout
 * so it overlays everything when opened.
 */
export function CommandPaletteContainer({
  onNavigate,
  onCreateVault,
  onCreateFile,
  onCreateFolder,
  onCreateCanvas,
  onCreateBase,
  onImportFile,
  onImportFolder,
  onExportVault,
  onOpenGraph,
  onOpenActivity,
  onOpenMail,
  onOpenCalendar,
  onOpenOwnTracksPlaces,
  onOpenWhatsApp,
  onOpenLocalGraph,
  onDailyNote,
  onDailyNoteOffset,
  showSidebar,
  showRightPanel,
  onToggleSidebar,
  onToggleRightPanel,
  onOpenSettings,
  onLogout,
  onToggleTheme,
}: CommandPaletteContainerProps) {
  const { commandRegistry } = usePluginContext()
  const pinnedCommandIds = usePinnedCommands()
  const { isEnabled } = useFeatureContext()
  const { tabState, tabDispatch } = useTabContext()
  const { paneTree, paneTreeDispatch } = usePaneTree()
  const { state, dispatch: appDispatch, apiClient } = useAppContext()
  const { authState, authDispatch } = useAuthContext()
  const { state: rightPanelState, dispatch: rightPanelDispatch } = useRightPanelContext()
  const { state: leftPanelState, dispatch: leftPanelDispatch } = useLeftPanelContext()
  const { state: searchState } = useSearchContext()
  const { goBack, goForward } = useNavigationHistory()
  const { t, locale } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const [templateSelectorOpen, setTemplateSelectorOpen] = useState(false)
  // 'create' opens the two-step "new note from template" flow, 'insert' drops
  // the template's text into the note that is already open.
  const [templateSelectorMode, setTemplateSelectorMode] = useState<'create' | 'insert'>('create')
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false)
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false)
  const [debugInfoOpen, setDebugInfoOpen] = useState(false)
  const [slides, setSlides] = useState<string | null>(null)
  const [webViewerPromptOpen, setWebViewerPromptOpen] = useState(false)
  const [workspacesModal, setWorkspacesModal] = useState<{ open: boolean; mode: 'save' | 'load' }>({ open: false, mode: 'load' })
  // The saved layouts are the vault's workspaces.json: they change when it is read, written or changed elsewhere
  const [, setWorkspacesVersion] = useState(0)
  useEffect(() => onWorkspacesChange(() => setWorkspacesVersion((v) => v + 1)), [])

  /** Opens the template picker in "create a new note" mode. */
  const openTemplateSelector = useCallback(() => {
    setTemplateSelectorMode('create')
    setTemplateSelectorOpen(true)
  }, [])

  /**
   * Opens the template picker in "insert into the open note" mode.
   * Refuses early when there is no editor to insert into, so the user gets a
   * reason instead of a picker that silently does nothing on selection.
   */
  const openTemplateInserter = useCallback(() => {
    if (!state.selectedVaultId) return
    if (!getActiveEditorView()) {
      showToast('info', t('commonUi.c_noNoteInEdit'))
      return
    }
    setTemplateSelectorMode('insert')
    setTemplateSelectorOpen(true)
  }, [state.selectedVaultId])

  /**
   * Starts/stops a dictation session. The controller owns the recording state
   * machine; here we just hand it the current vault, client, and the per-vault
   * language / save-audio preference (read from the module-level getters, not
   * React state, so the callback identity stays stable).
   */
  const toggleDictation = useCallback(() => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) return
    void getDictationController().toggle({
      apiClient,
      vaultId,
      language: getTranscriptionLanguage(),
      saveAudio: getSaveAudioAttachment(),
    })
  }, [state.selectedVaultId, apiClient])

  /** Starts an audio recording into the current vault (`audio-recorder:start`). */
  const startAudioRecording = useCallback(() => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) {
      showToast('info', t('audioRecorder.noVault'))
      return
    }
    void getAudioRecorderController().start({ apiClient, vaultId })
  }, [state.selectedVaultId, apiClient])

  /** Ends the running audio recording and saves it (`audio-recorder:stop`). */
  const stopAudioRecording = useCallback(() => {
    void getAudioRecorderController().stop()
  }, [])

  /** Inserts the chosen template's text at the cursor of the active editor. */
  const handleTemplateContentInsert = useCallback((content: string) => {
    const view = getActiveEditorView()
    if (!view) {
      showToast('error', t('commonUi.c_noNoteInEdit'))
      return
    }
    // A plain document change — the editor's updateListener picks it up and
    // marks the tab unsaved, so autosave handles persistence as with typing.
    view.dispatch(view.state.replaceSelection(content))
    view.focus()
  }, [])

  /**
   * Opens a random markdown note from the current vault.
   *
   * The note that is already open is excluded, so repeated invocations always
   * move somewhere — unless it is the vault's only note, in which case
   * excluding it would leave nothing to open.
   */
  const openRandomNote = useCallback(() => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) return
    const tree = state.vaultTrees[vaultId] ?? state.directoryTree
    if (!tree) return

    const notes = collectFilesSorted(tree).filter((f) => f.name.toLowerCase().endsWith('.md'))
    if (notes.length === 0) {
      showToast('info', 'Keine Notizen in diesem Vault.')
      return
    }
    const activePath = tabState.tabs.find((t) => t.id === tabState.activeTabId)?.filePath
    const candidates = notes.length > 1 ? notes.filter((f) => f.path !== activePath) : notes
    const pick = candidates[Math.floor(Math.random() * candidates.length)]
    if (!pick) return

    void openTab(tabDispatch, appDispatch, apiClient, vaultId, pick.path, pick.name)
  }, [state.selectedVaultId, state.vaultTrees, state.directoryTree, apiClient, tabState, tabDispatch, appDispatch])

  /**
   * Creates a new unique note (timestamp-prefixed name `YYYYMMDDHHmmss`) in the
   * vault's configured unique-note folder and opens it. Refreshes the tree so
   * the new file shows in the explorer, mirroring the Quick Switcher's create
   * flow.
   */
  const createUniqueNoteCmd = useCallback(() => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) return
    void (async () => {
      try {
        const path = await createUniqueNote(apiClient, vaultId)
        const tree = await apiClient.fetchVaultTree(vaultId)
        appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree } })
        const name = path.split('/').pop() ?? path
        void openTab(tabDispatch, appDispatch, apiClient, vaultId, path, name)
      } catch (err) {
        showToast('error', extractErrorMessage(err, 'Die eindeutige Notiz konnte nicht erstellt werden.'))
      }
    })()
  }, [state.selectedVaultId, apiClient, appDispatch, tabDispatch])

  /**
   * Opens a web-viewer tab for a confirmed http(s) URL. The URL lives in the
   * tab's virtual path (`__webview::<url>`); the host becomes the tab title.
   */
  const openWebViewerTab = useCallback((url: string) => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) return
    let title = url
    try {
      title = new URL(url).hostname
    } catch {
      // Keep the raw string if the URL does not parse (already validated upstream).
    }
    // A web-viewer tab is a sentinel (virtual) tab like the graph tab — dispatch
    // OPEN_TAB directly rather than via openTab(), which would try to fetch file
    // content for the `__webview::` path.
    tabDispatch({ type: 'OPEN_TAB', payload: { vaultId, filePath: `__webview::${url}`, fileName: title, icon: 'globe' } })
  }, [state.selectedVaultId, apiClient, tabDispatch])

  // ── Workspaces (named layouts) ─────────────────────────────────────────────
  // A workspace captures the live pane tree + both panel layouts. On apply, the
  // active editor unmounts when REPLACE_PANE_TREE swaps the tree, which triggers
  // EditMode's own flushPendingSave — so an open unsaved buffer is flushed by
  // the existing unmount path, no extra flush event needed.
  const saveWorkspaceToName = useCallback((name: string) => {
    const ws = buildWorkspace(
      name,
      serializePaneTree(paneTree),
      loadPanelLayout('sidebar'),
      loadPanelLayout('context'),
    )
    if (!saveWorkspace(ws)) {
      const problem = workspaceSaveProblem(ws)
      showToast('error', problem === 'limit' ? t('workspaces.limitReached') : problem === 'invalid-name' ? t('workspaces.invalidName') : t('workspaces.noVault'))
      return
    }
    showToast('success', t('workspaces.saved', { name: ws.name }))
  }, [paneTree, t])

  const applyWorkspaceByName = useCallback((name: string) => {
    const ws = findWorkspace(name)
    if (!ws || !apiClient) return
    const validVaultIds = new Set(state.vaults.map((v) => v.id))
    // Replace the whole layout, then fetch each restored tab's content (R5:
    // unresolvable tabs are skipped by the shared restore helper).
    const tree = rehydratePaneTree(ws.paneTree)
    paneTreeDispatch({ type: 'REPLACE_PANE_TREE', payload: { tree } })
    fetchPaneTreeContent(tree, paneTreeDispatch, apiClient, validVaultIds, () => true)
    // Restore the panel layouts the workspace captured.
    if (ws.sidebarPanel) savePanelLayout('sidebar', ws.sidebarPanel)
    if (ws.contextPanel) savePanelLayout('context', ws.contextPanel)
  }, [apiClient, state.vaults, paneTreeDispatch])

  const renameWorkspaceByName = useCallback((from: string, to: string) => {
    renameWorkspace(from, to)
  }, [])

  const deleteWorkspaceByName = useCallback((name: string) => {
    deleteWorkspace(name)
  }, [])

  /**
   * Shows the compact activity view in a side panel. It is not part of any
   * default panel layout, so it is added to the right panel on first use.
   */
  const openActivitySidebar = useCallback(() => {
    const has = (sections: typeof rightPanelState.sections) => sections.some((sec) => sec.viewIds.includes('activity'))
    const leftHas = has(leftPanelState.sections)
    if (leftHas) {
      const section = leftPanelState.sections.find((sec) => sec.viewIds.includes('activity'))
      if (section) leftPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: section.id, viewId: 'activity' })
      if (!showSidebar) onToggleSidebar()
      return
    }
    if (!has(rightPanelState.sections)) rightPanelDispatch({ type: 'ADD_VIEW', viewId: 'activity' })
    const target = rightPanelState.sections.find((sec) => sec.viewIds.includes('activity')) ?? rightPanelState.sections[0]
    if (target) rightPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: target.id, viewId: 'activity' })
    if (!showRightPanel) onToggleRightPanel()
  }, [leftPanelState.sections, rightPanelState.sections, leftPanelDispatch, rightPanelDispatch, showSidebar, onToggleSidebar, showRightPanel, onToggleRightPanel])

  // App rebuilds its handlers on every render; reading it through a ref keeps the window
  // listeners below from being re-registered each time.
  const onOpenMailRef = useRef(onOpenMail)
  useEffect(() => { onOpenMailRef.current = onOpenMail }, [onOpenMail])
  const onOpenCalendarRef = useRef(onOpenCalendar)
  useEffect(() => { onOpenCalendarRef.current = onOpenCalendar }, [onOpenCalendar])
  const onOpenOwnTracksPlacesRef = useRef(onOpenOwnTracksPlaces)
  useEffect(() => { onOpenOwnTracksPlacesRef.current = onOpenOwnTracksPlaces }, [onOpenOwnTracksPlaces])
  const onOpenWhatsAppRef = useRef(onOpenWhatsApp)
  useEffect(() => { onOpenWhatsAppRef.current = onOpenWhatsApp }, [onOpenWhatsApp])

  // ─── Custom events for the toolbar buttons ─────────────────────────────────
  // The toolbar buttons and the palette commands must do the same thing, so the
  // buttons dispatch these instead of carrying their own copies of the logic.
  useEffect(() => {
    function handleRandomNote() { openRandomNote() }
    function handleInsertTemplate() { openTemplateInserter() }
    function handleToggleDictation() { toggleDictation() }
    function handleCreateUniqueNote() { createUniqueNoteCmd() }
    function handleOpenActivitySidebar() { openActivitySidebar() }
    function handleOpenMail() { onOpenMailRef.current() }
    function handleOpenCalendar() { onOpenCalendarRef.current() }
    function handleOpenOwnTracksPlaces() { onOpenOwnTracksPlacesRef.current() }
    function handleOpenWhatsApp() { onOpenWhatsAppRef.current() }

    window.addEventListener('slatebase:open-random-note', handleRandomNote)
    window.addEventListener('slatebase:insert-template', handleInsertTemplate)
    window.addEventListener('slatebase:toggle-dictation', handleToggleDictation)
    window.addEventListener('slatebase:create-unique-note', handleCreateUniqueNote)
    window.addEventListener('slatebase:open-activity-sidebar', handleOpenActivitySidebar)
    window.addEventListener('slatebase:open-mail', handleOpenMail)
    window.addEventListener('slatebase:open-calendar', handleOpenCalendar)
    window.addEventListener('slatebase:open-owntracks-places', handleOpenOwnTracksPlaces)
    window.addEventListener('slatebase:open-whatsapp', handleOpenWhatsApp)
    return () => {
      window.removeEventListener('slatebase:open-random-note', handleRandomNote)
      window.removeEventListener('slatebase:insert-template', handleInsertTemplate)
      window.removeEventListener('slatebase:toggle-dictation', handleToggleDictation)
      window.removeEventListener('slatebase:create-unique-note', handleCreateUniqueNote)
      window.removeEventListener('slatebase:open-activity-sidebar', handleOpenActivitySidebar)
      window.removeEventListener('slatebase:open-mail', handleOpenMail)
      window.removeEventListener('slatebase:open-calendar', handleOpenCalendar)
      window.removeEventListener('slatebase:open-owntracks-places', handleOpenOwnTracksPlaces)
      window.removeEventListener('slatebase:open-whatsapp', handleOpenWhatsApp)
    }
  }, [openRandomNote, openTemplateInserter, toggleDictation, createUniqueNoteCmd, openActivitySidebar])

  // ─── Keyboard shortcuts for the toolbar-related commands ───────────────────
  // These ship without a default binding, so nothing fires until the user
  // assigns one in Einstellungen → Tastenkürzel (matchesShortcut returns false
  // for an unset shortcut). Registered here rather than in useGlobalShortcuts
  // because the handlers live in this component.
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if (matchesShortcut('slatebase:toggle-toolbar', e)) {
        e.preventDefault()
        toggleToolbarVisible()
      } else if (matchesShortcut('slatebase:open-random-note', e)) {
        e.preventDefault()
        openRandomNote()
      } else if (matchesShortcut('slatebase:insert-template', e)) {
        e.preventDefault()
        openTemplateInserter()
      } else if (matchesShortcut('slatebase:create-unique-note', e)) {
        e.preventDefault()
        createUniqueNoteCmd()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [openRandomNote, openTemplateInserter, createUniqueNoteCmd])

  // ─── Core command registration (Obsidian's workspace:*/app:*/theme:*/... commands) ──
  // Registered once; commands read fresh state via this ref instead of stale closures
  // (same ref-indirection idiom EditMode.tsx uses for onSave — see its onSaveRef).
  const coreHandlersRef = useRef<CoreAppCommandHandlers>(null as unknown as CoreAppCommandHandlers)
  const coreHandlers: CoreAppCommandHandlers = {
    vaultId: state.selectedVaultId,
    vaultName: state.vaults.find((v) => v.id === state.selectedVaultId)?.name ?? '',
    directoryTree: (state.selectedVaultId ? state.vaultTrees[state.selectedVaultId] : null) ?? state.directoryTree,
    // App.tsx always provides a real ApiClient to AppProvider; the context type
    // is nullable only to give tests a no-client default.
    apiClient: apiClient as IApiClient,
    tabState,
    tabDispatch,
    appDispatch,
    authState,
    authDispatch,
    showSidebar,
    showRightPanel,
    rightPanelSections: rightPanelState.sections,
    rightPanelDispatch,
    leftPanelSections: leftPanelState.sections,
    leftPanelDispatch,
    onToggleSidebar,
    onToggleRightPanel,
    onOpenSettings,
    onNavigate,
    onCreateFile,
    onCreateFolder,
    onCreateCanvas,
    onCreateBase,
    onOpenGraph,
    onOpenLocalGraph,
    onDailyNote,
    onDailyNoteOffset,
    onCreateWelcomeVault: () => { void handleCreateWelcomeVault() },
    onOpenHelp: () => { void handleOpenHelp() },
    onOpenTemplateSelector: openTemplateSelector,
    onInsertTemplate: openTemplateInserter,
    onOpenRandomNote: openRandomNote,
    onCreateUniqueNote: createUniqueNoteCmd,
    onOpenWebViewer: () => setWebViewerPromptOpen(true),
    onStartAudioRecording: startAudioRecording,
    onStopAudioRecording: stopAudioRecording,
    onSaveWorkspace: () => setWorkspacesModal({ open: true, mode: 'save' }),
    onLoadWorkspace: () => setWorkspacesModal({ open: true, mode: 'load' }),
    onToggleToolbar: toggleToolbarVisible,
    onOpenReleaseNotes: () => setReleaseNotesOpen(true),
    onOpenDebugInfo: () => setDebugInfoOpen(true),
    onStartSlides: () => {
      const tab = tabState.tabs.find((t) => t.id === tabState.activeTabId)
      if (!tab || tab.isBinary || tab.filePath.startsWith('__') || !tab.fileName.toLowerCase().endsWith('.md')) return
      setSlides(tab.id)
    },
    onNavigateBack: goBack,
    onNavigateForward: goForward,
    onOpenQuickSwitcher: () => { if (state.selectedVaultId) setQuickSwitcherOpen(true) },
    onSplitPane: (direction) => {
      // With no active tab there is nothing to show in the new pane, so skip.
      if (!splitActivePane(paneTree, paneTreeDispatch, direction)) showToast('info', t('splitPanes.noActiveTab'))
    },
    onFocusPaneDirection: (direction: FocusDirection) => focusPaneInDirection(paneTree, paneTreeDispatch, direction),
    onToggleStackedTabs: () => toggleStackedTabs(paneTree, paneTreeDispatch),
    searchQuery: searchState.query,
    searchCaseSensitive: searchState.caseSensitive,
    searchRegex: searchState.regex,
    basesEnabled: isEnabled('bases'),
  }
  // Hand the current handlers to the ref before any passive effect or event reads them.
  useLayoutEffect(() => {
    coreHandlersRef.current = coreHandlers
  })

  useEffect(() => {
    registerCoreAppCommands(commandRegistry, () => coreHandlersRef.current, locale)
  }, [commandRegistry, locale])

  // Plugins read and flip the side panels through `workspace.leftSplit`/`rightSplit`;
  // the handlers ref always holds the current visibility and toggles.
  useEffect(() => {
    setSidedockController({
      isCollapsed: (side) => !(side === 'left' ? coreHandlersRef.current.showSidebar : coreHandlersRef.current.showRightPanel),
      toggle: (side) => {
        if (side === 'left') coreHandlersRef.current.onToggleSidebar()
        else coreHandlersRef.current.onToggleRightPanel()
      },
    })
    return () => setSidedockController(null)
  }, [])
  // ─── Open-in-split bridge (Ctrl/Cmd+Alt+click from any open surface) ─────────
  // A ref keeps the latest pane tree + wiring without re-subscribing on every
  // render; the subscription itself is mounted once.
  const openInSplitRef = useRef<(vaultId: string, filePath: string, fileName: string) => void>(() => {})
  const openInSplit = (vaultId: string, filePath: string, fileName: string): void => {
    if (!apiClient) return
    // Split the active pane into a fresh EMPTY pane, then open the file into
    // THAT pane by reusing openTab with a PANE-SCOPED dispatch adapter. We
    // can't reuse the active-pane `tabDispatch` here: its closure still targets
    // the OLD active pane within this synchronous tick (it only re-binds to the
    // new pane on the next render). The adapter below retargets openTab's own
    // dispatches at the new pane, so open-in-split and a normal open share one
    // implementation (recent-files, error normalisation, every TAB_* step).
    const newPaneId = generatePaneId()
    paneTreeDispatch({ type: 'SPLIT_PANE', payload: { paneId: paneTree.activePaneId, direction: 'horizontal', newPaneId } })
    // Route openTab's TabActions to the new pane. If the user closes that pane
    // before the content load resolves, the paneTreeReducer's PANE_TAB_ACTION
    // no-ops a missing pane (findPane guard), so a late dispatch is harmless.
    const paneDispatch: Dispatch<TabAction> = (action) =>
      paneTreeDispatch({ type: 'PANE_TAB_ACTION', payload: { paneId: newPaneId, action } })
    void openTab(paneDispatch, appDispatch, apiClient, vaultId, filePath, fileName)
  }
  useLayoutEffect(() => {
    openInSplitRef.current = openInSplit
  })
  useEffect(() => {
    return onOpenInSplit((req) => openInSplitRef.current(req.vaultId, req.filePath, req.fileName))
  }, [])

  const pluginCompatEnabled = isEnabled('obsidian-plugin-compat')
  const isAdmin = authState.user?.role === 'admin'
  const hasVault = state.selectedVaultId !== null
  const selectedVault = state.vaults.find((v) => v.id === state.selectedVaultId) ?? null
  const hasWriteAccess = selectedVault?.permission === 'owner' || selectedVault?.permission === 'write'

  // ─── Keyboard shortcut: Command Palette (default: Ctrl+P / Cmd+P) ────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if (matchesShortcut('slatebase:open-command-palette', e)) {
        e.preventDefault()
        setIsOpen(true)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  // Also listen to the legacy custom event (for plugin-compat backward compat)
  useEffect(() => {
    function handleOpen() {
      setIsOpen(true)
    }

    window.addEventListener('slatebase:open-command-palette', handleOpen)
    return () => {
      window.removeEventListener('slatebase:open-command-palette', handleOpen)
    }
  }, [])

  // "Reveal in property list" (property menu): open the "All properties" view. The view itself
  // reads the waiting key from `propertyRevealBridge` once it is mounted.
  useEffect(() => {
    function handleRevealProperty() {
      commandRegistry.executeCommand('properties:open')
    }
    window.addEventListener('slatebase:reveal-property', handleRevealProperty)
    return () => {
      window.removeEventListener('slatebase:reveal-property', handleRevealProperty)
    }
  }, [commandRegistry])

  const handleClose = useCallback(() => {
    setIsOpen(false)
  }, [])

  // ─── Keyboard shortcut: Quick Switcher (default: Ctrl+O / Cmd+O) ─────────────
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent): void {
      if (matchesShortcut('slatebase:open-quick-switcher', e)) {
        e.preventDefault()
        if (state.selectedVaultId) setQuickSwitcherOpen(true)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [state.selectedVaultId])

  // Also listen to the custom event (dispatched by the "Schnellwechsler öffnen" command)
  useEffect(() => {
    function handleOpen() {
      if (state.selectedVaultId) setQuickSwitcherOpen(true)
    }

    window.addEventListener('slatebase:open-quick-switcher', handleOpen)
    return () => {
      window.removeEventListener('slatebase:open-quick-switcher', handleOpen)
    }
  }, [state.selectedVaultId])

  // ─── Keyboard shortcut: Next/previous tab (default: Ctrl+Shift+] / Ctrl+Shift+[) ───
  // Ctrl+Tab / Ctrl+Shift+Tab were the original defaults but browsers intercept
  // them at the chrome level for their own tab switching before JS ever sees the
  // event — preventDefault() can't stop that. Bracket keys aren't reserved.
  // Registered here rather than in useGlobalShortcuts.ts because it needs
  // `commandRegistry` from usePluginContext() (see above) — PluginProvider is
  // mounted inside AppContent's own render tree, not above it, so a hook called
  // at the top of AppContent can't reach it. Delegates to the existing
  // workspace:next-tab/previous-tab core commands so the wrap-around logic in
  // activateTabByOffset() (core-commands-app.ts) lives in one place (Requirement 3.1).
  useEffect(() => {
    function handleTabCycleShortcut(e: KeyboardEvent): void {
      if (matchesShortcut('slatebase:next-tab', e)) {
        e.preventDefault()
        commandRegistry.executeCommand('workspace:next-tab')
      } else if (matchesShortcut('slatebase:previous-tab', e)) {
        e.preventDefault()
        commandRegistry.executeCommand('workspace:previous-tab')
      }
    }

    window.addEventListener('keydown', handleTabCycleShortcut)
    return () => window.removeEventListener('keydown', handleTabCycleShortcut)
  }, [commandRegistry])

  // Every other registry command (Obsidian's core commands, plugins') runs from the shortcut the
  // vault's hotkeys.json gives it. Registered after the handlers above, which take their keys first.
  useRegistryHotkeys(commandRegistry, pluginCompatEnabled)

  const handleQuickSwitcherClose = useCallback(() => {
    setQuickSwitcherOpen(false)
  }, [])

  /** Creates a welcome/tutorial vault via the API, shows toast, refreshes vault list. */
  async function handleCreateWelcomeVault(): Promise<void> {
    if (!apiClient) return
    try {
      const result = await apiClient.createWelcomeVault()
      showToast('success', t('profile.welcomeVaultCreated', { name: result.vaultName }))
      await loadVaults(appDispatch, apiClient)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('profile.welcomeVaultError')))
    }
  }

  /** `app:open-help`: open the welcome vault's start note, creating the vault when there is none. */
  async function handleOpenHelp(): Promise<void> {
    if (!apiClient) return
    let target = findHelpVault(state.vaults, locale === 'de' ? 'de' : 'en')
    if (!target) {
      try {
        const result = await apiClient.createWelcomeVault()
        showToast('success', t('profile.welcomeVaultCreated', { name: result.vaultName }))
        await loadVaults(appDispatch, apiClient)
        target = { vault: { id: result.vaultId, name: result.vaultName }, language: helpVaultLanguage(result.vaultName) ?? (locale === 'de' ? 'de' : 'en') }
      } catch (err: unknown) {
        showToast('error', extractErrorMessage(err, t('profile.welcomeVaultError')))
        return
      }
    }
    const vaultId = target.vault.id
    const startNote = HELP_START_NOTES[target.language]
    if (vaultId !== state.selectedVaultId) await selectVault(appDispatch, apiClient, vaultId)
    await openTab(tabDispatch, appDispatch, apiClient, vaultId, startNote, startNote)
  }

  /** Handle template file creation — open in tab and refresh tree. */
  const handleTemplateFileCreated = useCallback((filePath: string, fileName: string) => {
    const vaultId = state.selectedVaultId
    if (!vaultId || !apiClient) return
    openTab(tabDispatch, appDispatch, apiClient, vaultId, filePath, fileName.endsWith('.md') ? fileName : `${fileName}.md`)
    // Refresh file tree
    apiClient.fetchVaultTree(vaultId).then(
      (tree) => appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree } }),
      () => { /* ignore */ }
    )
  }, [state.selectedVaultId, apiClient, tabDispatch, appDispatch])

  /**
   * Builds the list of built-in commands based on current app state.
   * Commands are conditionally included depending on vault selection, permissions, etc.
   */
  function buildBuiltinCommands(): Command[] {
    const commands: Command[] = []

    // Determine if there's an active tab in edit mode (for editor commands)
    const activeTab = tabState.tabs.find((t) => t.id === tabState.activeTabId)
    const isEditing = activeTab !== undefined && activeTab.mode !== 'reading' && !activeTab.isBinary && activeTab.filePath !== '__graph__' && !activeTab.filePath.startsWith('__webview::')
    const isCanvasActive = activeTab !== undefined && activeTab.fileName.endsWith('.canvas')

    // ── Navigation ──────────────────────────────────────────────────────────

    commands.push({
      id: 'slatebase:open-settings',
      name: t('commonUi.c_cmd_00'),
      callback: onOpenSettings,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:toggle-theme',
      name: t('commonUi.c_cmd_01'),
      callback: onToggleTheme,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:toggle-sidebar',
      name: t('commonUi.c_cmd_02'),
      callback: onToggleSidebar,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:toggle-right-panel',
      name: t('commonUi.c_cmd_03'),
      callback: onToggleRightPanel,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:toggle-toolbar',
      name: t('commonUi.c_cmd_04'),
      callback: toggleToolbarVisible,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:open-command-palette',
      name: t('commonUi.c_cmd_05'),
      callback: () => setIsOpen(true),
      pluginId: 'slatebase',
    })

    commands.push(...buildSettingsNavCommands(t, onOpenSettings))

    if (isEnabled('chat')) {
      commands.push({
        id: 'slatebase:navigate-chat',
        name: t('commonUi.c_cmd_06'),
        callback: () => onNavigate('chat'),
        pluginId: 'slatebase',
      })
    }

    if (isEnabled('mcp')) {
      commands.push({
        id: 'slatebase:navigate-mcp-tokens',
        name: t('commonUi.c_cmd_07'),
        callback: () => onNavigate('mcp-tokens'),
        pluginId: 'slatebase',
      })
    }

    commands.push({
      id: 'slatebase:logout',
      name: t('commonUi.c_cmd_08'),
      callback: onLogout,
      pluginId: 'slatebase',
    })

    // ── Admin ───────────────────────────────────────────────────────────────

    if (isAdmin) {
      commands.push({
        id: 'slatebase:admin-users',
        name: t('commonUi.c_cmd_09'),
        callback: () => onNavigate('admin-users'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:admin-vaults',
        name: t('commonUi.c_cmd_10'),
        callback: () => onNavigate('admin-vaults'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:admin-config',
        name: t('commonUi.c_cmd_11'),
        callback: () => onNavigate('admin-config'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:admin-audit',
        name: t('commonUi.c_cmd_12'),
        callback: () => onNavigate('admin-audit'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:admin-logs',
        name: t('commonUi.c_cmd_13'),
        callback: () => onNavigate('admin-logs'),
        pluginId: 'slatebase',
      })
    }

    // ── Vault operations (require a vault selected) ─────────────────────────

    // Toggle editor mode (always available when a non-binary file tab is active)
    if (activeTab && !activeTab.isBinary && activeTab.filePath !== '__graph__' && !activeTab.filePath.startsWith('__webview::') && !activeTab.fileName.endsWith('.canvas')) {
      commands.push({
        id: 'slatebase:toggle-mode',
        name: t('commonUi.c_cmd_14'),
        callback: () => tabDispatch({ type: 'TOGGLE_MODE', payload: { tabId: activeTab.id } }),
        pluginId: 'slatebase',
      })
    }

    // Open search (always available)
    commands.push({
      id: 'slatebase:open-search',
      name: t('commonUi.c_cmd_15'),
      callback: () => {
        window.dispatchEvent(new CustomEvent('slatebase:open-search'))
      },
      pluginId: 'slatebase',
    })

    if (hasVault) {
      commands.push({
        id: 'slatebase:open-quick-switcher',
        name: t('commonUi.c_cmd_16'),
        callback: () => setQuickSwitcherOpen(true),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:toggle-companion',
        name: t('companion.command.toggle'),
        callback: () => { updateCompanionSettings({ enabled: !getVaultSettings().companion.enabled }) },
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:companion-focus',
        name: t('companion.command.focus'),
        callback: () => { notifyCompanion('toggleFocus') },
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:companion-feed',
        name: t('companion.command.feed'),
        callback: () => { notifyCompanion('feed') },
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:companion-pet',
        name: t('companion.command.pet'),
        callback: () => { notifyCompanion('pet') },
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:companion-menu',
        name: t('companion.command.menu'),
        callback: () => { notifyCompanion('menu') },
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:open-random-note',
        name: t('commonUi.c_cmd_17'),
        callback: openRandomNote,
        pluginId: 'slatebase',
      })

      const sortLabels = getExplorerSortLabels(t)
      for (const order of EXPLORER_SORT_ORDERS) {
        commands.push({
          id: `slatebase:sort-explorer-${order}`,
          name: `${t('commonUi.c_es_title')}: ${sortLabels[order]}`,
          callback: () => changeExplorerSortOrder(t, order),
          pluginId: 'slatebase',
        })
      }
    }

    commands.push({
      id: 'slatebase:navigate-back',
      name: t('commonUi.c_cmd_18'),
      callback: goBack,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:navigate-forward',
      name: t('commonUi.c_cmd_19'),
      callback: goForward,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:create-vault',
      name: t('commonUi.c_cmd_20'),
      callback: onCreateVault,
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'create-welcome-vault',
      name: t('commands.createWelcomeVault'),
      callback: () => { handleCreateWelcomeVault() },
      pluginId: 'slatebase',
    })

    if (hasVault && hasWriteAccess) {
      commands.push({
        id: 'slatebase:create-file',
        name: t('commonUi.c_cmd_21'),
        callback: onCreateFile,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:daily-note',
        name: t('commonUi.c_cmd_22'),
        callback: onDailyNote,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:new-from-template',
        name: t('commonUi.c_cmd_23'),
        callback: openTemplateSelector,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:insert-template',
        name: t('commonUi.c_cmd_24'),
        callback: openTemplateInserter,
        pluginId: 'slatebase',
      })

      if (isEnabled('voice-transcription')) {
        commands.push({
          id: 'voice:toggle-dictation',
          name: t('commonUi.c_cmd_25'),
          callback: toggleDictation,
          pluginId: 'slatebase',
        })
      }

      commands.push({
        id: 'slatebase:import-file',
        name: t('commonUi.c_cmd_26'),
        callback: onImportFile,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:import-folder',
        name: t('commonUi.c_cmd_27'),
        callback: onImportFolder,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:canvas-new',
        name: t('commonUi.c_cmd_28'),
        callback: onCreateCanvas,
        pluginId: 'slatebase',
      })

      if (isEnabled('bases')) {
        commands.push({
          id: 'slatebase:base-new',
          name: t('commonUi.c_cmd_29'),
          callback: onCreateBase,
          pluginId: 'slatebase',
        })
      }
    }

    if (hasVault) {
      commands.push({
        id: 'slatebase:export-vault',
        name: t('commonUi.c_cmd_30'),
        callback: onExportVault,
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:open-trash',
        name: t('commonUi.c_cmd_31'),
        callback: () => onNavigate('trash'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:open-graph',
        name: t('commonUi.c_cmd_32'),
        callback: onOpenGraph,
        pluginId: 'slatebase',
      })

      // Public link of the active note (feature-gated; only notes can be shared).
      const activeNote = tabState.tabs.find((t) => t.id === tabState.activeTabId)
      if (
        isEnabled('public-shares') &&
        state.selectedVaultId !== null &&
        activeNote?.filePath.toLowerCase().endsWith('.md') === true
      ) {
        const vaultId = state.selectedVaultId
        const filePath = activeNote.filePath
        commands.push({
          id: 'slatebase:public-share',
          name: t('commonUi.c_cmd_33'),
          callback: () => openPublicShareDialog(vaultId, filePath),
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('mail-import')) {
        commands.push({
          id: 'slatebase:open-mail',
          name: t('mailView.cmdOpen'),
          callback: onOpenMail,
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('calendar')) {
        commands.push({
          id: 'slatebase:open-calendar',
          name: t('calendar.cmdOpen'),
          callback: onOpenCalendar,
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('owntracks')) {
        commands.push({
          id: 'slatebase:open-owntracks-places',
          name: t('ownTracksPlaces.cmdOpen'),
          callback: onOpenOwnTracksPlaces,
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('whatsapp')) {
        commands.push({
          id: 'slatebase:open-whatsapp',
          name: t('whatsapp.cmdOpen'),
          callback: onOpenWhatsApp,
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('timeline') && state.selectedVaultId) {
        const timelineVaultId = state.selectedVaultId
        // On a day note the command edits that day, anywhere else today.
        const noteDate = activeNote ? dateOfDayNote(activeNote.filePath) : null
        commands.push({
          id: 'slatebase:timeline-edit-day',
          name: t('timeline.cmdEditDay'),
          callback: () => openTimelineDay(tabDispatch, timelineVaultId, noteDate ?? todayLocal(), { tabs: tabState.tabs }),
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('activity-timeline')) {
        commands.push({
          id: 'slatebase:open-activity',
          name: t('commonUi.c_cmd_34'),
          callback: onOpenActivity,
          pluginId: 'slatebase',
        })
        commands.push({
          id: 'slatebase:open-activity-sidebar',
          name: t('commonUi.c_cmd_activitySidebar'),
          callback: openActivitySidebar,
          pluginId: 'slatebase',
        })
      }

      if (isEnabled('obsidian-plugin-compat')) {
        commands.push({
          id: 'slatebase:plugins',
          name: t('commonUi.c_cmd_35'),
          callback: () => onNavigate('plugins'),
          pluginId: 'slatebase',
        })
      }
    }

    // ── Panel shortcuts (always available, panel just shows nothing without a vault) ──

    commands.push({
      id: 'slatebase:open-outline',
      name: t('commonUi.c_cmd_36'),
      callback: () => commandRegistry.executeCommand('outline:open'),
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:open-backlinks',
      name: t('commonUi.c_cmd_37'),
      callback: () => commandRegistry.executeCommand('backlink:open'),
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:open-tags',
      name: t('commonUi.c_cmd_38'),
      callback: () => commandRegistry.executeCommand('tag-pane:open'),
      pluginId: 'slatebase',
    })

    commands.push({
      id: 'slatebase:open-bookmarks',
      name: t('commonUi.c_cmd_39'),
      callback: () => commandRegistry.executeCommand('bookmarks:open'),
      pluginId: 'slatebase',
    })

    // ── Canvas commands (only when the active tab is a .canvas file) ─────────
    // Delegate to the compat implementation (getActiveCanvasController() /
    // convertCanvasToFile() live in core-commands-app.ts) rather than
    // reimplementing it here — these commands are still registered and fully
    // functional even with the obsidian-plugin-compat feature toggle off (see
    // registerCoreAppCommands's unconditional registration), only the palette
    // listing below is what that toggle used to gate.

    if (isCanvasActive) {
      commands.push({
        id: 'slatebase:canvas-jump-to-group',
        name: t('commonUi.c_cmd_40'),
        callback: () => commandRegistry.executeCommand('canvas:jump-to-group'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:canvas-export-image',
        name: t('commonUi.c_cmd_41'),
        callback: () => commandRegistry.executeCommand('canvas:export-as-image'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:canvas-convert-to-file',
        name: t('commonUi.c_cmd_42'),
        callback: () => commandRegistry.executeCommand('canvas:convert-to-file'),
        pluginId: 'slatebase',
      })
    }

    // ── Editor commands (only when a file is open in edit mode) ──────────────

    if (isEditing) {
      const dispatch = (action: string) => () => {
        window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail: { action } }))
      }

      commands.push({
        id: 'slatebase:editor-heading1',
        name: t('commonUi.c_cmd_43'),
        callback: dispatch('heading1'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-heading2',
        name: t('commonUi.c_cmd_44'),
        callback: dispatch('heading2'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-heading3',
        name: t('commonUi.c_cmd_45'),
        callback: dispatch('heading3'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-bold',
        name: t('commonUi.c_cmd_46'),
        callback: dispatch('bold'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-italic',
        name: t('commonUi.c_cmd_47'),
        callback: dispatch('italic'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-strikethrough',
        name: t('commonUi.c_cmd_48'),
        callback: dispatch('strikethrough'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-code',
        name: t('commonUi.c_cmd_49'),
        callback: dispatch('code'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-link',
        name: t('commonUi.c_cmd_50'),
        callback: dispatch('link'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-bullet-list',
        name: t('commonUi.c_cmd_51'),
        callback: dispatch('bulletList'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-numbered-list',
        name: t('commonUi.c_cmd_52'),
        callback: dispatch('numberedList'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-task',
        name: t('commonUi.c_cmd_53'),
        callback: dispatch('task'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-quote',
        name: t('commonUi.c_cmd_54'),
        callback: dispatch('quote'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-horizontal-rule',
        name: t('commonUi.c_cmd_55'),
        callback: dispatch('horizontalRule'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-table',
        name: t('commonUi.c_cmd_56'),
        callback: dispatch('table'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:attach-file',
        name: t('commonUi.c_cmd_57'),
        callback: dispatch('attachFile'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-undo',
        name: t('commonUi.c_cmd_58'),
        callback: dispatch('undo'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-redo',
        name: t('commonUi.c_cmd_59'),
        callback: dispatch('redo'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-line-numbers',
        name: t('commonUi.c_cmd_60'),
        callback: dispatch('toggleLineNumbers'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-properties',
        name: t('propertiesInDocument.command'),
        callback: () => togglePropertiesInDocument(),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-inline-title',
        name: t('editorSettings.toggleInlineTitle'),
        callback: () => toggleShowInlineTitle(),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-auto-convert-html',
        name: t('editorSettings.toggleAutoConvertHtml'),
        callback: () => toggleAppConfigFlag('autoConvertHtml'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:files-toggle-unsupported',
        name: t('editorSettings.toggleShowUnsupportedFiles'),
        callback: () => toggleShowUnsupportedFiles(),
        pluginId: 'slatebase',
      })

      // Fold and note-composer operations delegate to the compat implementation
      // (CM6 fold helpers / extractHeadingToFile & co. in core-commands-app.ts)
      // rather than reimplementing them here — same rationale as the canvas
      // commands above.

      commands.push({
        id: 'slatebase:editor-fold-all',
        name: t('commonUi.c_cmd_61'),
        callback: () => commandRegistry.executeCommand('editor:fold-all'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-fold-less',
        name: t('commonUi.c_cmd_62'),
        callback: () => commandRegistry.executeCommand('editor:fold-less'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-fold-more',
        name: t('commonUi.c_cmd_63'),
        callback: () => commandRegistry.executeCommand('editor:fold-more'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-fold',
        name: t('commonUi.c_cmd_64'),
        callback: () => commandRegistry.executeCommand('editor:toggle-fold'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-toggle-fold-properties',
        name: t('commonUi.c_cmd_65'),
        callback: () => commandRegistry.executeCommand('editor:toggle-fold-properties'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:editor-unfold-all',
        name: t('commonUi.c_cmd_66'),
        callback: () => commandRegistry.executeCommand('editor:unfold-all'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:note-composer-extract-heading',
        name: t('commonUi.c_cmd_67'),
        callback: () => commandRegistry.executeCommand('note-composer:extract-heading'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:note-composer-merge-file',
        name: t('commonUi.c_cmd_68'),
        callback: () => commandRegistry.executeCommand('note-composer:merge-file'),
        pluginId: 'slatebase',
      })

      commands.push({
        id: 'slatebase:note-composer-split-file',
        name: t('commonUi.c_cmd_69'),
        callback: () => commandRegistry.executeCommand('note-composer:split-file'),
        pluginId: 'slatebase',
      })
    }

    return commands
  }

  // Value substituted for a template's {{title}} when inserting into an open
  // note — the note's own name, mirroring what createFromTemplate uses for a
  // newly created file.
  const activeTabTitle = (tabState.tabs.find((tab) => tab.id === tabState.activeTabId)?.fileName ?? '').replace(/\.md$/, '')

  // Combine built-in + plugin commands
  const builtinCommands = buildBuiltinCommands()
  const pluginCommands = pluginCompatEnabled
    ? commandRegistry.getCommands().filter((c) => !DUPLICATE_OF_NATIVE_COMMAND.has(c.id))
    : []
  const allCommands = [...builtinCommands, ...pluginCommands]
  // Pins live in the vault's command-palette.json, so changing them needs write access.
  const canPin = state.selectedVaultId !== null && hasWriteAccess
  const handleTogglePin = (commandId: string): void => {
    togglePinnedCommand(commandId).catch((err: unknown) => toastFailure('command-palette', err))
  }

  /**
   * Runs a palette command. Built-in commands come from THIS render's list, so their
   * callbacks see the current vault, tree and tabs. A memoized handler would run the
   * callbacks of the render it was created in and act on stale state (a vault tree
   * that had not loaded yet made "Open random note" silently do nothing).
   */
  function handleExecute(commandId: string): void {
    if (commandId === 'slatebase:new-from-template') {
      openTemplateSelector()
      return
    }
    const builtInCmd = builtinCommands.find((c) => c.id === commandId)
    if (builtInCmd) {
      builtInCmd.callback?.()
      return
    }
    if (pluginCompatEnabled) {
      commandRegistry.executeCommand(commandId)
    }
  }

  // Read live from the tab, so edits show up and a closed tab ends the presentation.
  const slidesTab = slides ? (tabState.tabs.find((t) => t.id === slides) ?? null) : null

  return (
    <>
      <CommandPalette
        commands={allCommands}
        isOpen={isOpen}
        onClose={handleClose}
        onExecute={handleExecute}
        pinnedIds={pinnedCommandIds}
        {...(canPin ? { onTogglePin: handleTogglePin } : {})}
      />
      {state.selectedVaultId && apiClient && (
        <TemplateSelector
          isOpen={templateSelectorOpen}
          onClose={() => setTemplateSelectorOpen(false)}
          apiClient={apiClient}
          vaultId={state.selectedVaultId}
          targetDir=""
          onFileCreated={handleTemplateFileCreated}
          mode={templateSelectorMode}
          onInsertContent={handleTemplateContentInsert}
          insertTitle={activeTabTitle}
        />
      )}
      {state.selectedVaultId && apiClient && (
        <QuickSwitcher
          isOpen={quickSwitcherOpen}
          onClose={handleQuickSwitcherClose}
          vaultId={state.selectedVaultId}
          directoryTree={state.vaultTrees[state.selectedVaultId] ?? state.directoryTree}
          apiClient={apiClient}
          tabDispatch={tabDispatch}
          appDispatch={appDispatch}
        />
      )}
      {state.selectedVaultId && apiClient && (
        <WebViewerPrompt
          isOpen={webViewerPromptOpen}
          onClose={() => setWebViewerPromptOpen(false)}
          onConfirm={openWebViewerTab}
        />
      )}
      {state.selectedVaultId && (
        <WorkspacesModal
          isOpen={workspacesModal.open}
          mode={workspacesModal.mode}
          onClose={() => setWorkspacesModal((m) => ({ ...m, open: false }))}
          workspaces={getWorkspaces()}
          onSave={saveWorkspaceToName}
          onApply={applyWorkspaceByName}
          onRename={renameWorkspaceByName}
          onDelete={deleteWorkspaceByName}
        />
      )}
      <ReleaseNotesModal
        open={releaseNotesOpen}
        onClose={() => setReleaseNotesOpen(false)}
      />
      {slidesTab && (
        <SlidesPresentation
          content={slidesTab.editBuffer ?? slidesTab.content}
          vaultId={slidesTab.vaultId}
          directoryTree={state.vaultTrees[slidesTab.vaultId] ?? null}
          sourcePath={slidesTab.filePath}
          onClose={() => setSlides(null)}
        />
      )}
      <DebugInfoModal
        open={debugInfoOpen}
        onClose={() => setDebugInfoOpen(false)}
        vaultName={selectedVault?.name ?? null}
      />
    </>
  )
}
