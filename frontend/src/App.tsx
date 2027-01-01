import { PluginLeafEditors } from './components/PluginLeafEditors'
import { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo, lazy, Suspense } from 'react'
import { importTargetFolder, type ImportTargetInput } from './utils/importTarget'
import { getExplorerFocus } from './state/explorerFocusStore'
import { AppProvider, useAppContext, loadVaults, importFile, importFolder, exportVault, reloadVaultTree } from './state'
import { ApiClient } from './api'
import { AuthProvider, useAuthContext } from './state/authContext'
import { TabProvider, useTabContext } from './state/tabContext'
import { PaneTreeProvider, usePaneTree } from './state/paneTreeContext'
import { PaneTabProvider } from './state/paneTabContext'
import { PaneTreeView } from './components/panes/PaneTreeView'
import { generatePaneId, type SplitDirection } from './state/paneTreeState'
import { onRequestPaneSplit, offRequestPaneSplit, publishPaneLayout } from './plugins/compat/pane-split-bridge'
import { NavigationHistoryProvider, useNavigationHistory } from './state/navigationHistoryContext'
import { FeatureProvider, useFeatureContext } from './state/featureContext'
import { SearchProvider } from './state/searchContext'
import { createDailyNoteService, loadDailyNotesConfigFromServer, getTodayDateString, offsetDateString } from './state/dailyNoteService'
import { dailyNoteDate } from './state/dailyNoteFormat'
import { openTab } from './state/tabActions'
import { requestAnchorJump } from './state/anchorJumpBridge'
import { initialize as initializeRecentFiles, disconnect as disconnectRecentFiles } from './state/recentFilesStore'
import { initialize as initializeFavorites, disconnect as disconnectFavorites } from './state/favoritesStore'
import { initialize as initializeKeybindings, disconnect as disconnectKeybindings } from './state/keybindingsStore'
import { initialize as initializeWorkspaces, disconnect as disconnectWorkspaces } from './state/workspacesStore'
import {
  initialize as initializeUiSettings,
  disconnect as disconnectUiSettings,
  refreshFromServer as refreshUiSettings,
  useUiSettings,
} from './state/userSettingsStore'
import {
  initialize as initializeVaultSettings,
  disconnect as disconnectVaultSettings,
  setActiveVault as setActiveVaultSettings,
  refreshFromServer as refreshVaultSettings,
} from './state/vaultSettingsStore'
import {
  initializePersonalDictionary,
  setActivePersonalDictionaryVault,
} from './editor/spellcheck/personal-dictionary'
import { useZoom } from './state/zoomStore'
import { I18nProvider, useTranslation, translateNow } from './i18n'
import { setMomentLocale } from './utils/momentLocales'
import { setViewTabHandler } from './state/viewTabBridge'
import { generateTabId } from './state/tabState'
import { EMPTY_TAB_PATH, RECOVERY_TAB_PREFIX } from './plugins/compat/pane-layout'
import { RealtimeProvider, type RealtimeEventHandlers } from './components/RealtimeProvider'
import { ToastNotification, showToast } from './components/ToastNotification'
import { STARTER_BASE_SOURCE, findFolder, freeBaseName } from './components/bases/base-create'
import { extractErrorMessage } from './utils/error'
import { GlobalTooltip } from './components/GlobalTooltip'
import { GlobalContextMenuFallback } from './components/GlobalContextMenuFallback'
import { publishLinkCounts } from './state/linkCountsBridge'
import { HoverPreview } from './components/HoverPreview'
import { ConnectionIndicator } from './components/ConnectionIndicator'
import { useRealtimeContext } from './state/realtimeContext'
import {
  dispatchRealtimeChatMessage,
  dispatchRealtimeUnreadUpdate,
  dispatchRealtimeConversationPreview,
  onRealtimeUnreadUpdate,
} from './state/realtimeChatBridge'
import { dispatchRealtimeVaultChange, onRealtimeVaultChange } from './state/realtimeVaultBridge'
import type { VaultChangeEvent } from './state/realtimeVaultBridge'
import { onVaultTreeRefreshRequest } from './state/vaultTreeRefreshBridge'
import { refreshAliasMap, clearAliasMap } from './state/aliasStore'
import { dispatchPluginSettingsChange } from './state/pluginSettingsChangeBridge'
import { dispatchVaultRenamed, onVaultRenamed } from './state/vaultRenamedBridge'
import { FileExplorer } from './components/FileExplorer'
import { TabContent } from './components/TabContent'
import { ErrorBoundary } from './components/ErrorBoundary'
import { UserMenu } from './components/UserMenu'
import { LoginPage } from './components/LoginPage'
import { ResetPasswordPage } from './account/ResetPasswordPage'
import { VerifyEmailPage } from './account/VerifyEmailPage'
import { ChangePasswordPage } from './components/ChangePasswordPage'
import { SlatebaseLogo } from './components/SlatebaseLogo'
import { SidebarToolbar } from './components/SidebarToolbar'
import { useToolbarPrefs } from './state/toolbarStore'
import { StatusBar } from './components/StatusBar'
import { SnippetLifecycle } from './components/SnippetLifecycle'
import { ThemeLifecycle } from './components/ThemeLifecycle'
import { AppConfigLifecycle } from './components/AppConfigLifecycle'
import { AppearanceLifecycle } from './components/AppearanceLifecycle'
import { GraphConfigLifecycle } from './components/GraphConfigLifecycle'
import { BookmarksLifecycle } from './components/BookmarksLifecycle'
import { HotkeysLifecycle } from './components/HotkeysLifecycle'
import { WorkspacesLifecycle } from './components/WorkspacesLifecycle'
import { getAppearanceValue, useAppearanceValue } from './state/vaultAppearanceStore'
import { resolveColorScheme } from '@slatebase/shared-contracts'
import { DictationIndicator } from './components/DictationIndicator'
import { AudioRecorderIndicator } from './components/AudioRecorderIndicator'
import { CompanionOverlay } from './companion'
import { CallOverlay } from './call/CallOverlay'
import { PluginViewPanel } from './components/PluginViewPanel'
import { VersionBrowser } from './components/VersionBrowser'
import { PublicShareDialog } from './public-share/PublicShareDialog'
import { OPEN_PUBLIC_SHARE_EVENT } from './public-share/publicShareEvents'
import type { OpenPublicShareDetail } from './public-share/publicShareEvents'
import { PageLoadingFallback } from './components/PageLoadingFallback'

// Standalone settings/admin pages — code-split (AP8). Each is only ever
// reachable via renderSettingsPage() below, never on the initial vault/editor
// path, so none of them belong in the main chunk.
const AdminUsersPage = lazy(() => import('./components/AdminUsersPage').then((m) => ({ default: m.AdminUsersPage })))
const AdminConfigPage = lazy(() => import('./components/AdminConfigPage').then((m) => ({ default: m.AdminConfigPage })))
const AdminAuditPage = lazy(() => import('./components/AdminAuditPage').then((m) => ({ default: m.AdminAuditPage })))
const AdminLogsPage = lazy(() => import('./components/AdminLogsPage').then((m) => ({ default: m.AdminLogsPage })))
const AdminVaultsPage = lazy(() => import('./components/AdminVaultsPage').then((m) => ({ default: m.AdminVaultsPage })))
const ChatPage = lazy(() => import('./components/ChatPage').then((m) => ({ default: m.ChatPage })))
const MyVaultsPage = lazy(() => import('./components/MyVaultsPage').then((m) => ({ default: m.MyVaultsPage })))
const McpTokensPage = lazy(() => import('./components/McpTokensPage').then((m) => ({ default: m.McpTokensPage })))
const PluginManagementPage = lazy(() => import('./components/PluginManagementPage').then((m) => ({ default: m.PluginManagementPage })))
const TrashView = lazy(() => import('./components/TrashView').then((m) => ({ default: m.TrashView })))
import { useVersionInfo } from './hooks/useVersionInfo'
import { LeftPanelProvider, RightPanelProvider, useLeftPanelContext, useRightPanelContext } from './state/panelContext'
import type { PanelViewId } from './state/panelState'
import { useDocumentPanelData } from './state/documentPanelData'
import type { UnlinkedMentionEntry } from './state/documentPanelData'
import { linkUnlinkedMention, loadUnlinkedMentions } from './state/documentPanelActions'
import { SidePanel } from './components/side-panel/SidePanel'
import type { SidePanelDocumentProps, SidePanelSearchProps } from './components/side-panel/SidePanel'
import { SettingsPanel } from './components/settings/SettingsPanel'
import { FeatureDisabledHint } from './components/settings/ui'
import type { SettingsCategory, SettingsSection } from './state/settingsState'
import { PluginProvider } from './plugins/compat/plugin-context'
import { CommandPaletteContainer } from './components/CommandPaletteContainer'
import { DialogHost } from './components/DialogHost'
import { TabBar, type SettingsTabDescriptor } from './components/TabBar'
import { EditorHeaderRow } from './components/EditorHeaderRow'
import { Breadcrumb } from './components/Breadcrumb'
import { BASE_BREADCRUMB_MODES } from './components/breadcrumbModes'
import { PaneHeader } from './components/panes/PaneHeader'
import { StackedTabs } from './components/panes/StackedTabs'
import { isBreadcrumbPath, isVirtualTabPath } from './components/panes/breadcrumbPath'
import { useResize } from './hooks/useResize'
import { useBreakpoint } from './hooks/useMediaQuery'
import { useKeyboardViewport } from './hooks/useKeyboardViewport'
import { useStatusBar } from './hooks/useStatusBar'
import { useGlobalShortcuts } from './hooks/useGlobalShortcuts'
import { useErrorReporting } from './hooks/useErrorReporting'
import type { SendBatch } from './error-reporting/transport'
import { useWorkspaceRestore, LAST_VAULT_KEY, getInitialPaneTree } from './hooks/useWorkspaceRestore'
import { captureDeepLinkFromLocation } from './deep-link/captureDeepLink'
import { captureConnectFromLocation, readPendingConnect } from './oauth/pendingConnect'
import { captureMailOAuthFromLocation, readPendingMailOAuth, clearPendingMailOAuth } from './oauth/pendingMailOAuth'
import { MailOAuthCallbackPage } from './components/mail/MailOAuthCallbackPage'
import { captureCalendarOAuthFromLocation, readPendingCalendarOAuth, clearPendingCalendarOAuth } from './oauth/pendingCalendarOAuth'
import { CalendarOAuthCallbackPage } from './components/calendar/CalendarOAuthCallbackPage'
import { ConnectPage } from './oauth/ConnectPage'
import { useDeepLink } from './deep-link/useDeepLink'
import { captureProtocolActionFromLocation } from './deep-link/protocolAction'
import { useProtocolAction } from './deep-link/useProtocolAction'
import { protocolPromptTexts as buildProtocolPromptTexts } from './deep-link/protocolPromptText'
import { getSearchDispatch } from './state/searchDispatchBridge'
import { performSearch } from './state/searchActions'
import { ConfirmModal } from './components/ConfirmModal'
import { initialize as initializeWorkspace, getState as getWorkspaceState, clear as clearWorkspace } from './state/workspaceStore'
import { requestReveal } from './state/revealFileBridge'
import {
  Settings, Shield, FileText,
  Database, Trash2, Server,
  PanelRight, PanelLeft, X, MessageCircle, Key, ScrollText, Plug,
} from 'lucide-react'
import './App.css'
import { toastFailure, warnFailure } from './utils/reportFailure'

/** The unread-count poll warns once, not on every tick. */
let unreadPollWarned = false

/** Singleton ApiClient instance shared across the app. */
const apiClient = new ApiClient()

/** Sends error report batches (feature `error-reporting`); a module constant so the hook's effect stays stable. */
const sendErrorReports: SendBatch = (batch, keepalive) => apiClient.postErrorReports(batch, keepalive)

/** Singleton DailyNoteService instance. */
const dailyNoteService = createDailyNoteService(apiClient)

// Synchronous workspace state restore from localStorage — must run before
// any component reads getWorkspaceState() in their useState initializers.
initializeWorkspace()
// A deep link (`/open?vault=…&file=…`) is read before the first render, while the address still holds it.
captureDeepLinkFromLocation()
// An MCP client's OAuth request (`/connect?client_id=…`) waits across the login for the user's decision.
captureConnectFromLocation()
// A mail provider's sign-in redirect (`/mail-oauth/callback?code=…&state=…`) waits for the signed-in app.
captureMailOAuthFromLocation()
// The same for a calendar provider's sign-in redirect (`/calendar-oauth/callback?code=…&state=…`).
captureCalendarOAuthFromLocation()
// Likewise an `obsidian://` call (`/obsidian?action=…`); it runs a plugin handler only after the user confirms.
captureProtocolActionFromLocation()

// Compute the restored/migrated pane-tree layout once, synchronously, so
// PaneTreeProvider is seeded with it before the first render (no post-mount
// patching). null = nothing persisted → PaneTreeProvider's fresh single pane.
const restoredPaneTree = getInitialPaneTree()

/** Available navigation pages in the app (opened as tabs in the main content area). */
export type AppPage =
  | 'my-vaults'
  | 'chat'
  | 'admin-users'
  | 'admin-vaults'
  | 'admin-config'
  | 'admin-audit'
  | 'admin-logs'
  | 'mcp-tokens'
  | 'plugins'
  | 'trash'

/** Translation keys for navigation pages. */
const PAGE_LABEL_KEYS: Record<AppPage, string> = {
  'my-vaults': 'pages.myVaults',
  chat: 'pages.chat',
  'admin-users': 'pages.adminUsers',
  'admin-vaults': 'pages.adminVaults',
  'admin-config': 'pages.adminConfig',
  'admin-audit': 'pages.adminAudit',
  'admin-logs': 'pages.adminLogs',
  'mcp-tokens': 'pages.mcpTokens',
  plugins: 'pages.plugins',
  trash: 'pages.trash',
}

/** Icons for settings pages. */
const PAGE_ICONS: Partial<Record<AppPage, React.ReactNode>> = {
  'my-vaults': <Database size={13} />,
  chat: <MessageCircle size={13} />,
  'admin-users': <Shield size={13} />,
  'admin-vaults': <Server size={13} />,
  'admin-config': <Settings size={13} />,
  'admin-audit': <FileText size={13} />,
  'admin-logs': <ScrollText size={13} />,
  'mcp-tokens': <Key size={13} />,
  plugins: <Plug size={13} />,
  trash: <Trash2 size={13} />,
}

/**
 * Small wrapper that reads RealtimeContext to render the ConnectionIndicator.
 */
function RealtimeConnectionIndicator() {
  const { state } = useRealtimeContext()

  return (
    <ConnectionIndicator
      status={state.connectionStatus}
    />
  )
}

/**
 * Inner component that uses AppContext and TabContext to render the main vault view.
 */
function AppContent() {
  const { state, dispatch } = useAppContext()
  const { authState, authDispatch } = useAuthContext()
  const { tabState, tabDispatch } = useTabContext()
  const { paneTree, paneTreeDispatch } = usePaneTree()
  const { isEnabled } = useFeatureContext()
  useErrorReporting(authState.isAuthenticated && isEnabled('error-reporting'), sendErrorReports)
  const { state: leftPanelState, dispatch: leftPanelDispatch } = useLeftPanelContext()
  const { state: rightPanelState, dispatch: rightPanelDispatch } = useRightPanelContext()
  const { goBack, goForward } = useNavigationHistory()
  const { t } = useTranslation()
  // Below 768 px the side panels are overlay drawers (see App.css, responsive-mobile spec).
  const isMobileLayout = useBreakpoint() === 'mobile'
  const prevVaultId = useRef<string | null>(null)
  // Per-vault tab memory: saves tabs when switching away, restores when switching back
  const vaultTabsCacheRef = useRef<Map<string, { tabs: Array<{ filePath: string; fileName: string }>; activeTabId: string | null }>>(new Map())
  // Navigation tabs: list of open pages + which is active
  const [openSettingsPages, setOpenSettingsPages] = useState<AppPage[]>([])
  const [activeSettingsPage, setActiveSettingsPage] = useState<AppPage | null>(() => getWorkspaceState().activeSettingsPage)
  // Desktop panel visibility is what gets persisted. On a narrow window the panels are drawers
  // with their own, never persisted open state, so narrowing the window cannot overwrite the
  // desktop layout (and the persisted "open" does not cover the note on a phone).
  const [showRightPanelDesktop, setShowRightPanelDesktop] = useState(() => getWorkspaceState().rightPanelVisible)
  const [showSidebarDesktop, setShowSidebarDesktop] = useState(() => getWorkspaceState().sidebarVisible)
  const [mobileDrawer, setMobileDrawer] = useState<'left' | 'right' | null>(null)
  const showSidebar = isMobileLayout ? mobileDrawer === 'left' : showSidebarDesktop
  const showRightPanel = isMobileLayout ? mobileDrawer === 'right' : showRightPanelDesktop
  const setShowSidebar = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
    if (!isMobileLayout) {
      setShowSidebarDesktop(value)
      return
    }
    setMobileDrawer((prev) => {
      const next = typeof value === 'function' ? value(prev === 'left') : value
      return next ? 'left' : prev === 'left' ? null : prev
    })
  }, [isMobileLayout])
  const setShowRightPanel = useCallback((value: boolean | ((prev: boolean) => boolean)) => {
    if (!isMobileLayout) {
      setShowRightPanelDesktop(value)
      return
    }
    setMobileDrawer((prev) => {
      const next = typeof value === 'function' ? value(prev === 'right') : value
      return next ? 'right' : prev === 'right' ? null : prev
    })
  }, [isMobileLayout])
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const createFileTriggerRef = useRef<(() => void) | null>(null)
  const createFolderTriggerRef = useRef<(() => void) | null>(null)
  const createVaultTriggerRef = useRef<(() => void) | null>(null)
  const createCanvasTriggerRef = useRef<(() => void) | null>(null)

  const handleRegisterCreateFile = useCallback((trigger: () => void) => { createFileTriggerRef.current = trigger }, [])
  const handleRegisterCreateFolder = useCallback((trigger: () => void) => { createFolderTriggerRef.current = trigger }, [])
  const handleRegisterCreateVault = useCallback((trigger: () => void) => { createVaultTriggerRef.current = trigger }, [])
  const handleRegisterCreateCanvas = useCallback((trigger: () => void) => { createCanvasTriggerRef.current = trigger }, [])

  // Version browser state: which file to show versions for
  const [versionBrowserTarget, setVersionBrowserTarget] = useState<{ vaultId: string; filePath: string } | null>(null)

  // Public-link dialog state: which note to manage the link for (context menu / command palette).
  const [publicShareTarget, setPublicShareTarget] = useState<OpenPublicShareDetail | null>(null)
  useEffect(() => {
    function handleOpenPublicShare(e: Event) {
      const detail = (e as CustomEvent<OpenPublicShareDetail>).detail
      if (!detail?.vaultId || !detail?.filePath) return
      setPublicShareTarget({ vaultId: detail.vaultId, filePath: detail.filePath })
    }
    window.addEventListener(OPEN_PUBLIC_SHARE_EVENT, handleOpenPublicShare)
    return () => window.removeEventListener(OPEN_PUBLIC_SHARE_EVENT, handleOpenPublicShare)
  }, [])

  // Opens the version browser for a given file (file-recovery:open core command).
  useEffect(() => {
    function handleOpenFileRecovery(e: Event) {
      const detail = (e as CustomEvent<{ vaultId: string; filePath: string }>).detail
      if (!detail?.vaultId || !detail?.filePath) return
      setVersionBrowserTarget({ vaultId: detail.vaultId, filePath: detail.filePath })
    }
    window.addEventListener('slatebase:open-file-recovery', handleOpenFileRecovery)
    return () => window.removeEventListener('slatebase:open-file-recovery', handleOpenFileRecovery)
  }, [])

  // Opens Slatebase's own non-file tabs by Obsidian view type: `workspace:new-tab` and
  // `leaf.setViewState({ type: 'empty' | 'file-recovery' })` reach this through viewTabBridge.
  // The handler is registered once and reads the latest state through a ref, so a request can never arrive in
  // the gap between one registration being torn down and the next being set up.
  const viewTabContextRef = useRef({ vaultId: state.selectedVaultId, tabs: tabState.tabs, activeTabId: tabState.activeTabId })
  useEffect(() => {
    viewTabContextRef.current = { vaultId: state.selectedVaultId, tabs: tabState.tabs, activeTabId: tabState.activeTabId }
  }, [state.selectedVaultId, tabState.tabs, tabState.activeTabId])
  useEffect(() => {
    return setViewTabHandler((request) => {
      const { vaultId, tabs, activeTabId } = viewTabContextRef.current
      if (!vaultId) return false
      let filePath: string
      let fileName: string
      if (request.type === 'empty') {
        filePath = EMPTY_TAB_PATH
        fileName = translateNow('viewTabs.empty.title')
      } else {
        const active = tabs.find((t) => t.id === activeTabId)
        const target = request.file ?? (active && !active.filePath.startsWith('__') ? active.filePath : null)
        if (!target) return false
        filePath = RECOVERY_TAB_PREFIX + target
        fileName = translateNow('viewTabs.recovery.title', { name: target.split('/').pop() ?? target })
      }
      setActiveSettingsPage(null)
      const tabId = generateTabId(vaultId, filePath)
      if (tabs.some((t) => t.id === tabId)) {
        tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId } })
        return true
      }
      tabDispatch({ type: 'OPEN_TAB', payload: { vaultId, filePath, fileName } })
      tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId, content: '', isBinary: false } })
      return true
    })
  }, [tabDispatch])

  // Aktive Datei im Explorer verfolgen (Requirement 4): when enabled, reveal the
  // active tab's file in the explorer on every tab change — the same mechanism
  // the explicit `file-explorer:reveal-active-file` command already uses, just
  // triggered automatically instead of requiring the user to invoke it.
  // (Effect lives further down, right after `activeTab` is derived from tabState.)
  // Account setting (Einstellungen → Darstellung), not a workspace value: it
  // follows the user across devices.
  const explorerFollowActiveFile = useUiSettings().explorerFollowActiveFile

  useKeyboardViewport()
  const sidebar = useResize(260, 180, 400, 'left', 'sidebarWidth')
  const rightPanel = useResize(240, 160, 500, 'right', 'rightPanelWidth')

  // A drawer covers the content, so opening another note closes it.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- close the drawer once a note was opened
    if (isMobileLayout) setMobileDrawer(null)
  }, [isMobileLayout, tabState.activeTabId])
  const closeDrawers = useCallback(() => setMobileDrawer(null), [])
  const versionInfo = useVersionInfo()

  // Refresh key for sidebar panel views (favorites, recent files)
  const [sidebarRefreshKey, setSidebarRefreshKey] = useState(0)

  // Unified Settings Panel state
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsInitialNav, setSettingsInitialNav] = useState<{ category: SettingsCategory; section: SettingsSection } | undefined>(undefined)
  // `app.setting.close()` and `app.setting.openTabById()` from a plugin.
  useEffect(() => {
    const close = (): void => setSettingsOpen(false)
    const open = (evt: Event): void => {
      setSettingsInitialNav((evt as CustomEvent<{ category: SettingsCategory; section: SettingsSection }>).detail)
      // Closed first so settings that are already open start over at the requested section.
      setSettingsOpen(false)
      setTimeout(() => setSettingsOpen(true), 0)
    }
    window.addEventListener('slatebase:close-settings', close)
    window.addEventListener('slatebase:open-settings', open)
    return () => {
      window.removeEventListener('slatebase:close-settings', close)
      window.removeEventListener('slatebase:open-settings', open)
    }
  }, [])

  // Status bar visibility (persisted in localStorage)
  const { visible: statusBarVisible } = useStatusBar()
  const toolbarPrefs = useToolbarPrefs()

  // Global unread count polling (30-second interval)
  // Disabled when SSE connection is active (realtime pushes unread counts)
  const { state: realtimeState } = useRealtimeContext()
  const [globalUnreadCount, setGlobalUnreadCount] = useState(0)

  // Register the unread update callback with the realtime bridge
  useEffect(() => {
    return onRealtimeUnreadUpdate((totalUnread) => {
      setGlobalUnreadCount(totalUnread)
    })
  }, [])

  // Register the vault change callback with the realtime bridge
  // A vault was renamed by its owner (maybe on another device): update the name in the vault list.
  useEffect(() => {
    return onVaultRenamed(({ vaultId, name }) => {
      dispatch({ type: 'VAULT_RENAMED', payload: { vaultId, name } })
    })
  }, [dispatch])

  // Refreshes the file explorer tree and reloads affected open tabs
  useEffect(() => {
    return onRealtimeVaultChange((event) => {
      const { vaultId, action, path } = event

      // Refresh the file explorer tree for the affected vault
      // Only refresh if the vault tree is already loaded (user has expanded it)
      if (state.vaultTrees[vaultId] !== undefined) {
        void reloadVaultTree(dispatch, apiClient, vaultId)
      }

      // Reload the alias map when the change touches the vault the user is in —
      // a save/rename can add or remove a frontmatter `aliases` value.
      if (vaultId === state.selectedVaultId) {
        void refreshAliasMap(apiClient, vaultId)
      }

      // Reload content of open tabs affected by this change
      const affectedTabs = tabState.tabs.filter(
        (tab) => tab.vaultId === vaultId && tab.filePath === path
      )

      for (const tab of affectedTabs) {
        if (action === 'deleted') {
          // File was deleted — close the tab
          tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
        } else if (action === 'saved' || action === 'renamed') {
          // File was saved/renamed by another user — reload content if no unsaved edits
          if (tab.editBuffer === null) {
            // No local edits — safe to reload
            tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId: tab.id, content: '', isBinary: tab.isBinary } })
            // Fetch fresh content
            apiClient.fetchFileContent(vaultId, path).then((result) => {
              tabDispatch({
                type: 'TAB_CONTENT_LOADED',
                payload: { tabId: tab.id, content: result.content, isBinary: result.isBinary },
              })
            }).catch(() => {
              // If fetch fails (e.g. file no longer exists), close tab
              tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: tab.id } })
            })
          }
          // If there are unsaved local edits, don't reload — user would lose their work
          // The toast notification already informed them about the external change
        }
      }
    })
  }, [state.vaultTrees, state.selectedVaultId, tabState.tabs, dispatch, tabDispatch])

  // Explicit tree-refresh requests from surfaces without appDispatch (e.g.
  // BasesView after creating a note — the backend's vault:change excludes the
  // writer, so no SSE event fires for the user's own write).
  useEffect(() => {
    return onVaultTreeRefreshRequest((vaultId) => {
      void reloadVaultTree(dispatch, apiClient, vaultId)
    })
  }, [dispatch])

  useEffect(() => {
    // Skip polling when SSE is connected — unread updates come via realtime push
    if (realtimeState.connectionStatus === 'connected') return

    let cancelled = false

    const poll = async () => {
      try {
        const result = await apiClient.getUnreadTotal()
        if (!cancelled) {
          setGlobalUnreadCount(result.total)
        }
      } catch (err) {
        // A 401 or a network error is routine while polling; say it once, not on every tick.
        if (!unreadPollWarned) {
          unreadPollWarned = true
          warnFailure('chat-unread', err, 'the unread badge may be out of date')
        }
      }
    }

    // Initial poll
    poll()

    // Set up 30-second interval
    const intervalId = setInterval(poll, 30_000)

    return () => {
      cancelled = true
      clearInterval(intervalId)
    }
  }, [realtimeState.connectionStatus])

  // Fetch vaults on mount
  useEffect(() => {
    loadVaults(dispatch, apiClient)
    // Initialize per-user server-synced stores
    initializeRecentFiles(apiClient).catch((err: unknown) => warnFailure('recent-files', err, 'the local list is used'))
    initializeFavorites(apiClient).catch((err: unknown) => warnFailure('favorites', err, 'the local list is used'))
    initializeKeybindings(apiClient).catch((err: unknown) => warnFailure('keybindings', err, 'the local bindings are used'))
    initializeWorkspaces(apiClient)
    initializeUiSettings(apiClient).catch((err: unknown) => warnFailure('ui-settings', err, 'the local settings are used'))
    // Per-vault settings only need the client here; the active vault is set by
    // the effect below, which also fetches that vault's values.
    initializeVaultSettings(apiClient)
    initializePersonalDictionary(apiClient)
  }, [dispatch])

  // Keep the per-vault settings store pointed at the selected vault, so the
  // editor toggles, zoom, graph config and panel layouts always describe the
  // vault the user is actually looking at.
  useEffect(() => {
    void setActiveVaultSettings(state.selectedVaultId)
  }, [state.selectedVaultId])

  // The spellcheck word list lives in the vault, so it follows the selection too.
  useEffect(() => {
    void setActivePersonalDictionaryVault(state.selectedVaultId)
  }, [state.selectedVaultId])

  // Keep the alias map (frontmatter `aliases` → path) pointed at the selected
  // vault so the wikilink resolver and Quick Switcher resolve aliases for the
  // vault the user is in. Cleared when no vault is selected.
  useEffect(() => {
    if (state.selectedVaultId) {
      void refreshAliasMap(apiClient, state.selectedVaultId)
    } else {
      clearAliasMap()
    }
  }, [state.selectedVaultId])

  useWorkspaceRestore({
    vaults: state.vaults,
    selectedVaultId: state.selectedVaultId,
    dispatch,
    tabs: tabState.tabs,
    activeTabId: tabState.activeTabId,
    paneTree,
    paneTreeDispatch,
    activeSettingsPage,
    showSidebar: showSidebarDesktop,
    showRightPanel: showRightPanelDesktop,
    apiClient,
  })

  // When a file tab becomes active (e.g. from FileExplorer click), deactivate settings page
  useEffect(() => {
    if (tabState.activeTabId && activeSettingsPage !== null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setActiveSettingsPage(null)
    }
  }, [tabState.activeTabId]) // eslint-disable-line react-hooks/exhaustive-deps

  // When selectedVaultId changes, update directoryTree from vaultTrees and clear old tabs
  useEffect(() => {
    const vaultId = state.selectedVaultId
    // Guards the async dispatches below: if the vault is switched again before
    // a fetch resolves, its stale result must not overwrite state for the
    // vault the user is now on (see VAULT_TREE_LOADED vs. the older
    // vault-agnostic TREE_LOADED action in state/index.ts).
    let cancelled = false
    if (vaultId !== prevVaultId.current) {
      if (prevVaultId.current !== null) {
        // Save current tabs for the previous vault before clearing
        const prevId = prevVaultId.current
        vaultTabsCacheRef.current.set(prevId, {
          tabs: tabState.tabs
            .filter((t) => t.vaultId === prevId)
            .map((t) => ({ filePath: t.filePath, fileName: t.fileName })),
          activeTabId: tabState.activeTabId,
        })

        // Vault changed or was deleted — clear all tabs
        const graphTab = tabState.tabs.find((t) => t.filePath === '__graph__')
        tabDispatch({ type: 'CLEAR_ALL_TABS' })

        // Restore cached tabs for the new vault (if any)
        if (vaultId) {
          const cached = vaultTabsCacheRef.current.get(vaultId)
          if (cached && cached.tabs.length > 0) {
            for (const tab of cached.tabs) {
              tabDispatch({
                type: 'OPEN_TAB',
                payload: { vaultId, filePath: tab.filePath, fileName: tab.fileName },
              })
              // Fetch content for regular file tabs
              const tabId = `${vaultId}::${tab.filePath}`
              if (!tab.filePath.startsWith('__')) {
                apiClient.fetchFileContent(vaultId, tab.filePath).then(
                  (result) => {
                    if (cancelled) return
                    tabDispatch({
                      type: 'TAB_CONTENT_LOADED',
                      payload: { tabId, content: result.content, isBinary: result.isBinary },
                    })
                  },
                  () => {
                    if (cancelled) return
                    tabDispatch({ type: 'CLOSE_TAB', payload: { tabId } })
                  },
                )
              } else {
                tabDispatch({
                  type: 'TAB_CONTENT_LOADED',
                  payload: { tabId, content: '', isBinary: false },
                })
              }
            }
            // Restore active tab
            if (cached.activeTabId) {
              tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: cached.activeTabId } })
            }
          } else if (graphTab) {
            // No cached tabs but graph was open — re-open graph for new vault
            const vault = state.vaults.find((v) => v.id === vaultId)
            const graphTabName = vault ? `Graph — ${vault.name}` : 'Graph'
            tabDispatch({
              type: 'OPEN_TAB',
              payload: { vaultId, filePath: '__graph__', fileName: graphTabName },
            })
            const graphTabId = `${vaultId}::__graph__`
            tabDispatch({
              type: 'TAB_CONTENT_LOADED',
              payload: { tabId: graphTabId, content: '', isBinary: false },
            })
          }
        }
      }
      if (vaultId) {
        // If the tree is already loaded in vaultTrees, use it
        const existingTree = state.vaultTrees[vaultId]
        if (existingTree) {
          dispatch({ type: 'TREE_LOADED', payload: existingTree })
        } else if (apiClient) {
          // Fetch the tree
          dispatch({ type: 'LOADING_STARTED' })
          apiClient.fetchVaultTree(vaultId).then(
            (tree) => {
              if (cancelled) return
              dispatch({ type: 'TREE_LOADED', payload: tree })
              dispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree } })
            },
            (err) => {
              if (cancelled) return
              const error =
                err && typeof err === 'object' && 'code' in err && 'message' in err
                  ? { code: err.code as string, message: err.message as string }
                  : { code: 'INTERNAL_ERROR', message: t('vault.treeLoadError') }
              dispatch({ type: 'ERROR_OCCURRED', payload: error })
            },
          )
        }
      }
    }
    prevVaultId.current = vaultId
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.selectedVaultId, dispatch, tabDispatch])

  // Must stay AFTER the vault-switch effect above (it clears/restores tabs on a vault change; the
  // link's tab has to be opened after that so it wins).
  useDeepLink({ vaults: state.vaults, selectedVaultId: state.selectedVaultId, dispatch, tabDispatch, apiClient })
  // `obsidian://search`: select the vault, fill the panel (plain text, so a regex toggled earlier does not apply) and search.
  const handleProtocolSearch = (vaultId: string, query: string) => {
    const searchDispatch = getSearchDispatch()
    if (!searchDispatch) {
      showToast('error', translateNow('deepLink.invalid'))
      return
    }
    if (vaultId !== state.selectedVaultId) dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
    searchDispatch({ type: 'SET_QUERY', payload: query })
    searchDispatch({ type: 'SET_OPTION', payload: { key: 'caseSensitive', value: false } })
    searchDispatch({ type: 'SET_OPTION', payload: { key: 'regex', value: false } })
    window.dispatchEvent(new CustomEvent('slatebase:open-search'))
    if (query !== '') void performSearch(searchDispatch, apiClient, vaultId, { query, caseSensitive: false, regex: false })
  }
  const protocolAction = useProtocolAction({
    vaults: state.vaults,
    selectedVaultId: state.selectedVaultId,
    apiClient,
    tabDispatch,
    dispatch,
    openSearch: handleProtocolSearch,
    // `obsidian://choose-vault`: the vault list is the closest thing to Obsidian's vault manager.
    chooseVault: () => handleNavigate('my-vaults'),
  })
  const protocolPromptTexts = protocolAction.prompt === null ? null : buildProtocolPromptTexts(protocolAction.prompt, t)

  const handleLogout = useCallback(async () => {
    // The local session ends either way; a failed server call only means the server session lives on until it expires.
    try { await apiClient.logout() } catch (err) { warnFailure('logout', err, 'the server session was not ended') }
    apiClient.setCsrfToken(null)
    authDispatch({ type: 'LOGOUT' })
    localStorage.removeItem(LAST_VAULT_KEY)
    clearWorkspace()
  }, [authDispatch])

  function handleImportFile() { fileInputRef.current?.click() }
  function handleImportFolder() { folderInputRef.current?.click() }

  function handleCreateVault() {
    if (createVaultTriggerRef.current) {
      createVaultTriggerRef.current()
    }
  }

  function handleCreateFile() {
    if (!state.selectedVaultId) return
    // Trigger inline file creation in the FileExplorer
    if (createFileTriggerRef.current) {
      createFileTriggerRef.current()
    }
  }

  function handleCreateFolder() {
    if (!state.selectedVaultId) return
    if (createFolderTriggerRef.current) {
      createFolderTriggerRef.current()
    }
  }

  function handleCreateCanvas() {
    if (!state.selectedVaultId) return
    if (createCanvasTriggerRef.current) {
      createCanvasTriggerRef.current()
    }
  }

  function handleCreateBase() {
    if (!state.selectedVaultId) return
    const vaultId = state.selectedVaultId
    // Like Obsidian: in the folder of the note that is open (in this vault), else the vault root.
    const current = tabState.tabs.find((tab) => tab.id === tabState.activeTabId)
    const folderPath = current && current.vaultId === vaultId && current.filePath.includes('/') && !current.filePath.startsWith('__')
      ? current.filePath.slice(0, current.filePath.lastIndexOf('/'))
      : ''
    void (async () => {
      try {
        // The cached tree may be stale; the current one gives a collision-free name.
        const tree = await apiClient.fetchVaultTree(vaultId)
        const name = freeBaseName(findFolder(tree, folderPath), t('fileOps.newBaseName'))
        const filePath = folderPath ? `${folderPath}/${name}` : name
        await apiClient.saveFile(vaultId, filePath, STARTER_BASE_SOURCE)
        const newTree = await apiClient.fetchVaultTree(vaultId)
        dispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree: newTree } })
        setActiveSettingsPage(null)
        void openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, name)
      } catch (err) {
        showToast('error', extractErrorMessage(err, t('fileOps.baseCreateError')))
      }
    })()
  }

  function handleExportVault() {
    if (state.selectedVaultId) {
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      void exportVault(dispatch, apiClient, state.selectedVaultId, vault?.name)
    }
  }

  function handleOpenGraph() {
    if (!state.selectedVaultId) return
    // Check if a graph tab already exists for the current vault
    const existingGraphTab = tabState.tabs.find((t) => t.filePath === '__graph__' && t.vaultId === state.selectedVaultId)
    if (existingGraphTab) {
      // Activate existing graph tab
      setActiveSettingsPage(null)
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existingGraphTab.id } })
    } else {
      // Open new graph tab
      setActiveSettingsPage(null)
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const graphTabName = vault ? `Graph — ${vault.name}` : 'Graph'
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__graph__', fileName: graphTabName },
      })
      // Mark as loaded immediately (no content to fetch)
      const graphTabId = `${state.selectedVaultId}::__graph__`
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: graphTabId, content: '', isBinary: false },
      })
    }
  }

  function handleOpenActivity() {
    if (!state.selectedVaultId) return
    const existing = tabState.tabs.find((t) => t.filePath === '__view::activity' && t.vaultId === state.selectedVaultId)
    if (existing) {
      setActiveSettingsPage(null)
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existing.id } })
    } else {
      setActiveSettingsPage(null)
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const tabName = vault ? translateNow('commonUi.c_app_activityVault', { vault: vault.name }) : translateNow('commonUi.c_app_activity')
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__view::activity', fileName: tabName },
      })
      const tabId = `${state.selectedVaultId}::__view::activity`
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId, content: '', isBinary: false },
      })
    }
  }

  function handleOpenMail() {
    if (!state.selectedVaultId) return
    const existing = tabState.tabs.find((t) => t.filePath === '__view::mail' && t.vaultId === state.selectedVaultId)
    setActiveSettingsPage(null)
    if (existing) {
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existing.id } })
    } else {
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const tabName = vault ? translateNow('mailView.tabVault', { vault: vault.name }) : translateNow('mailView.tab')
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__view::mail', fileName: tabName },
      })
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: `${state.selectedVaultId}::__view::mail`, content: '', isBinary: false },
      })
    }
  }

  function handleOpenCalendar() {
    if (!state.selectedVaultId) return
    const existing = tabState.tabs.find((t) => t.filePath === '__view::calendar' && t.vaultId === state.selectedVaultId)
    setActiveSettingsPage(null)
    if (existing) {
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existing.id } })
    } else {
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const tabName = vault ? translateNow('calendar.tabVault', { vault: vault.name }) : translateNow('calendar.tab')
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__view::calendar', fileName: tabName },
      })
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: `${state.selectedVaultId}::__view::calendar`, content: '', isBinary: false },
      })
    }
  }

  function handleOpenOwnTracksPlaces() {
    if (!state.selectedVaultId) return
    const existing = tabState.tabs.find((t) => t.filePath === '__view::owntracks-places' && t.vaultId === state.selectedVaultId)
    setActiveSettingsPage(null)
    if (existing) {
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existing.id } })
    } else {
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const tabName = vault ? translateNow('ownTracksPlaces.tabVault', { vault: vault.name }) : translateNow('ownTracksPlaces.tab')
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__view::owntracks-places', fileName: tabName },
      })
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: `${state.selectedVaultId}::__view::owntracks-places`, content: '', isBinary: false },
      })
    }
  }

  function handleOpenWhatsApp() {
    if (!state.selectedVaultId) return
    const existing = tabState.tabs.find((t) => t.filePath === '__view::whatsapp' && t.vaultId === state.selectedVaultId)
    setActiveSettingsPage(null)
    if (existing) {
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existing.id } })
    } else {
      const vault = state.vaults.find((v) => v.id === state.selectedVaultId)
      const tabName = vault ? translateNow('whatsapp.tabVault', { vault: vault.name }) : translateNow('whatsapp.tab')
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: '__view::whatsapp', fileName: tabName },
      })
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: `${state.selectedVaultId}::__view::whatsapp`, content: '', isBinary: false },
      })
    }
  }

  /** Opens (or activates) a Lokaler_Graph tab centered on the given note. */
  function handleOpenLocalGraph(filePath: string) {
    if (!state.selectedVaultId) return
    const sentinelPath = '__local-graph::' + filePath
    const existingTab = tabState.tabs.find((t) => t.filePath === sentinelPath && t.vaultId === state.selectedVaultId)
    if (existingTab) {
      setActiveSettingsPage(null)
      tabDispatch({ type: 'ACTIVATE_TAB', payload: { tabId: existingTab.id } })
    } else {
      setActiveSettingsPage(null)
      const noteName = filePath.split('/').pop()?.replace(/\.md$/i, '') ?? filePath
      tabDispatch({
        type: 'OPEN_TAB',
        payload: { vaultId: state.selectedVaultId, filePath: sentinelPath, fileName: `${t('graph.localGraph.tabPrefix')} ${noteName}` },
      })
      const localGraphTabId = `${state.selectedVaultId}::${sentinelPath}`
      tabDispatch({
        type: 'TAB_CONTENT_LOADED',
        payload: { tabId: localGraphTabId, content: '', isBinary: false },
      })
    }
  }

  /** Opens or creates today's daily note for the active vault. */
  const handleDailyNote = useCallback(async () => {
    if (!state.selectedVaultId) {
      showToast('error', translateNow('commonUi.c_app_selectVault'))
      return
    }

    const vaultId = state.selectedVaultId
    // Load config from server (updates localStorage cache), falls back to cache
    const dailyDir = await loadDailyNotesConfigFromServer(apiClient, vaultId)

    try {
      const filePath = await dailyNoteService.openOrCreate(vaultId, dailyDir)
      const fileName = filePath.split('/').pop() ?? filePath
      setActiveSettingsPage(null)
      await openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, fileName)
      // Refresh file explorer tree (SSE vault:change excludes the triggering user)
      void reloadVaultTree(dispatch, apiClient, vaultId)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Tagesnotiz konnte nicht erstellt werden'
      showToast('error', message)
    }
  }, [state.selectedVaultId, tabDispatch, dispatch])

  /**
   * Opens the next/previous daily note relative to the active tab's date (if it
   * is itself a daily note) or relative to today otherwise.
   */
  const handleDailyNoteOffset = useCallback(async (offsetDays: number) => {
    if (!state.selectedVaultId) {
      showToast('error', translateNow('commonUi.c_app_selectVault'))
      return
    }

    const vaultId = state.selectedVaultId
    const dailyDir = await loadDailyNotesConfigFromServer(apiClient, vaultId)

    const activeTab = tabState.tabs.find((t) => t.id === tabState.activeTabId)
    const prefix = dailyDir ? `${dailyDir}/` : ''
    const relativePath = activeTab && activeTab.filePath.startsWith(prefix)
      ? activeTab.filePath.slice(prefix.length)
      : null
    // The note names follow the vault's format (daily-notes.json); a note that does not match counts as "not a daily note".
    let format: string | null = null
    try {
      format = (await apiClient.getVaultConfig(vaultId)).dailyNoteFormat
    } catch (err) {
      warnFailure('daily-note', err, 'the default note format applies')
    }
    const baseDateStr = (relativePath ? dailyNoteDate(relativePath, format) : null) ?? getTodayDateString()
    const targetDateStr = offsetDateString(baseDateStr, offsetDays)

    try {
      const filePath = await dailyNoteService.openOrCreate(vaultId, dailyDir, targetDateStr)
      const fileName = filePath.split('/').pop() ?? filePath
      setActiveSettingsPage(null)
      await openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, fileName)
      void reloadVaultTree(dispatch, apiClient, vaultId)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Tagesnotiz konnte nicht erstellt werden'
      showToast('error', message)
    }
  }, [state.selectedVaultId, tabState.tabs, tabState.activeTabId, tabDispatch, dispatch])

  useGlobalShortcuts({
    leftPanelSections: leftPanelState.sections,
    leftPanelDispatch,
    rightPanelSections: rightPanelState.sections,
    rightPanelDispatch,
    setShowRightPanel,
    setShowSidebar,
    tabs: tabState.tabs,
    activeTabId: tabState.activeTabId,
    tabDispatch,
    setSettingsOpen,
    onDailyNote: handleDailyNote,
    onNavigateBack: goBack,
    onNavigateForward: goForward,
  })

  /** Open a file from the sidebar panel (favorites or recent files). */
  const handleSidebarOpenFile = useCallback((vaultId: string, path: string) => {
    const fileName = path.split('/').pop() ?? path
    setActiveSettingsPage(null)
    // Switch vault if needed
    if (vaultId !== state.selectedVaultId) {
      dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
    }
    void openTab(tabDispatch, dispatch, apiClient, vaultId, path, fileName)
    setSidebarRefreshKey((v) => v + 1)
  }, [state.selectedVaultId, tabDispatch, dispatch])

  /** What decides the import folder: the clicked explorer folder, else the active tab's folder. */
  function importTargetInput(vaultId: string): ImportTargetInput {
    const tree = state.vaultTrees[vaultId] ?? null
    return {
      vaultId,
      focus: getExplorerFocus(),
      folderExists: (folder) => findFolder(tree, folder) !== undefined,
      activeTab: tabState.tabs.find((tab) => tab.id === tabState.activeTabId),
    }
  }

  function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (file && state.selectedVaultId) importFile(dispatch, apiClient, state.selectedVaultId, file, importTargetFolder(importTargetInput(state.selectedVaultId)))
    event.target.value = ''
  }

  function handleFolderSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const files = event.target.files
    if (files && files.length > 0 && state.selectedVaultId) importFolder(dispatch, apiClient, state.selectedVaultId, files, importTargetFolder(importTargetInput(state.selectedVaultId)))
    event.target.value = ''
  }

  /** Open a settings page as a tab (or activate if already open). */
  function handleNavigate(page: AppPage) {
    setOpenSettingsPages((prev) => prev.includes(page) ? prev : [...prev, page])
    setActiveSettingsPage(page)
  }

  /** Close a settings tab. */
  function handleCloseSettingsTab(page: AppPage) {
    setOpenSettingsPages((prev) => {
      const next = prev.filter((p) => p !== page)
      if (activeSettingsPage === page) {
        setActiveSettingsPage(next.length > 0 ? (next[next.length - 1] ?? null) : null)
      }
      return next
    })
  }

  function renderSettingsPage(page: AppPage) {
    switch (page) {
      case 'my-vaults': return <MyVaultsPage apiClient={apiClient} />
      case 'chat':
        if (!isEnabled('chat')) return <FeatureDisabledHint featureName="Chat" />
        return <ChatPage />
      case 'admin-users': return <AdminUsersPage apiClient={apiClient} />
      case 'admin-vaults': return <AdminVaultsPage apiClient={apiClient} />
      case 'admin-config': return <AdminConfigPage apiClient={apiClient} />
      case 'admin-audit': return <AdminAuditPage />
      case 'admin-logs': return <AdminLogsPage />
      case 'mcp-tokens':
        if (!isEnabled('mcp')) return <FeatureDisabledHint featureName="MCP" />
        return <McpTokensPage apiClient={apiClient} />
      case 'plugins':
        if (!isEnabled('obsidian-plugin-compat')) return <FeatureDisabledHint featureName={translateNow('commonUi.c_app_pluginCompat')} />
        return state.selectedVaultId
          ? <PluginManagementPage apiClient={apiClient} vaultId={state.selectedVaultId} />
          : <div style={{ padding: 24, color: 'var(--text-subtle)' }}>{t('common.noSelection')}</div>
      case 'trash':
        return state.selectedVaultId
          ? <TrashView vaultId={state.selectedVaultId} apiClient={apiClient} />
          : <div style={{ padding: 24, color: 'var(--text-subtle)' }}>{t('common.noSelection')}</div>
      default: return null
    }
  }

  const isShowingSettings = activeSettingsPage !== null
  // Unsplit layout: the single pane's file tabs sit in the top row (as before
  // Split Panes); pane-local tab bars appear only once the editor is split.
  const singlePaneId = paneTree.root.kind === 'pane' ? paneTree.root.id : null
  const singleStacked = paneTree.root.kind === 'pane' && paneTree.root.stacked === true
  const user = authState.user
  const selectedVault = state.vaults.find((v) => v.id === state.selectedVaultId) ?? null
  const activeTab = tabState.tabs.find((tab) => tab.id === tabState.activeTabId) ?? null
  const selectedVaultName = selectedVault?.name ?? ''

  // ─── Document-derived panel data (Outline/Links/Tags/Properties) ──────────
  // Shared across whichever side panel currently hosts these views — see SidePanel.tsx.
  const documentContent = activeTab && !activeTab.isBinary && !isVirtualTabPath(activeTab.filePath) ? (activeTab.editBuffer ?? activeTab.content) : null
  const documentPath = activeTab && !activeTab.isBinary && !isVirtualTabPath(activeTab.filePath) ? activeTab.filePath : null

  const documentPanelData = useDocumentPanelData({
    documentContent,
    documentPath,
    vaultId: state.selectedVaultId,
    apiClient,
    directoryTree: state.directoryTree,
  })

  // Publish the active document's link counts for the status bar (StatusBar
  // reads them via useLinkCounts() rather than as a prop — see
  // linkCountsBridge.ts for why).
  useEffect(() => {
    publishLinkCounts(documentContent === null ? null : {
      forward: documentPanelData.state.links.forward.length,
      backlinks: documentPanelData.state.links.backlinks.length,
      backlinksLoading: documentPanelData.state.links.backlinksLoading,
    })
  }, [documentContent, documentPanelData.state.links])

  const handleLinkClick = useCallback((target: string, resolved: boolean) => {
    if (!resolved || !state.selectedVaultId) return
    // LinksView passes the resolved vault path; only a bare note name still needs its extension
    const filePath = /\.(md|canvas|base)$/i.test(target) ? target : `${target}.md`
    const parts = filePath.split('/')
    const fileName = parts[parts.length - 1] ?? filePath
    void openTab(tabDispatch, dispatch, apiClient, state.selectedVaultId, filePath, fileName)
  }, [state.selectedVaultId, tabDispatch, dispatch])

  const handleFileClick = useCallback((filePath: string) => {
    if (!state.selectedVaultId) return
    const parts = filePath.split('/')
    const fileName = parts[parts.length - 1] ?? filePath
    void openTab(tabDispatch, dispatch, apiClient, state.selectedVaultId, filePath, fileName)
  }, [state.selectedVaultId, tabDispatch, dispatch])

  /**
   * Converts an Ungelinkte_Erwähnung into a real wikilink (Requirement 2.7).
   * The backend's `vault:change` broadcast excludes the triggering user (so a
   * tab doesn't reload itself after its own edit) — but that write targets a
   * *different* file than the one currently open, so this session would never
   * otherwise hear about it. Re-run the search directly instead of waiting for
   * a realtime event that will never arrive here.
   */
  async function handleLinkMention(entry: UnlinkedMentionEntry): Promise<void> {
    const vaultId = state.selectedVaultId
    const path = documentPath
    if (!vaultId || !path) return
    const baseName = path.split('/').pop()?.replace(/\.md$/i, '') ?? path
    try {
      await linkUnlinkedMention(apiClient, vaultId, entry, baseName)
      void loadUnlinkedMentions(documentPanelData.dispatch, apiClient, vaultId, path, state.directoryTree)
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err)
      showToast('error', message)
    }
  }

  const handleSearchNavigate = useCallback((targetVaultId: string, filePath: string, _line: number) => {
    if (targetVaultId !== state.selectedVaultId) {
      dispatch({ type: 'VAULT_SELECTED', payload: targetVaultId })
    }
    const parts = filePath.split('/')
    const fileName = parts[parts.length - 1] ?? filePath
    void openTab(tabDispatch, dispatch, apiClient, targetVaultId, filePath, fileName)
  }, [state.selectedVaultId, dispatch, tabDispatch])

  const documentPanelProps: SidePanelDocumentProps = {
    outline: documentPanelData.state.outline,
    links: documentPanelData.state.links,
    tags: documentPanelData.state.tags,
    footnotes: documentPanelData.state.footnotes,
    hasDocument: documentContent !== null,
    onHeadingClick: documentPanelData.onHeadingClick,
    onHeadingJump: documentPanelData.onHeadingJump,
    onHeadingFold: documentPanelData.onHeadingFold,
    onLinkClick: handleLinkClick,
    onTagClick: documentPanelData.onTagClick,
    onTagRename: documentPanelData.onTagRename,
    onFileClick: handleFileClick,
    onFootnoteClick: documentPanelData.onHeadingClick,
    onLinkMention: handleLinkMention,
    activeFilePath: documentPath,
  }

  const searchProps: SidePanelSearchProps = {
    vaults: state.vaults,
    selectedVaultId: state.selectedVaultId,
    hasWriteAccess: selectedVault?.permission === 'owner' || selectedVault?.permission === 'write',
    onNavigateToResult: handleSearchNavigate,
  }

  const handleMoveBuiltinView = useCallback((viewId: PanelViewId, targetSide: 'left' | 'right') => {
    if (targetSide === 'left') {
      rightPanelDispatch({ type: 'REMOVE_VIEW', viewId })
      leftPanelDispatch({ type: 'ADD_VIEW', viewId })
    } else {
      leftPanelDispatch({ type: 'REMOVE_VIEW', viewId })
      rightPanelDispatch({ type: 'ADD_VIEW', viewId })
    }
  }, [leftPanelDispatch, rightPanelDispatch])

  // Breadcrumb (Requirement 7.5): only for real file tabs, not the graph tab or plugin views.
  const breadcrumbFilePath = activeTab && isBreadcrumbPath(activeTab.filePath)
    ? activeTab.filePath
    : null

  // Auto-reveal effect (Requirement 4) — depends on `activeTab?.id` (a stable string,
  // unlike the `tabState.tabs` array which gets a new identity on every edit-buffer
  // keystroke) so it only re-fires when the active tab itself changes.
  //
  // FileExplorer only mounts (and listens for `slatebase:reveal-file`) while its own
  // tab is the active view of its panel section, so — same as the manual
  // `file-explorer:reveal-active-file` command and FavoritesView's "reveal in
  // explorer" action — we must switch that section's active view to 'explorer'
  // (and make its panel visible) before dispatching, or the event would be
  // silently dropped. requestReveal (revealFileBridge.ts) also survives the case
  // where FileExplorer hasn't finished (re)mounting yet when we dispatch.
  useEffect(() => {
    if (!explorerFollowActiveFile || !activeTab) return
    // A drawer must not pop open by itself on every tab change.
    if (isMobileLayout) return
    if (isVirtualTabPath(activeTab.filePath)) return
    const rightSection = rightPanelState.sections.find((s) => s.viewIds.includes('explorer'))
    if (rightSection) {
      // Must ensure the panel hosting 'explorer' is visible before dispatching the reveal event below.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (!showRightPanel) setShowRightPanel(true)
      rightPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: rightSection.id, viewId: 'explorer' })
    } else {
      const leftSection = leftPanelState.sections.find((s) => s.viewIds.includes('explorer'))
      if (leftSection) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- see above
        if (!showSidebar) setShowSidebar(true)
        leftPanelDispatch({ type: 'SET_ACTIVE_VIEW', sectionId: leftSection.id, viewId: 'explorer' })
      }
    }
    requestReveal(activeTab.filePath)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [explorerFollowActiveFile, activeTab?.id])

  const handleBreadcrumbSegmentClick = useCallback((folderPath: string, vaultId?: string) => {
    if (!showSidebar) setShowSidebar(true)
    requestReveal(folderPath, 'folder', vaultId)
  }, [showSidebar])

  // ── Split Panes: id generation + cross-pane tab move ──
  const handleMoveTabToPane = useCallback(
    (fromPaneId: string, toPaneId: string, tabId: string, toIndex?: number) => {
      paneTreeDispatch({ type: 'MOVE_TAB_TO_PANE', payload: { fromPaneId, toPaneId, tabId, toIndex } })
    },
    [paneTreeDispatch],
  )

  // Plugin workspace-shim splits (createLeafBySplit / splitActiveLeaf /
  // getLeaf('split')) request a real pane split through the module-level
  // pane-split bridge. We split the ACTIVE pane; SPLIT_PANE makes the new empty
  // pane active, so the plugin's subsequent setViewState routes its view into
  // it via the useTabContext bridge. The active pane id is read from a ref so
  // the subscription mounts once and never captures a stale value.
  const activePaneIdRef = useRef(paneTree.activePaneId)
  useEffect(() => {
    activePaneIdRef.current = paneTree.activePaneId
  }, [paneTree.activePaneId])
  useEffect(() => {
    const handleSplit = (direction: SplitDirection) => {
      paneTreeDispatch({
        type: 'SPLIT_PANE',
        payload: { paneId: activePaneIdRef.current, direction, newPaneId: generatePaneId() },
      })
    }
    onRequestPaneSplit(handleSplit)
    return () => { offRequestPaneSplit(handleSplit) }
  }, [paneTreeDispatch])

  // The reverse direction: publish every pane tree so the plugin workspace
  // shim can mirror it into rootSplit / leaf.parent / getLayout().
  useEffect(() => {
    publishPaneLayout(paneTree)
  }, [paneTree])

  const settingsTabs: SettingsTabDescriptor[] = openSettingsPages.map((page) => {
    const isActive = isShowingSettings && page === activeSettingsPage
    const pageLabel = t(PAGE_LABEL_KEYS[page] as Parameters<typeof t>[0])
    return {
      key: page,
      label: pageLabel,
      icon: PAGE_ICONS[page],
      isActive,
      onActivate: () => setActiveSettingsPage(page),
      onClose: () => handleCloseSettingsTab(page),
      closeAriaLabel: t('tabs.closePageAriaLabel', { name: pageLabel }),
      closeTitle: t('common.close'),
    }
  })

  // Built once and placed either before the editor pane or after the right
  // panel, so switching sides is a move in the DOM rather than a second copy
  // of this prop list. The palette/switcher/random-note/insert-template
  // buttons go through the same window events the keyboard shortcuts and the
  // command palette use, so the button and the command are one code path.
  const toolbarElement = (
    <SidebarToolbar
      vaultId={state.selectedVaultId}
      vaultPermission={selectedVault?.permission}
      onImportFile={handleImportFile}
      onImportFolder={handleImportFolder}
      onExportVault={handleExportVault}
      onNavigate={handleNavigate}
      onOpenGraph={handleOpenGraph}
      onOpenTrash={() => handleNavigate('trash')}
      onDailyNote={handleDailyNote}
      onOpenSettings={() => setSettingsOpen(true)}
      onOpenCommandPalette={() => window.dispatchEvent(new CustomEvent('slatebase:open-command-palette'))}
      onOpenQuickSwitcher={() => window.dispatchEvent(new CustomEvent('slatebase:open-quick-switcher'))}
      onOpenRandomNote={() => window.dispatchEvent(new CustomEvent('slatebase:open-random-note'))}
      onInsertTemplate={() => window.dispatchEvent(new CustomEvent('slatebase:insert-template'))}
      onToggleDictation={() => window.dispatchEvent(new CustomEvent('slatebase:toggle-dictation'))}
      onOpenWhatsApp={handleOpenWhatsApp}
      isAdmin={user?.role === 'admin'}
      isVaultOwner={selectedVault?.permission === 'owner'}
      globalUnreadCount={globalUnreadCount}
    />
  )

  return (
    // PluginProvider wraps the entire vault view below, and third-party plugin
    // code (view.getDisplayText()/getIcon() overrides, onLayoutReady callbacks,
    // etc.) runs inside it on every vault switch and plugin toggle. A plugin
    // bug there is an uncaught error with no boundary above it otherwise —
    // React's default is to unmount the whole tree, which reads as the app
    // having crashed. This boundary contains that to a "something went wrong"
    // panel instead, with a reload button to recover.
    <ErrorBoundary
      onError={(error, errorInfo) => {
        console.error('[App] Plugin system crashed — a plugin threw an uncaught error:', error, errorInfo)
      }}
      fallback={
        <div className="app-loading" role="alert" style={{ flexDirection: 'column', gap: 12 }}>
          <span>{translateNow('commonUi.c_app_pluginError')}</span>
          <button type="button" onClick={() => window.location.reload()}>{translateNow('commonUi.c_app_reload')}</button>
        </div>
      }
    >
    <PluginProvider
      vaultId={state.selectedVaultId}
      vaultName={selectedVaultName}
      apiClient={apiClient}
      directoryTree={state.directoryTree}
      tabState={tabState}
    >
    {/* app-container: Obsidian-parity marker class — real Obsidian's outermost
        app div carries this class, and some plugins (e.g. Calendar's Svelte
        popovers via a `portal` action) document.querySelector for it to
        teleport floating UI to a guaranteed-visible root. No visual/behavioral
        effect in Slatebase itself — see mod-vertical/mod-root and
        workspace-tab-container above for the same pattern. */}
    <a href="#main-content" className="skip-link">{t('common.skipToContent')}</a>
    <div className="app app-container">
      <ConfirmModal
        open={protocolAction.prompt !== null}
        title={protocolPromptTexts?.title ?? ''}
        message={protocolPromptTexts?.message ?? ''}
        confirmLabel={protocolPromptTexts?.confirmLabel ?? ''}
        variant="primary"
        onConfirm={protocolAction.confirm}
        onCancel={protocolAction.cancel}
      />
      <DialogHost />
      <CommandPaletteContainer
        onNavigate={handleNavigate}
        onCreateVault={handleCreateVault}
        onCreateFile={handleCreateFile}
        onCreateFolder={handleCreateFolder}
        onCreateCanvas={handleCreateCanvas}
        onCreateBase={handleCreateBase}
        onImportFile={handleImportFile}
        onImportFolder={handleImportFolder}
        onExportVault={handleExportVault}
        onOpenGraph={handleOpenGraph}
        onOpenActivity={handleOpenActivity}
        onOpenMail={handleOpenMail}
        onOpenCalendar={handleOpenCalendar}
        onOpenOwnTracksPlaces={handleOpenOwnTracksPlaces}
        onOpenWhatsApp={handleOpenWhatsApp}
        onOpenLocalGraph={handleOpenLocalGraph}
        onDailyNote={handleDailyNote}
        onDailyNoteOffset={handleDailyNoteOffset}
        showSidebar={showSidebar}
        showRightPanel={showRightPanel}
        onToggleSidebar={() => setShowSidebar((v) => !v)}
        onToggleRightPanel={() => setShowRightPanel((v) => !v)}
        onOpenSettings={(nav) => {
          setSettingsInitialNav(nav)
          setSettingsOpen(true)
        }}
        onLogout={handleLogout}
        onToggleTheme={async () => {
          // Flip what is shown: a user on 'system' may be shown the vault's base theme (appearance.json).
          const shown = resolveColorScheme(authState.user?.colorScheme ?? 'system', getAppearanceValue('theme'))
          const next = shown === 'dark' ? 'light' : 'dark'
          try {
            const updatedUser = await apiClient.updateProfile({ colorScheme: next })
            authDispatch({ type: 'PROFILE_UPDATED', payload: { user: updatedUser } })
          } catch (err) { toastFailure('color-scheme', err) }
        }}
      />
      {/* Unified Settings Panel (renders as fixed overlay when open) */}
      <SettingsPanel open={settingsOpen} onClose={() => setSettingsOpen(false)} initialNav={settingsInitialNav} />
      {/* Public link dialog */}
      {publicShareTarget && (
        <PublicShareDialog
          apiClient={apiClient}
          vaultId={publicShareTarget.vaultId}
          filePath={publicShareTarget.filePath}
          onClose={() => setPublicShareTarget(null)}
        />
      )}
      {/* Version Browser Modal */}
      {versionBrowserTarget && (
        <div className="version-browser-modal-overlay" onClick={() => setVersionBrowserTarget(null)}>
          <div className="version-browser-modal" onClick={(e) => e.stopPropagation()}>
            <div className="version-browser-modal__header">
              <span className="version-browser-modal__title">Versionen — {versionBrowserTarget.filePath}</span>
              <button
                type="button"
                className="version-browser-modal__close"
                onClick={() => setVersionBrowserTarget(null)}
                aria-label={translateNow('commonUi.c_app_close')}
              >
                <X size={16} />
              </button>
            </div>
            <VersionBrowser
              vaultId={versionBrowserTarget.vaultId}
              filePath={versionBrowserTarget.filePath}
              currentContent={
                activeTab && activeTab.vaultId === versionBrowserTarget.vaultId && activeTab.filePath === versionBrowserTarget.filePath
                  ? (activeTab.editBuffer ?? activeTab.content)
                  : ''
              }
              apiClient={apiClient}
              onRestore={() => {
                // Reload the tab content after restore if it matches the active tab
                if (activeTab && activeTab.vaultId === versionBrowserTarget.vaultId && activeTab.filePath === versionBrowserTarget.filePath) {
                  apiClient.fetchFileContent(versionBrowserTarget.vaultId, versionBrowserTarget.filePath).then((result) => {
                    tabDispatch({
                      type: 'TAB_CONTENT_LOADED',
                      payload: { tabId: activeTab.id, content: result.content, isBinary: result.isBinary },
                    })
                  }).catch((err: unknown) => toastFailure('version-restore', err))
                }
                setVersionBrowserTarget(null)
              }}
            />
          </div>
        </div>
      )}
      <input ref={fileInputRef} type="file" style={{ display: 'none' }} onChange={handleFileSelected} aria-hidden="true" tabIndex={-1} />
      <input ref={folderInputRef} type="file"
        webkitdirectory=""
        style={{ display: 'none' }} onChange={handleFolderSelected} aria-hidden="true" tabIndex={-1} />

      {state.loading && (
        <div className="app-loading" role="status" aria-live="polite">
          <span className="app-loading-spinner" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      )}
      {state.error && (
        <div className="app-error" role="alert">
          {t('common.errorWithCode', { code: state.error.code, message: state.error.message })}
        </div>
      )}

      <main id="main-content" className="app-main app-main--vault-view">
        {/* workspace-split/mod-vertical/mod-root: Obsidian-parity marker classes some
            community plugins (e.g. Editing Toolbar's fullscreen-focus) query for via
            document.querySelector to find the workspace root — no visual/behavioral
            effect in Slatebase itself. Deliberately duplicates the same classes the
            WorkspaceShim stamps on its hidden off-screen container (see workspace-shim.ts
            containerEl): plugins that portal *visible* UI via `.workspace-split` need a
            real, on-screen node, not the shim's 0x0 stub. React mounts #root before the
            plugin system runs, so this element is earlier in document order and wins any
            document.querySelector('.workspace-split') lookup over the shim's hidden one. */}
        <div className={`app-vault-layout mod-vertical mod-root workspace-split${toolbarPrefs.visible && toolbarPrefs.position === 'right' ? ' app-vault-layout--toolbar-right' : ''}`}>

          {/* ── Sidebar ── */}
          {(showSidebar || isMobileLayout) && (
            <aside
              className={`app-sidebar${isMobileLayout ? ` app-sidebar--overlay${showSidebar ? ' app-sidebar--open' : ''}` : ''}`}
              style={isMobileLayout ? undefined : { width: sidebar.width }}
              inert={isMobileLayout && !showSidebar}
            >
              <div className="app-sidebar-header">
                <div className="app-logo">
                  <SlatebaseLogo size={26} className="app-logo-icon" />
                  <span className="app-title">Slatebase</span>
                  {!versionInfo.loading && versionInfo.installed && versionInfo.installed !== 'development' && (
                    <span className="app-version">v{versionInfo.installed}</span>
                  )}
                  {versionInfo.mismatch && (
                    <span
                      className="app-version-mismatch"
                      title={translateNow('commonUi.c_app_versionMismatch')}
                    >
                      Versions-Mismatch
                    </span>
                  )}
                  {versionInfo.latest && (
                    <a
                      href={versionInfo.latestUrl ?? '#'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="app-version-update"
                      title={translateNow('commonUi.c_app_updateAvailable', { version: versionInfo.latest })}
                    >
                      (neu: v{versionInfo.latest})
                    </a>
                  )}
                </div>
                <div className="app-sidebar-header-actions">
                  <RealtimeConnectionIndicator />
                  <UserMenu
                    onNavigate={handleNavigate}
                    onOpenSettings={() => { setSettingsInitialNav(undefined); setSettingsOpen(true) }}
                    onLogout={handleLogout}
                    hasVaultSelected={state.selectedVaultId !== null}
                    onImportFile={handleImportFile}
                    onImportFolder={handleImportFolder}
                    onExportVault={handleExportVault}
                  />
                </div>
              </div>

              <div className="app-sidebar-body">
                <SidePanel
                  side="left"
                  width={sidebar.width}
                  vaultId={state.selectedVaultId}
                  onOpenFile={handleSidebarOpenFile}
                  renderExplorer={() => (
                    <FileExplorer
                      onRegisterCreateFile={handleRegisterCreateFile}
                      onRegisterCreateFolder={handleRegisterCreateFolder}
                      onRegisterCreateVault={handleRegisterCreateVault}
                      onRegisterCreateCanvas={handleRegisterCreateCanvas}
                      onOpenVersions={(vaultId, filePath) => setVersionBrowserTarget({ vaultId, filePath })}
                    />
                  )}
                  refreshKey={sidebarRefreshKey}
                  documentPanel={documentPanelProps}
                  search={searchProps}
                  onMoveBuiltinView={handleMoveBuiltinView}
                />
              </div>
            </aside>
          )}

          {/* ── Sidebar Resize Handle (drawers have a fixed width) ── */}
          {showSidebar && !isMobileLayout && (
            <div
              className="resize-handle"
              onPointerDown={sidebar.onPointerDown}
              onKeyDown={sidebar.onKeyDown}
              title={t('resize.adjustWidth')}
              role="separator"
              aria-orientation="vertical"
              aria-valuenow={sidebar.width}
              aria-valuemin={sidebar.min}
              aria-valuemax={sidebar.max}
              aria-label={t('resize.adjustWidth')}
              tabIndex={0}
            />
          )}

          {/* ── Toolbar (docked left or right of the editor, per toolbarStore) ── */}
          {toolbarPrefs.visible && toolbarPrefs.position === 'left' && toolbarElement}

          {/* ── Main Content ── */}
          {/* workspace-tab-container: Obsidian-parity marker class — see mod-vertical/mod-root
              note above. Some plugins requestFullscreen() this element by selector. */}
          <section className="app-content workspace-tab-container">
            {/* Settings-page tab bar in one
                row. While unsplit (or while a settings page hides the panes)
                this row also carries the file tabs; once split, each pane
                shows its own bar instead (see renderPane below). */}
            <div className="tab-bar-row">
              <TabBar
                settingsTabs={settingsTabs}
                isShowingSettings={isShowingSettings}
                onActivateFileTab={() => setActiveSettingsPage(null)}
                showFileTabs={isShowingSettings || (singlePaneId !== null && !singleStacked)}
                // Pane-aware drag keeps "drop a tab on a pane edge to split"
                // working from the top row in the unsplit layout.
                {...(singlePaneId !== null && { paneId: singlePaneId, onMoveTabToPane: handleMoveTabToPane })}
              />
            </div>

            {/* Back/forward, breadcrumb and the pane menu share the row below the tabs. */}
            {(singlePaneId !== null || isShowingSettings) && (
            <EditorHeaderRow showPaneMenu={!isShowingSettings}>
              {!isShowingSettings && singlePaneId !== null && breadcrumbFilePath !== null && selectedVault && (
                <Breadcrumb
                  vaultName={selectedVault.name}
                  filePath={breadcrumbFilePath}
                  onSegmentClick={handleBreadcrumbSegmentClick}
                  {...(activeTab && !activeTab.isBinary
                    && !activeTab.filePath.startsWith('__')
                    && !activeTab.fileName.endsWith('.canvas')
                    ? {
                        mode: activeTab.mode,
                        onModeChange: (mode) => tabDispatch({ type: 'SET_MODE', payload: { tabId: activeTab.id, mode } }),
                        // A base toggles between its rendered view and its YAML source.
                        ...(activeTab.fileName.endsWith('.base') && isEnabled('bases') ? { modes: BASE_BREADCRUMB_MODES } : {}),
                      }
                    : {})}
                />
              )}
            </EditorHeaderRow>
            )}

            {/* Content: settings page or vault editor */}
            {isShowingSettings ? (
              <div className="tab-content" style={{ overflow: 'auto' }}>
                <Suspense fallback={<PageLoadingFallback />}>
                  {renderSettingsPage(activeSettingsPage!)}
                </Suspense>
              </div>
            ) : (
              <>
                <ErrorBoundary>
                  <PaneTreeView
                    tree={paneTree}
                    dispatch={paneTreeDispatch}
                    resizeLabel={t('resize.adjustWidth')}
                    generatePaneId={generatePaneId}
                    renderPane={(pane) => (
                      <PaneTabProvider paneId={pane.id}>
                        {/* Once split, each pane shows its OWN file-tab bar; a tab
                            dragged onto another pane's bar (or a pane edge) moves
                            there. Unsplit, the top row carries the tabs. */}
                        {singlePaneId === null && !pane.stacked && (
                          <TabBar
                            settingsTabs={[]}
                            isShowingSettings={false}
                            onActivateFileTab={() => setActiveSettingsPage(null)}
                            paneId={pane.id}
                            onMoveTabToPane={handleMoveTabToPane}
                          />
                        )}
                        {singlePaneId === null && (
                          <PaneHeader
                            pane={pane}
                            vaults={state.vaults}
                            basesEnabled={isEnabled('bases')}
                            onSegmentClick={handleBreadcrumbSegmentClick}
                            onModeChange={(tabId, mode) => paneTreeDispatch({ type: 'PANE_TAB_ACTION', payload: { paneId: pane.id, action: { type: 'SET_MODE', payload: { tabId, mode } } } })}
                          />
                        )}
                        {pane.stacked ? (
                          <StackedTabs
                            onActivate={() => setActiveSettingsPage(null)}
                            renderContent={() => (
                              <ErrorBoundary>
                                <TabContent />
                              </ErrorBoundary>
                            )}
                          />
                        ) : (
                          <ErrorBoundary>
                            <TabContent />
                          </ErrorBoundary>
                        )}
                      </PaneTabProvider>
                    )}
                  />
                </ErrorBoundary>
              </>
            )}
          </section>

          {/* ── Right Panel + Resize ── */}
          {(showRightPanel || isMobileLayout) && (
            <>
              {!isMobileLayout && (
              <div
                className="resize-handle"
                onPointerDown={rightPanel.onPointerDown}
                onKeyDown={rightPanel.onKeyDown}
                title={t('resize.adjustWidth')}
                role="separator"
                aria-orientation="vertical"
                aria-valuenow={rightPanel.width}
                aria-valuemin={rightPanel.min}
                aria-valuemax={rightPanel.max}
                aria-label={t('resize.adjustWidth')}
                tabIndex={0}
              />
              )}
              <aside
                className={`app-right-panel${isMobileLayout ? ` app-right-panel--overlay${showRightPanel ? ' app-right-panel--open' : ''}` : ''}`}
                style={isMobileLayout ? undefined : { width: rightPanel.width }}
                inert={isMobileLayout && !showRightPanel}
              >
                <PluginViewPanel />
                <SidePanel
                  side="right"
                  width={rightPanel.width}
                  vaultId={state.selectedVaultId}
                  onOpenFile={handleSidebarOpenFile}
                  renderExplorer={() => (
                    <FileExplorer
                      onRegisterCreateFile={handleRegisterCreateFile}
                      onRegisterCreateFolder={handleRegisterCreateFolder}
                      onRegisterCreateVault={handleRegisterCreateVault}
                      onRegisterCreateCanvas={handleRegisterCreateCanvas}
                      onOpenVersions={(vaultId, filePath) => setVersionBrowserTarget({ vaultId, filePath })}
                    />
                  )}
                  refreshKey={sidebarRefreshKey}
                  documentPanel={documentPanelProps}
                  search={searchProps}
                  onMoveBuiltinView={handleMoveBuiltinView}
                />
              </aside>
            </>
          )}

          {toolbarPrefs.visible && toolbarPrefs.position === 'right' && toolbarElement}

          {/* Backdrop behind an open drawer: a tap outside closes it */}
          {isMobileLayout && (showSidebar || showRightPanel) && (
            <div className="app-drawer-backdrop" onClick={closeDrawers} data-testid="drawer-backdrop" aria-hidden="true" />
          )}

          {/* Toggle right panel */}
          <button
            className={`right-panel-toggle${showRightPanel ? ' right-panel-toggle--active' : ''}`}
            onClick={() => setShowRightPanel((v) => !v)}
            title={showRightPanel ? t('rightPanel.hide') : t('rightPanel.show')}
            type="button"
            aria-pressed={showRightPanel}
          >
            <PanelRight size={15} />
          </button>

          {/* Toggle left panel (sidebar) */}
          <button
            className={`left-panel-toggle${showSidebar ? ' left-panel-toggle--active' : ''}`}
            onClick={() => setShowSidebar((v) => !v)}
            title={showSidebar ? t('rightPanel.hide') : t('rightPanel.show')}
            type="button"
            aria-pressed={showSidebar}
          >
            <PanelLeft size={15} />
          </button>
        </div>
        {statusBarVisible && <StatusBar />}
        <ThemeLifecycle />
        <AppConfigLifecycle />
        <AppearanceLifecycle />
        <GraphConfigLifecycle />
        <BookmarksLifecycle />
        <HotkeysLifecycle />
        <WorkspacesLifecycle />
        <SnippetLifecycle />
        {isEnabled('companion') && !isMobileLayout && state.selectedVaultId !== null && (
          <CompanionOverlay
            key={state.selectedVaultId}
            vaultId={state.selectedVaultId}
            apiClient={apiClient}
            onOpenDailyNote={() => { void handleDailyNote() }}
            onOpenNote={(path, heading) => {
              const vaultId = state.selectedVaultId
              if (vaultId === null) return
              setActiveSettingsPage(null)
              void openTab(tabDispatch, dispatch, apiClient, vaultId, path, path.split('/').pop() ?? path).then(() => {
                if (heading !== undefined) requestAnchorJump(`${vaultId}::${path}`, { kind: 'heading', text: heading })
              })
            }}
          />
        )}
        {isEnabled('chat') && isEnabled('chat-video') && (
          <CallOverlay apiClient={apiClient} />
        )}
        {isEnabled('voice-transcription') && (
          <DictationIndicator vaultId={state.selectedVaultId} apiClient={apiClient} />
        )}
        <AudioRecorderIndicator />
        <PluginLeafEditors vaultId={state.selectedVaultId} apiClient={apiClient} directoryTree={state.directoryTree} />
      </main>
    </div>
    </PluginProvider>
    </ErrorBoundary>
  )
}

/**
 * Connects I18nProvider to the auth state so locale follows the user's profile.
 * Also applies the user's color scheme preference to the document root.
 * Before login: browser language detection. After login: user.preferredLanguage.
 */
function I18nBridge({ children }: { children: React.ReactNode }) {
  const { authState } = useAuthContext()
  const userLocale = authState.user?.preferredLanguage ?? null
  // The user's own choice wins; the vault's base theme (appearance.json) decides only for users on 'system'.
  const vaultTheme = useAppearanceValue('theme')
  const colorScheme = resolveColorScheme(authState.user?.colorScheme ?? 'system', vaultTheme)

  // Apply color scheme to <html> element
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', colorScheme)
  }, [colorScheme])

  return (
    <I18nProvider userLocale={userLocale}>
      <ObsidianLocaleSync />
      {children}
    </I18nProvider>
  )
}

/**
 * Syncs the active i18n locale to localStorage("language") and moment.locale().
 * Obsidian plugins (e.g. Calendar) read localStorage("language") to determine
 * which moment locale to activate. This ensures the plugin locale always matches
 * the user's chosen language, not the browser default.
 *
 * Runs in a layout effect, not a passive one: some plugins (e.g. Excalidraw)
 * read localStorage("language") exactly once, synchronously, at plugin-bundle
 * evaluation time — a top-level `const LOCALE = getLanguage()` baked into their
 * module scope, never re-read later. React guarantees every layout effect in a
 * commit runs before any passive effect in that same commit, so a plain
 * useEffect here could lose the race against PluginProvider's own useEffect
 * (which kicks off plugin loading) when both mount together in one commit —
 * e.g. a hard reload straight into an open vault. That left plugin bundles
 * permanently English for the rest of the session even though the account is
 * set to German, since the plugin's cached LOCALE never gets recomputed after
 * a later locale change. useLayoutEffect closes that race.
 */
function ObsidianLocaleSync() {
  const { locale } = useTranslation()

  useLayoutEffect(() => {
    // Sync to localStorage — plugins read this via localStorage.getItem("language")
    localStorage.setItem('language', locale)

    // Also update the global moment locale so new moment() calls use it
    // (through setMomentLocale, which re-applies it once the lazy locales are in).
    // It is the same Moment instance as window.moment, so no global check is needed.
    setMomentLocale(locale)
  }, [locale])

  return null
}

/** How many quick retries the startup session bootstrap does while the server is unreachable. */
const SESSION_PROBE_ATTEMPTS = 3

/** Base delay between the initial bootstrap retries (grows linearly per attempt). */
const SESSION_PROBE_RETRY_MS = 700

/** Delay between bootstrap retries once the initial ramp-up is exhausted (server still unreachable). */
const SESSION_PROBE_STEADY_RETRY_MS = SESSION_PROBE_RETRY_MS * SESSION_PROBE_ATTEMPTS

/**
 * Auth guard component.
 *
 * The session token lives in an HttpOnly cookie — there is no synchronous
 * signal (unlike the old localStorage read) for whether one exists, so on
 * mount this resolves auth state via `GET /api/v1/auth/session` before
 * rendering either the login page or the app. A confirmed 401 means "not
 * logged in"; an unreachable server never means that — it just keeps
 * retrying, same rationale as the old post-restore probe: a plugin toggle
 * reloads the page (see plugins/compat/plugin-context.ts) and can hit a
 * backend that's still busy or restarting.
 */
function AuthGuard() {
  const { authState, authDispatch } = useAuthContext()
  // An OAuth consent request an MCP client started (captured from `/connect` before the first render).
  const [connectRequest, setConnectRequest] = useState(() => readPendingConnect())
  const [mailOAuthRequest, setMailOAuthRequest] = useState(() => readPendingMailOAuth())
  const [calendarOAuthRequest, setCalendarOAuthRequest] = useState(() => readPendingCalendarOAuth())

  useEffect(() => {
    apiClient.setOnSessionExpired(() => {
      // Workspace state is already persisted continuously — no need to save explicitly
      apiClient.setCsrfToken(null)
      // Disconnect server-synced stores
      disconnectRecentFiles()
      disconnectFavorites()
      disconnectKeybindings()
      disconnectWorkspaces()
      disconnectUiSettings()
      disconnectVaultSettings()
      authDispatch({ type: 'SESSION_EXPIRED' })
    })
    return () => { apiClient.setOnSessionExpired(null) }
  }, [authDispatch])

  // Startup session bootstrap.
  useEffect(() => {
    if (!authState.isBootstrapping) return

    let cancelled = false

    async function bootstrap() {
      let attempt = 0
      while (!cancelled) {
        const result = await apiClient.getSession()
        if (cancelled) return

        if (result.status === 'alive') {
          apiClient.setCsrfToken(result.csrfToken)
          authDispatch({ type: 'LOGIN_SUCCESS', payload: { user: result.user, csrfToken: result.csrfToken } })
          return
        }

        if (result.status === 'dead') {
          authDispatch({ type: 'BOOTSTRAP_FAILED' })
          return
        }

        // 'unknown' — could not reach the server. This says nothing about
        // whether a session exists, so never conclude "logged out" from it;
        // keep retrying (fast at first, then at a steady slower cadence)
        // until the server actually answers one way or the other.
        const delay = attempt < SESSION_PROBE_ATTEMPTS
          ? SESSION_PROBE_RETRY_MS * (attempt + 1)
          : SESSION_PROBE_STEADY_RETRY_MS
        attempt++
        await new Promise(resolve => setTimeout(resolve, delay))
        if (cancelled) return
      }
    }

    void bootstrap()
    return () => { cancelled = true }
  }, [authState.isBootstrapping, authDispatch])

  // Landing pages of mailed links work with or without a session.
  if (window.location.pathname === '/reset-password') return <ResetPasswordPage />
  if (window.location.pathname === '/verify-email') return <VerifyEmailPage />

  if (authState.isBootstrapping) {
    return (
      <div className="app-loading" role="status" aria-live="polite">
        <span className="app-loading-spinner" aria-hidden="true" />
      </div>
    )
  }

  if (!authState.isAuthenticated) {
    return <LoginPage apiClient={apiClient} />
  }

  if (authState.mustChangePassword) {
    return <ChangePasswordPage apiClient={apiClient} />
  }

  if (mailOAuthRequest !== null) {
    return (
      <MailOAuthCallbackPage
        apiClient={apiClient}
        pending={mailOAuthRequest}
        onDone={() => { clearPendingMailOAuth(); setMailOAuthRequest(null) }}
      />
    )
  }

  if (calendarOAuthRequest !== null) {
    return (
      <CalendarOAuthCallbackPage
        apiClient={apiClient}
        pending={calendarOAuthRequest}
        onDone={() => { clearPendingCalendarOAuth(); setCalendarOAuthRequest(null) }}
      />
    )
  }

  if (connectRequest !== null) {
    return (
      <ConnectPage
        getCsrfToken={() => apiClient.getCsrfToken()}
        params={connectRequest}
        onClose={() => setConnectRequest(null)}
      />
    )
  }

  return (
    <FeatureProvider>
      <FeatureLoader />
      <RealtimeBridge>
        <AppProvider apiClient={apiClient}>
          <SearchProvider>
            <PaneTreeProvider initialTree={restoredPaneTree ?? undefined}>
              <TabProvider>
                <NavigationHistoryProvider>
                  <LeftPanelProvider>
                    <RightPanelProvider>
                      <AppContent />
                      {/* Inside AppProvider: the popover reads the vault and API
                          client from AppContext to load the previewed note. */}
                      <HoverPreview />
                    </RightPanelProvider>
                  </LeftPanelProvider>
                </NavigationHistoryProvider>
              </TabProvider>
            </PaneTreeProvider>
          </SearchProvider>
        </AppProvider>
      </RealtimeBridge>
    </FeatureProvider>
  )
}

/**
 * Bridge component that connects the RealtimeProvider with auth state.
 * Sits inside AuthProvider, wrapping the app content.
 * Wires SSE event handlers to the module-level chat bridge for cross-provider communication.
 */
function RealtimeBridge({ children }: { children: React.ReactNode }) {
  const { authState } = useAuthContext()

  const handlers = useMemo<RealtimeEventHandlers>(() => ({
    onChatMessage: (data: Record<string, unknown>) => {
      const message = {
        id: data.messageId as string,
        conversationId: data.conversationId as string,
        senderId: data.senderId as string,
        content: data.content as string,
        timestamp: data.timestamp as string,
      }
      dispatchRealtimeChatMessage(message)
      // Also update conversation preview for the conversation list
      dispatchRealtimeConversationPreview(
        message.conversationId,
        message.content,
        message.timestamp,
      )
    },
    onChatUnread: (totalUnread: number) => {
      dispatchRealtimeUnreadUpdate(totalUnread)
    },
    onVaultChange: (vaultId: string, data?: Record<string, unknown>) => {
      const event: VaultChangeEvent = {
        vaultId,
        action: (data?.action as 'saved' | 'deleted' | 'renamed') ?? 'saved',
        path: (data?.path as string) ?? '',
        userId: (data?.userId as string) ?? '',
        username: (data?.username as string) ?? '',
      }
      dispatchRealtimeVaultChange(event)
    },
    onPluginSettingsChange: (vaultId: string, pluginId: string) => {
      dispatchPluginSettingsChange({ vaultId, pluginId })
    },
    onVaultRenamed: (vaultId: string, name: string) => {
      dispatchVaultRenamed({ vaultId, name })
    },
    onPreferencesChange: (scope: string, vaultId?: string) => {
      // Another device changed a preference of this account. Re-read the one
      // bucket that changed rather than everything, so a status bar toggle on
      // the phone does not churn the keybinding cache on the desktop.
      switch (scope) {
        case 'uiSettings':
          void refreshUiSettings()
          break
        case 'vaultSettings':
          if (vaultId !== undefined) void refreshVaultSettings(vaultId)
          break
        default:
          // keybindings / favorites / recentFiles re-read on their own next
          // initialize(); nothing to do here yet.
          break
      }
    },
  }), [])

  return (
    <RealtimeProvider
      enabled={authState.isAuthenticated}
      handlers={handlers}
      getTicket={() => apiClient.getSseTicket()}
    >
      {children}
    </RealtimeProvider>
  )
}

/**
 * Loads feature toggles from the public API on mount.
 * Placed inside FeatureProvider to access dispatch, and renders nothing.
 */
function FeatureLoader() {
  const { dispatch } = useFeatureContext()

  useEffect(() => {
    dispatch({ type: 'FEATURES_LOADING' })
    apiClient.loadFeatures()
      .then(features => {
        dispatch({
          type: 'FEATURES_LOADED',
          features: features.map(f => ({
            name: f.name,
            enabled: f.enabled,
            type: 'hot' as const,
            description: '',
          })),
        })
      })
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message :
          (typeof error === 'object' && error !== null && 'message' in error) ?
            String((error as { message: unknown }).message) : 'Fehler beim Laden der Features'
        dispatch({ type: 'FEATURES_ERROR', error: message })
      })
  }, [dispatch])

  return null
}

/**
 * Root App component.
 * Provider hierarchy: AuthProvider → I18nBridge (reads user locale) → AuthGuard → App content.
 * ToastNotification rendered at root level (uses module-level state, independent of providers).
 */
export function App() {
  // Applied to <body> (not a wrapper div) so every child DOM node scales
  // together, including modals/menus rendered via createPortal(document.body) —
  // those live outside any single wrapper element React could style directly.
  const zoom = useZoom()
  useEffect(() => {
    document.body.style.setProperty('zoom', String(zoom))
  }, [zoom])

  return (
    <AuthProvider>
      <I18nBridge>
        <AuthGuard />
      </I18nBridge>
      <ToastNotification />
      <GlobalTooltip />
      <GlobalContextMenuFallback />
    </AuthProvider>
  )
}
