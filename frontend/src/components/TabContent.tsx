import { useState, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore, lazy, Suspense } from 'react'
import { onPropertyLinkOpen } from '../state/propertyLinkBridge'
import { resolveWikilinkTarget } from '../plugins/link-resolver'
import { observeHostResize } from '../plugins/compat/layout-resize'
import { getAliasMapSnapshot } from '../state/aliasStore'
import { useTabContext } from '../state/tabContext'
import { useAppContext } from '../state'
import { useFeatureContext } from '../state/featureContext'
import { openTab, saveTab } from '../state/tabActions'
import { favoritesStore } from '../state/favoritesStore'
import { notifyPublicSharesChanged } from '../public-share/publicShareEvents'
import type { DirectoryTree } from '../types'
import type { PropertyType, PropertyTypeEntry } from '../state/propertyTypes'
import { EditMode } from './EditMode'
import { ViewMode } from './ViewMode'
import { BinaryViewer } from './BinaryViewer'
import { ErrorBoundary } from './ErrorBoundary'
import { PageLoadingFallback } from './PageLoadingFallback'

// Graph (pulls in d3-force) and Canvas are only needed for their respective
// tab types — code-split so a plain note tab never pays for either bundle (AP8).
/** Empty-tab actions that end in a new file's tab, which then takes the empty tab's place. */
const CREATING_COMMANDS: ReadonlySet<string> = new Set(['file-explorer:new-file', 'canvas:new-file', 'bases:new-file'])

const GraphView = lazy(() => import('./GraphView').then((m) => ({ default: m.GraphView })))
const CanvasView = lazy(() => import('./canvas/CanvasView').then((m) => ({ default: m.CanvasView })))
const BasesView = lazy(() => import('./bases/BasesView').then((m) => ({ default: m.BasesView })))
const TimelineDayView = lazy(() => import('./timeline/TimelineDayView').then((m) => ({ default: m.TimelineDayView })))
const MailView = lazy(() => import('./mail/MailView').then((m) => ({ default: m.MailView })))
const OwnTracksPlacesView = lazy(() => import('./owntracks/OwnTracksPlacesView').then((m) => ({ default: m.OwnTracksPlacesView })))
const WhatsAppView = lazy(() => import('./whatsapp/WhatsAppView').then((m) => ({ default: m.WhatsAppView })))
const CalendarView = lazy(() => import('./calendar/CalendarView').then((m) => ({ default: m.CalendarView })))
const ActivityTimelineView = lazy(() => import('./activity/ActivityTimelineView').then((m) => ({ default: m.ActivityTimelineView })))
const WebViewer = lazy(() => import('./WebViewer').then((m) => ({ default: m.WebViewer })))
import { useTranslation } from '../i18n'
import { EmptyTabView } from './EmptyTabView'
import { FileRecoveryView } from './FileRecoveryView'
import { getRecent, subscribe as subscribeRecentFiles, getVersion as getRecentFilesVersion } from '../state/recentFilesStore'
import { EMPTY_TAB_PATH, RECOVERY_TAB_PREFIX } from '../plugins/compat/pane-layout'
import { extractErrorMessage } from '../utils/error'
import { ensureLinkTarget } from '../utils/ensureLinkTarget'
import { PluginContext } from '../plugins/compat/plugin-context'
import { findFileViewMatch, getActiveFileView, setActiveFileView, removeActiveFileView } from '../plugins/compat/file-view-registry'
import { resolveAttachmentTargetDir } from '../utils/internalLink'
import { getAppConfigValue, useAppConfigValue } from '../state/vaultAppConfigStore'
import { inlineTitleFromPath } from '../hooks/useShowInlineTitle'
import { validateFileName } from '../utils/fileValidation'
import { showToast } from './ToastNotification'
import { EditorView } from '@codemirror/view'
import { getActiveEditorView } from '../editor/plugin-extensions'
import { useAnchorJump } from '../hooks/useAnchorJump'
import { findAnchorOffset } from '../utils/findAnchorOffset'
import { scrollToBlockAnchor, scrollToHeadingAnchor } from '../utils/scrollToAnchor'
import type { DeepLinkAnchor } from '../deep-link/deepLink'
import { dateOfTimelineTab } from './timeline/timelineTab'
import { openTimelineDay } from './timeline/openTimelineDay'
import './TabContent.css'
import { toastFailure } from '../utils/reportFailure'

/**
 * The note's file name shown as an inline title above the document (app.json `showInlineTitle`).
 * Pure presentation — not part of the note's content, and not editable here.
 */
function InlineTitle({ filePath }: { filePath: string }) {
  return <h1 className="tab-content-inline-title">{inlineTitleFromPath(filePath)}</h1>
}

/**
 * Extracts the file extension from a filename (including the dot).
 * Returns empty string if no extension found.
 */
function getFileExtension(fileName: string): string {
  const dotIndex = fileName.lastIndexOf('.')
  if (dotIndex === -1 || dotIndex === fileName.length - 1) return ''
  return fileName.slice(dotIndex)
}

/**
 * Checks if a file path exists in the DirectoryTree.
 * Used to determine if an internal link target is a broken link.
 */
function pathExistsInTree(tree: DirectoryTree | null, filePath: string): boolean {
  if (!tree) return false

  const normalizedPath = filePath.replace(/\\/g, '/')

  function search(node: DirectoryTree): boolean {
    const nodePath = node.path.replace(/\\/g, '/')
    if (nodePath === normalizedPath) return true
    if (node.type === 'directory' && node.children) {
      for (const child of node.children) {
        if (search(child)) return true
      }
    }
    return false
  }

  return search(tree)
}

/**
 * TabContent is the orchestrator component that reads the active tab state
 * and renders the appropriate sub-component (EditMode, ViewMode, or BinaryViewer).
 *
 * - No active tab: shows empty state placeholder
 * - Active tab loading: shows loading indicator
 * - Active tab error: shows error message
 * - Active tab binary: renders BinaryViewer
 * - Active tab mode 'edit': renders EditMode
 * - Active tab mode 'view': renders ViewMode
 *
 * Validates: Requirements 1.1, 3.4, 3.5, 7.1
 */
export function TabContent() {
  const { tabState, tabDispatch } = useTabContext()
  const { state: appState, dispatch: appDispatch, apiClient } = useAppContext()
  const { isEnabled } = useFeatureContext()
  const { t } = useTranslation()
  const [saving, setSaving] = useState(false)
  const [linkError, setLinkError] = useState<string | null>(null)

  // Access plugin active views (nullable — context may be null if PluginProvider not in tree)
  const pluginContext = useContext(PluginContext)
  const pluginActiveViews = pluginContext?.activeViews ?? null

  // ─── Plugin File View (TextFileView-based plugins like Kanban) ────────────
  // Track whether the current tab's file is handled by a plugin file view.
  const fileViewKeyRef = useRef<string | null>(null)
  // Counter to trigger re-render when async file view is ready
  const [, setFileViewReady] = useState(0)

  const { tabs, activeTabId } = tabState
  const activeTab = activeTabId ? tabs.find((t) => t.id === activeTabId) ?? null : null

  // ─── Empty tab ─────────────────────────────────────────────────────────────
  // The recent-files list follows the store; `getRecent()` is a fresh array each call, so the version is the key.
  const recentFilesVersion = useSyncExternalStore(subscribeRecentFiles, getRecentFilesVersion)
  const recentFiles = useMemo(() => getRecent(), [recentFilesVersion])
  // "Create ..." on the empty tab should replace it, as in Obsidian, but only once the new file's tab shows up:
  // the explorer may ask for a name first, and cancelling must leave the empty tab where it was.
  const replaceEmptyTab = useRef<{ emptyTabId: string; knownTabIds: Set<string> } | null>(null)
  useEffect(() => {
    const pending = replaceEmptyTab.current
    if (!pending || !activeTabId || activeTabId === pending.emptyTabId || pending.knownTabIds.has(activeTabId)) return
    replaceEmptyTab.current = null
    tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: pending.emptyTabId } })
  }, [activeTabId, tabDispatch])
  // Reducer updates replace the tab object on every keystroke (editBuffer
  // changes), so anything that only needs the vault ID should depend on this
  // instead of `activeTab` itself — otherwise every callback derived from it
  // (and anything memoized off those callbacks, like livePreviewOptions
  // below) gets a new identity per keystroke, which was tearing down and
  // rebuilding the CodeMirror live-preview field mid-edit.
  const activeTabVaultId = activeTab?.vaultId

  // ─── Deep-link anchor (`/open?…&file=Note.md#Heading`) ─────────────────────
  // Applied once the note is on screen: reading view scrolls to the DOM anchor, the editor moves the
  // cursor to the heading/block line. Returns false while the note is still rendering (retried).
  const anchorTabId = activeTab?.id ?? null
  const anchorMode = activeTab?.mode ?? 'live-preview'
  const anchorSource = activeTab ? (activeTab.editBuffer ?? activeTab.content) : null
  const anchorReady = !!activeTab && !activeTab.loading && !activeTab.error && !activeTab.isBinary
  const applyAnchor = useCallback((anchor: DeepLinkAnchor): boolean => {
    if (anchorMode === 'reading') {
      if (anchor.kind === 'block') return scrollToBlockAnchor(anchor.id)
      const lastSegment = anchor.text.split('#').filter(Boolean).pop() ?? anchor.text
      return scrollToHeadingAnchor(anchor.text) || (lastSegment !== anchor.text && scrollToHeadingAnchor(lastSegment))
    }
    const view = getActiveEditorView()
    // The view must already show THIS note (a tab switch swaps the editor's state asynchronously).
    if (!view || !view.dom.isConnected || anchorSource === null) return false
    // CodeMirror holds line breaks as "\n" whatever the file uses, so compare (and search) in that form;
    // the length check keeps the retries cheap on large notes while the old document is still shown.
    const source = anchorSource.replace(/\r\n?/g, '\n')
    if (view.state.doc.length !== source.length || view.state.doc.toString() !== source) return false
    const offset = findAnchorOffset(source, anchor)
    if (offset === null) return true // the note has no such anchor: stay at the top, nothing to retry
    view.dispatch({ selection: { anchor: offset }, effects: EditorView.scrollIntoView(offset, { y: 'start', yMargin: 24 }) })
    return true
  }, [anchorMode, anchorSource])
  useAnchorJump(anchorTabId, anchorReady, applyAnchor, anchorMode)

  // ─── Property type registry (for the inline frontmatter editor) ──────────
  // Self-contained fetch, same pattern SearchPanel.tsx uses for its own copy
  // of vault-wide tag/property metadata — the inline editor only needs to
  // *resolve* types while rendering, not own the vault-wide registry (that's
  // PropertiesOverview's job in the sidebar).
  const [typeRegistry, setTypeRegistry] = useState<PropertyTypeEntry[] | null>(null)
  useEffect(() => {
    // No vault to fetch for — leave the previous registry in place rather
    // than resetting synchronously; nothing renders the inline editor for a
    // non-existent tab anyway, so a briefly-stale registry is never read.
    if (!activeTab?.vaultId || !apiClient) return
    let cancelled = false
    apiClient.getPropertyTypes(activeTab.vaultId).then((registry) => {
      if (!cancelled) setTypeRegistry(registry.entries)
    }).catch(() => {
      if (!cancelled) setTypeRegistry(null)
    })
    return () => { cancelled = true }
  }, [activeTab?.vaultId, apiClient])

  const handlePropertyTypeChange = useCallback((key: string, type: PropertyType) => {
    if (!activeTabVaultId || !apiClient) return
    apiClient.setPropertyType(activeTabVaultId, key, type).then((registry) => {
      setTypeRegistry(registry.entries)
    }).catch((err: unknown) => toastFailure('property-type', err))
  }, [activeTabVaultId, apiClient])

  // Determine if the active tab's content matches a plugin file view
  // Binary files qualify too: a plugin's FileView (e.g. `.xmind`) registered through
  // `registerExtensions` reads the bytes itself via `vault.readBinary()`.
  const fileViewMatch = activeTab && !activeTab.loading && !activeTab.error
    && !activeTab.filePath.startsWith('__view::') && !activeTab.filePath.startsWith('__graph__')
    && !activeTab.filePath.startsWith('__webview::') && !activeTab.filePath.startsWith(RECOVERY_TAB_PREFIX)
    && !activeTab.fileName.endsWith('.canvas')
    && !/\.base$/i.test(activeTab.fileName)
    ? findFileViewMatch(activeTab.filePath, activeTab.content)
    : null

  // Manage plugin file view lifecycle: create/destroy when match changes
  useEffect(() => {
    const currentKey = activeTab ? `${activeTab.vaultId}::${activeTab.filePath}` : null

    // If no match or different file, cleanup previous file view
    if (!fileViewMatch || currentKey !== fileViewKeyRef.current) {
      if (fileViewKeyRef.current) {
        const [prevVaultId, prevFilePath] = fileViewKeyRef.current.split('::') as [string, string]
        void removeActiveFileView(prevVaultId, prevFilePath)
        fileViewKeyRef.current = null
      }
    }

    // If we have a match, create the plugin file view
    if (fileViewMatch && activeTab && currentKey && pluginContext) {
      const existing = getActiveFileView(activeTab.vaultId, activeTab.filePath)
      if (!existing) {
        void pluginContext.createFileView(fileViewMatch.viewType, activeTab.filePath).then((result) => {
          if (result && activeTab) {
            setActiveFileView(activeTab.vaultId, activeTab.filePath, {
              key: currentKey,
              viewType: fileViewMatch.viewType,
              leaf: result.leaf,
              view: result.view,
              containerEl: result.containerEl,
            })
            fileViewKeyRef.current = currentKey
            // Force re-render to show the plugin view
            setFileViewReady((n) => n + 1)
          }
        })
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.vaultId, activeTab?.filePath, activeTab?.content, fileViewMatch?.viewType])

  const handleEditChange = useCallback(
    (content: string) => {
      if (!activeTab) return
      tabDispatch({ type: 'UPDATE_EDIT_BUFFER', payload: { tabId: activeTab.id, content } })
    },
    [activeTab, tabDispatch],
  )

  const handleSave = useCallback(async () => {
    if (!activeTab || !apiClient) return
    const contentToSave = activeTab.editBuffer ?? activeTab.content
    setSaving(true)
    await saveTab(tabDispatch, apiClient, activeTab.vaultId, activeTab.filePath, contentToSave)
    setSaving(false)
  }, [activeTab, tabDispatch, apiClient])

  const handleCancel = useCallback(() => {
    if (!activeTab) return
    // Discard edit buffer and switch to view mode
    tabDispatch({ type: 'UPDATE_EDIT_BUFFER', payload: { tabId: activeTab.id, content: activeTab.content } })
    tabDispatch({ type: 'TOGGLE_MODE', payload: { tabId: activeTab.id } })
  }, [activeTab, tabDispatch])

  const handleInternalLinkClick = useCallback(
    async (targetPath: string) => {
      if (!activeTabVaultId || !apiClient) return
      const fileName = targetPath.split('/').pop() ?? targetPath

      // Clear any previous link error
      setLinkError(null)

      // Check the tree of the vault the link was clicked in (not the legacy single-vault tree).
      const tree = appState.vaultTrees[activeTabVaultId] ?? appState.directoryTree

      try {
        const outcome = await ensureLinkTarget(
          apiClient, activeTabVaultId, targetPath, pathExistsInTree(tree, targetPath),
        )
        if (outcome === 'created') {
          // Refresh the directory tree so the new file appears in the Explorer
          const newTree = await apiClient.fetchVaultTree(activeTabVaultId)
          appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId: activeTabVaultId, tree: newTree } })
        }
      } catch (err: unknown) {
        // Lookup or creation failed — show error notification, maintain current view
        const message = extractErrorMessage(err, t('tabContent.linkCreateUnexpected'))
        setLinkError(t('tabContent.linkCreateError', { fileName, message }))
        return
      }

      // Open the file in a new tab via the openTab action creator
      // Validates: Requirement 6.3
      await openTab(tabDispatch, appDispatch, apiClient, activeTabVaultId, targetPath, fileName)
    },
    [activeTabVaultId, tabDispatch, appDispatch, appState.directoryTree, appState.vaultTrees, apiClient, t],
  )

  // A link clicked inside a property value (`up: "[[HOME|home]]"`) opens its note like a wikilink in the text.
  useEffect(() => {
    return onPropertyLinkOpen(({ target }) => {
      if (!activeTabVaultId) return
      const tree = appState.vaultTrees[activeTabVaultId] ?? appState.directoryTree
      const resolved = resolveWikilinkTarget(target.split('#')[0] ?? target, tree, activeTab?.filePath, getAliasMapSnapshot())
      void handleInternalLinkClick(resolved ?? `${target}.md`)
    })
  }, [activeTabVaultId, activeTab?.filePath, appState.vaultTrees, appState.directoryTree, handleInternalLinkClick])

  /**
   * Resolves where a new attachment should land: the vault's configured
   * attachments directory (Einstellungen → Vault-Konfiguration), or the current
   * note's own folder if none is set. Config is re-fetched per upload rather than
   * cached — this mirrors TemplateSelector/dailyNoteService, and uploads aren't
   * hot-path enough to justify a cache.
   */
  const resolveTargetDir = useCallback(async (_vaultId: string, filePath: string): Promise<string> => {
    return resolveAttachmentTargetDir(getAppConfigValue('attachmentFolderPath'), filePath)
  }, [])

  /** Handle external file drops in EditMode — uploads to the resolved attachments directory. */
  const handleExternalFileDrop = useCallback(async (files: File[]) => {
    if (!activeTab || !apiClient) {
      return { uploaded: [] }
    }

    const targetDir = await resolveTargetDir(activeTab.vaultId, activeTab.filePath)
    const result = await apiClient.uploadFiles(activeTab.vaultId, files, targetDir)

    // Refresh file tree after successful upload
    const newTree = await apiClient.fetchVaultTree(activeTab.vaultId)
    appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId: activeTab.vaultId, tree: newTree } })

    return result
  }, [activeTab, apiClient, appDispatch, resolveTargetDir])

  /** Handle image paste in EditMode — uploads single image via paste mode. */
  const handleImagePaste = useCallback(async (file: File) => {
    if (!activeTab || !apiClient) {
      return { uploaded: [] }
    }

    const targetDir = await resolveTargetDir(activeTab.vaultId, activeTab.filePath)
    const result = await apiClient.uploadImagePaste(activeTab.vaultId, file, targetDir)

    // Refresh file tree after successful upload
    const newTree = await apiClient.fetchVaultTree(activeTab.vaultId)
    appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId: activeTab.vaultId, tree: newTree } })

    return result
  }, [activeTab, apiClient, appDispatch, resolveTargetDir])

  // Memoized so the object identity stays stable across keystrokes (editBuffer
  // updates replace `activeTab` on every character typed). CodeMirrorEditor
  // reconfigures its live-preview CM6 compartment whenever this prop's
  // identity changes, which recreates the field's cursor-reveal state —
  // an inline object literal here was collapsing an embed/link back to its
  // rendered preview the instant the raw source was edited.
  const directoryTreeForActiveVault = activeTabVaultId
    ? appState.vaultTrees[activeTabVaultId] ?? appState.directoryTree
    : null
  const basesEnabled = isEnabled('bases')
  const propertiesInDocument = useAppConfigValue('propertiesInDocument')
  const showInlineTitle = useAppConfigValue('showInlineTitle')
  // Editable inline title of the editor modes: renaming the title renames the file (keeps `.md`).
  const activeTabRef = useRef(activeTab)
  useEffect(() => { activeTabRef.current = activeTab })
  const inlineTitleVaultId = activeTab?.vaultId
  const inlineTitlePath = activeTab?.filePath
  const inlineTitleReadOnly = appState.vaults.find((v) => v.id === inlineTitleVaultId)?.permission === 'read'
  const inlineTitleOptions = useMemo(() => {
    if (!showInlineTitle || !apiClient || !inlineTitleVaultId || !inlineTitlePath || !/\.md$/i.test(inlineTitlePath)) return null
    const vaultId = inlineTitleVaultId
    const oldPath = inlineTitlePath
    return {
      title: inlineTitleFromPath(oldPath),
      path: oldPath,
      readOnly: inlineTitleReadOnly,
      onRename: async (newTitle: string) => {
        const newName = `${newTitle}.md`
        const invalid = validateFileName(newName, 255)
        if (invalid) {
          showToast('error', invalid)
          throw new Error(invalid)
        }
        try {
          // Persist unsaved edits under the old path first, so no pending save can land there afterwards.
          const tab = activeTabRef.current
          if (tab && tab.filePath === oldPath && tab.editBuffer !== null && tab.editBuffer !== tab.content) {
            await saveTab(tabDispatch, apiClient, vaultId, oldPath, tab.editBuffer)
          }
          await apiClient.renameContent(vaultId, oldPath, newName)
        } catch (err: unknown) {
          showToast('error', extractErrorMessage(err, t('fileOps.renameError')))
          throw err
        }
        const slash = oldPath.lastIndexOf('/')
        const newPath = slash === -1 ? newName : `${oldPath.slice(0, slash)}/${newName}`
        tabDispatch({ type: 'UPDATE_TAB_PATHS', payload: { oldPathPrefix: oldPath, newPathPrefix: newPath } })
        favoritesStore.updatePath(vaultId, oldPath, newPath)
        notifyPublicSharesChanged()
        const tree = await apiClient.fetchVaultTree(vaultId)
        appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId, tree } })
      },
    }
  }, [showInlineTitle, apiClient, inlineTitleVaultId, inlineTitlePath, inlineTitleReadOnly, tabDispatch, appDispatch, t])
  const editModeLivePreviewOptions = useMemo(() => ({
    vaultId: activeTabVaultId ?? '',
    directoryTree: directoryTreeForActiveVault,
    onInternalLinkClick: handleInternalLinkClick,
    apiClient,
    basesEnabled,
    propertiesInDocument,
  }), [activeTabVaultId, directoryTreeForActiveVault, handleInternalLinkClick, apiClient, basesEnabled, propertiesInDocument])
  const previewModeLivePreviewOptions = useMemo(() => ({
    vaultId: activeTabVaultId ?? '',
    directoryTree: directoryTreeForActiveVault,
    onInternalLinkClick: handleInternalLinkClick,
    typeRegistry,
    onPropertyTypeChange: handlePropertyTypeChange,
    apiClient,
    basesEnabled,
    propertiesInDocument,
  }), [activeTabVaultId, directoryTreeForActiveVault, handleInternalLinkClick, typeRegistry, handlePropertyTypeChange, apiClient, basesEnabled, propertiesInDocument])

  // No active tab — empty state
  if (!activeTab) {
    return (
      <div className="tab-content tab-content--empty" role="tabpanel" aria-label={t('tabContent.emptyPanelLabel')}>
        <p>{t('tabContent.noFileOpen')}</p>
      </div>
    )
  }

  // Graph tab — render GraphView
  if (activeTab.filePath === '__graph__') {
    if (!activeTab.vaultId) {
      return (
        <div className="tab-content tab-content--empty" role="tabpanel" aria-label={t('tabContent.emptyPanelLabel')}>
          <p>{t('graph.noVault')}</p>
        </div>
      )
    }
    return (
      <div className="tab-content tab-content--graph" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <GraphView vaultId={activeTab.vaultId} />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Web viewer tab — render an external page in a sandboxed iframe
  if (activeTab.filePath.startsWith('__webview::')) {
    const url = activeTab.filePath.slice('__webview::'.length)
    return (
      <div className="tab-content tab-content--web-viewer" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <WebViewer url={url} />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Activity timeline tab — render the full-variant ActivityTimelineView
  if (activeTab.filePath === '__view::activity') {
    return (
      <div className="tab-content tab-content--activity" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <ActivityTimelineView
              variant="full"
              onOpenFile={(vId, path) => {
                const fileName = path.split('/').pop() ?? path
                void openTab(tabDispatch, appDispatch, apiClient!, vId, path, fileName)
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Timeline tab — one day of the timeline, editable (`__timeline::YYYY-MM-DD`)
  const timelineDate = dateOfTimelineTab(activeTab.filePath)
  if (timelineDate !== null) {
    return (
      <div className="tab-content tab-content--timeline" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <TimelineDayView
              date={timelineDate}
              onNavigate={(date) => openTimelineDay(tabDispatch, activeTab.vaultId, date, { tabs: tabState.tabs, replace: activeTab })}
              onOpenNote={(vId, path) => {
                const fileName = path.split('/').pop() ?? path
                void openTab(tabDispatch, appDispatch, apiClient!, vId, path, fileName)
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Mail view tab — Outlook-style client over the vault's mail-import accounts
  if (activeTab.filePath === '__view::mail') {
    return (
      <div className="tab-content tab-content--mail" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <MailView
              onOpenNote={(vId, path) => {
                const fileName = path.split('/').pop() ?? path
                void openTab(tabDispatch, appDispatch, apiClient!, vId, path, fileName)
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Calendar view tab — day/week/month/year over the vault's connected calendars
  if (activeTab.filePath === '__view::calendar') {
    return (
      <div className="tab-content tab-content--calendar" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <CalendarView />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // WhatsApp view tab — the stored chats of the signed-in user, read-only
  if (activeTab.filePath === '__view::whatsapp') {
    return (
      <div className="tab-content tab-content--whatsapp" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <WhatsAppView />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Known places of OwnTracks — list, map and editor
  if (activeTab.filePath === '__view::owntracks-places') {
    return (
      <div className="tab-content tab-content--owntracks-places" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <OwnTracksPlacesView />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Local graph tab — render GraphView scoped to a single note's neighborhood
  if (activeTab.filePath.startsWith('__local-graph::')) {
    const centerPath = activeTab.filePath.slice('__local-graph::'.length)
    if (!activeTab.vaultId) {
      return (
        <div className="tab-content tab-content--empty" role="tabpanel" aria-label={t('tabContent.emptyPanelLabel')}>
          <p>{t('graph.noVault')}</p>
        </div>
      )
    }
    return (
      <div className="tab-content tab-content--graph" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <GraphView vaultId={activeTab.vaultId} localGraphCenterPath={centerPath} />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Empty tab (Obsidian's `empty` view) — actions instead of a document
  if (activeTab.filePath === EMPTY_TAB_PATH) {
    const emptyTabId = activeTab.id
    return (
      <EmptyTabView
        recentFiles={recentFiles.filter((entry) => entry.vaultId === activeTab.vaultId)}
        onRunCommand={(commandId) => {
          if (CREATING_COMMANDS.has(commandId)) {
            replaceEmptyTab.current = { emptyTabId, knownTabIds: new Set(tabs.map((tab) => tab.id)) }
          }
          pluginContext?.commandRegistry.executeCommand(commandId)
        }}
        onOpenFile={(path) => {
          if (!apiClient) return
          void openTab(tabDispatch, appDispatch, apiClient, activeTab.vaultId, path, path.split('/').pop() ?? path)
            .then(() => tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: emptyTabId } }))
        }}
        onClose={() => tabDispatch({ type: 'CLOSE_TAB', payload: { tabId: emptyTabId } })}
      />
    )
  }

  // File recovery tab (Obsidian's `file-recovery` view) — version browser for one file
  if (activeTab.filePath.startsWith(RECOVERY_TAB_PREFIX) && apiClient) {
    const recoveredPath = activeTab.filePath.slice(RECOVERY_TAB_PREFIX.length)
    const recoveredVaultId = activeTab.vaultId
    return (
      <FileRecoveryView
        vaultId={recoveredVaultId}
        filePath={recoveredPath}
        apiClient={apiClient}
        onRestored={(content) => {
          // An open tab of the restored file would otherwise keep showing (and re-saving) the old text.
          const openTabOfFile = tabState.tabs.find((tab) => tab.vaultId === recoveredVaultId && tab.filePath === recoveredPath)
          if (openTabOfFile) {
            tabDispatch({ type: 'TAB_CONTENT_LOADED', payload: { tabId: openTabOfFile.id, content, isBinary: false } })
          }
        }}
      />
    )
  }

  // Plugin view tab — render plugin view container
  if (activeTab.filePath.startsWith('__view::')) {
    const viewType = activeTab.filePath.slice('__view::'.length)
    const viewInfo = pluginActiveViews?.get(viewType)
    if (viewInfo) {
      return (
        <div
          key={`plugin-view-${activeTab.id}`}
          className="tab-content tab-content--plugin-view"
          role="tabpanel"
          aria-label={activeTab.fileName}
          ref={(el) => {
            if (el && !el.contains(viewInfo.containerEl)) {
              el.appendChild(viewInfo.containerEl)
            }
          }}
        />
      )
    }
    // View not found (may have been deactivated) — show empty state
    return (
      <div className="tab-content tab-content--empty" role="tabpanel" aria-label={t('tabContent.emptyPanelLabel')}>
        <p>{t('tabContent.noFileOpen')}</p>
      </div>
    )
  }

  // Loading state
  if (activeTab.loading) {
    return (
      <div className="tab-content tab-content--loading" role="tabpanel" aria-label={t('tabContent.panelLabel')}>
        <span role="status" aria-live="polite">
          <span className="app-loading-spinner" aria-hidden="true" />
          <span>{t('tabContent.loading')}</span>
        </span>
      </div>
    )
  }

  // Error state
  if (activeTab.error) {
    return (
      <div className="tab-content tab-content--error" role="tabpanel" aria-label={activeTab.fileName}>
        <p role="alert">
          {t('tabContent.fileLoadError', { error: activeTab.error })}
        </p>
      </div>
    )
  }

  // Binary file — render BinaryViewer (unless a plugin file view claimed its extension)
  // An SVG is plain text (no NUL bytes), so the backend reports it as non-binary; it is
  // still an image and belongs in the viewer, not the text editor.
  if ((activeTab.isBinary || /\.svg$/i.test(activeTab.fileName)) && !fileViewMatch) {
    const extension = getFileExtension(activeTab.fileName)
    return (
      <div className="tab-content tab-content--binary" role="tabpanel" aria-label={activeTab.fileName}>
        <BinaryViewer
          fileName={activeTab.fileName}
          fileExtension={extension}
          vaultId={activeTab.vaultId}
          filePath={activeTab.filePath}
        />
      </div>
    )
  }

  // Base file — render BasesView (feature-gated; otherwise falls through to the
  // Markdown editor so a `.base` stays a plain, editable file).
  // Case-insensitive like the side panel and the embed parser (`Tasks.BASE` is a base too).
  if (/\.base$/i.test(activeTab.fileName) && isEnabled('bases')) {
    const currentVault = appState.vaults.find((v) => v.id === activeTab.vaultId)
    const isReadOnly = currentVault?.permission === 'read'
    return (
      <div className="tab-content tab-content--bases" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <BasesView
              apiClient={apiClient!}
              vaultId={activeTab.vaultId}
              source={activeTab.content ?? ''}
              hostPath={activeTab.filePath}
              readOnly={isReadOnly ?? false}
              mode={activeTab.mode === 'source' ? 'source' : 'view'}
              onShowView={() => tabDispatch({ type: 'SET_MODE', payload: { tabId: activeTab.id, mode: 'reading' } })}
              onOpenNote={(path) => {
                const fileName = path.split('/').pop() ?? path
                void openTab(tabDispatch, appDispatch, apiClient!, activeTab.vaultId, path, fileName)
              }}
              onSaveSource={(yaml) => {
                void saveTab(tabDispatch, apiClient!, activeTab.vaultId, activeTab.filePath, yaml)
              }}
              onNoteMoved={(oldPath, newPath) => {
                tabDispatch({ type: 'UPDATE_TAB_PATHS', payload: { oldPathPrefix: oldPath, newPathPrefix: newPath } })
                favoritesStore.updatePath(activeTab.vaultId, oldPath, newPath)
                notifyPublicSharesChanged()
              }}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Canvas file — render CanvasView
  if (activeTab.fileName.endsWith('.canvas')) {
    const currentVault = appState.vaults.find((v) => v.id === activeTab.vaultId)
    const isReadOnly = currentVault?.permission === 'read'
    return (
      <div className="tab-content tab-content--canvas" role="tabpanel" aria-label={activeTab.fileName}>
        <ErrorBoundary>
          <Suspense fallback={<PageLoadingFallback />}>
            <CanvasView
              vaultId={activeTab.vaultId}
              filePath={activeTab.filePath}
              content={activeTab.content}
              readOnly={isReadOnly ?? false}
              onSave={async (content) => {
                await saveTab(tabDispatch, apiClient!, activeTab.vaultId, activeTab.filePath, content)
              }}
              onFileOpen={(path) => {
                const fileName = path.split('/').pop() ?? path
                void openTab(tabDispatch, appDispatch, apiClient!, activeTab.vaultId, path, fileName)
              }}
              onFileSave={async (filePath, content) => {
                await apiClient!.saveFile(activeTab.vaultId, filePath, content)
                // Refresh tree to update any changed references
                const newTree = await apiClient!.fetchVaultTree(activeTab.vaultId)
                appDispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId: activeTab.vaultId, tree: newTree } })
              }}
              directoryTree={appState.vaultTrees[activeTab.vaultId] ?? appState.directoryTree}
            />
          </Suspense>
        </ErrorBoundary>
      </div>
    )
  }

  // Plugin file view — render plugin's TextFileView container (e.g. Kanban board)
  // Only in reading mode — the editable modes (source/live-preview) show raw
  // markdown so the user can see/edit the source.
  if (fileViewMatch && activeTab && activeTab.mode === 'reading') {
    const activeFileView = getActiveFileView(activeTab.vaultId, activeTab.filePath)
    if (activeFileView) {
      return (
        <div
          key={`plugin-file-view-${activeTab.id}`}
          className="tab-content tab-content--plugin-file-view"
          role="tabpanel"
          aria-label={activeTab.fileName}
          data-plugin-id={fileViewMatch.pluginId}
          ref={(el) => {
            if (el && !el.contains(activeFileView.containerEl)) {
              el.appendChild(activeFileView.containerEl)
            }
            // Plugin views fit themselves on window `resize`; tell them once the host has its size.
            if (el) return observeHostResize(el)
          }}
        />
      )
    }
    // View is being created asynchronously — show loading
    return (
      <div className="tab-content tab-content--loading" role="tabpanel" aria-label={t('tabContent.panelLabel')}>
        <span role="status" aria-live="polite">
          <span className="app-loading-spinner" aria-hidden="true" />
          <span>{t('tabContent.loading')}</span>
        </span>
      </div>
    )
  }

  // Source mode — raw-Markdown CM6 editor
  if (activeTab.mode === 'source') {
    const editContent = activeTab.editBuffer ?? activeTab.content
    const currentVault = appState.vaults.find((v) => v.id === activeTab.vaultId)
    const isReadOnly = currentVault?.permission === 'read'
    return (
      <div className="tab-content tab-content--edit" role="tabpanel" aria-label={activeTab.fileName}>
        <EditMode
          content={editContent}
          onChange={handleEditChange}
          onSave={handleSave}
          onCancel={handleCancel}
          saving={saving}
          error={activeTab.error}
          readOnly={isReadOnly}
          filePath={activeTab.filePath}
          tabId={activeTab.id}
          livePreviewMode={false}
          inlineTitle={inlineTitleOptions}
          livePreviewOptions={editModeLivePreviewOptions}
          onExternalFileDrop={handleExternalFileDrop}
          onImagePaste={handleImagePaste}
        />
      </div>
    )
  }

  // Reading mode — read-only rendered Markdown. Reuses the same ViewMode as note
  // embeds and the hover preview, so callouts/embeds/footnotes/links all behave
  // identically. Shows the edit buffer so unsaved changes are visible when
  // switching into reading, and opens internal links the same way the editor does.
  if (activeTab.mode === 'reading') {
    const readingContent = activeTab.editBuffer ?? activeTab.content
    const isReadingReadOnly = appState.vaults.find((v) => v.id === activeTab.vaultId)?.permission === 'read'
    return (
      <div className="tab-content tab-content--reading" role="tabpanel" aria-label={activeTab.fileName}>
        {linkError && (
          <div className="tab-content-link-error" role="alert">
            <span>{linkError}</span>
            <button
              className="tab-content-link-error-dismiss"
              onClick={() => setLinkError(null)}
              aria-label={t('tabContent.dismissError')}
            >
              ×
            </button>
          </div>
        )}
        {showInlineTitle && <InlineTitle filePath={activeTab.filePath} />}
        <ViewMode
          content={readingContent}
          vaultId={activeTab.vaultId}
          directoryTree={directoryTreeForActiveVault}
          onInternalLinkClick={handleInternalLinkClick}
          sourcePath={activeTab.filePath}
          {...(apiClient ? { propertiesEditing: {
            apiClient,
            hasWriteAccess: !isReadingReadOnly,
            // The editor has saved already; this keeps the tab's text in step (and reverts it if the save failed).
            onContentChange: (content: string) => {
              tabDispatch({ type: 'SAVE_SUCCESS', payload: { tabId: activeTab.id, content } })
            },
          } } : {})}
        />
      </div>
    )
  }

  // Live Preview mode — editable CM6 Live Preview (fallthrough)
  const editContentPreview = activeTab.editBuffer ?? activeTab.content
  const currentVaultPreview = appState.vaults.find((v) => v.id === activeTab.vaultId)
  const isReadOnlyPreview = currentVaultPreview?.permission === 'read'
  return (
    <div className="tab-content tab-content--edit" role="tabpanel" aria-label={activeTab.fileName}>
      {linkError && (
        <div className="tab-content-link-error" role="alert">
          <span>{linkError}</span>
          <button
            className="tab-content-link-error-dismiss"
            onClick={() => setLinkError(null)}
            aria-label={t('tabContent.dismissError')}
          >
            ×
          </button>
        </div>
      )}
      <EditMode
        content={editContentPreview}
        onChange={handleEditChange}
        onSave={handleSave}
        onCancel={handleCancel}
        saving={saving}
        error={activeTab.error}
        readOnly={isReadOnlyPreview}
        filePath={activeTab.filePath}
        tabId={activeTab.id}
        livePreviewMode={true}
        inlineTitle={inlineTitleOptions}
        livePreviewOptions={previewModeLivePreviewOptions}
        onExternalFileDrop={handleExternalFileDrop}
        onImagePaste={handleImagePaste}
      />
    </div>
  )
}
