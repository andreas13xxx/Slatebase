import React, { useState, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import { useAppContext, exportVault } from '../state'
import { useTabContext } from '../state/tabContext'
import { useTranslation, translateNow } from '../i18n'
import { openTab } from '../state/tabActions'
import type { DirectoryTree, VaultInfo } from '../types'
import { extractErrorMessage } from '../utils/error'
import { ChevronRight, ChevronDown, Database, Eye, Pencil, Users, FilePlus, FolderPlus, Trash2, Copy, Move, Download, Star, FileText, History, LayoutDashboard, Link, Link2, ArrowUpDown, Table, ListFilter, Search, Merge } from 'lucide-react'
import { copyLinkWithFeedback } from '../deep-link/copyDeepLink'
import { getValidDropTargets } from '../utils/pathUtils'
import { MoveTargetDialog } from './MoveTargetDialog'
import { MergeTargetDialog } from './MergeTargetDialog'
import { ContextMenu } from './ContextMenu'
import type { ContextMenuItem } from './ContextMenu'
import { InlineInput } from './InlineInput'
import { ConfirmModal } from './ConfirmModal'
import { RenameVaultModal } from './RenameVaultModal'
import { validateFileName, normalizeFileName } from '../utils/fileValidation'
import { showToast } from './ToastNotification'
import { sortExplorerEntries } from '@slatebase/shared-contracts'
import { useExplorerSortOrder } from '../state/explorerSortStore'
import { buildExplorerSortMenuItems, changeExplorerSortOrder, getExplorerSortLabels } from './file-explorer/explorer-sort-menu'
import { favoritesStore } from '../state/favoritesStore'
import { SearchContext } from '../state/searchContext'
import { TemplateSelector } from './TemplateSelector'
import { getCachedStatistics, fetchVaultStatistics, invalidateStatisticsCache, formatStatisticsTooltip } from '../state/vaultStatisticsCache'
import { onRealtimeVaultChange } from '../state/realtimeVaultBridge'
import { getState as getWorkspaceState, updateExpandedState } from '../state/workspaceStore'
import { consumePendingReveal } from '../state/revealFileBridge'
import { consumePendingRename, consumePendingDelete, consumePendingMove } from '../state/fileOpBridge'
import { TreeNode } from './file-explorer'
import { ExplorerFilterInput } from './file-explorer/ExplorerFilterInput'
import { filterExplorerChildren, isExplorerFilterActive } from './file-explorer/explorer-name-filter'
import { useExplorerSearchFilter } from '../hooks/useExplorerSearchFilter'
import type { DragState, ExternalDropState, ContextMenuState, InlineInputState } from './file-explorer'
import { buildTFileFromPath, buildTFolderFromPath } from '../plugins/compat/plugin-event-bridge'
import type { TFile, TFolder } from '../plugins/compat/types'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { useLongPress } from '../hooks/useLongPress'
import { FeatureContext } from '../state/featureContext'
import { notifyPublicSharesChanged, openPublicShareDialog, PUBLIC_SHARES_CHANGED_EVENT } from '../public-share/publicShareEvents'
import { getAppConfigValue, useAppConfigValue, getAppConfigFileValue } from '../state/vaultAppConfigStore'
import { filterUnsupportedFiles } from '../utils/supportedFiles'
import { resolveNewNoteFolder } from '../utils/newNoteLocation'

/**
 * Monotonic per-vault sequence counter used to discard out-of-order fetchVaultTree
 * responses (see refreshVaultTree). Deliberately module-scope rather than a ref: a
 * ref mutated/read from plain (non-useCallback) render-time closures — like the
 * context-menu action switch below — trips eslint-plugin-react-hooks' compiler-safety
 * rules for every call site that transitively reaches it.
 */
const vaultTreeRequestSeq = new Map<string, number>()

/**
 * Props for the FileExplorer component.
 */
export interface FileExplorerProps {
  /** When set, registers a callback that triggers inline new file creation at root. */
  onRegisterCreateFile?: (trigger: () => void) => void
  /** When set, registers a callback that triggers inline new folder creation at root. */
  onRegisterCreateFolder?: (trigger: () => void) => void
  /** When set, registers a callback that triggers vault creation. */
  onRegisterCreateVault?: (trigger: () => void) => void
  /** When set, registers a callback that triggers canvas creation at root. */
  onRegisterCreateCanvas?: (trigger: () => void) => void
  /** Callback to open the version browser for a specific file. */
  onOpenVersions?: (vaultId: string, filePath: string) => void
}

/**
 * FileExplorer renders all vaults as expandable root-level entries.
 * Expanding a vault lazy-loads its directory tree.
 * Clicking a file opens it in a tab and implicitly selects the vault.
 *
 * Provides context menu actions (new file, rename, delete) on each tree node.
 * Supports drag & drop for moving files and folders within a vault.
 */
export function FileExplorer({ onRegisterCreateFile, onRegisterCreateFolder, onRegisterCreateVault, onRegisterCreateCanvas, onOpenVersions }: FileExplorerProps = {}) {
  // Optional context (not the throwing hook): the explorer also renders without a FeatureProvider.
  const featureContext = useContext(FeatureContext)
  // Optional too: tests and standalone renders have no SearchProvider.
  const searchContext = useContext(SearchContext)
  const publicSharesEnabled = featureContext?.isEnabled('public-shares') ?? false
  const basesEnabled = featureContext?.isEnabled('bases') ?? false
  const vaultLongPress = useLongPress()
  // Empty-area menu: a press that starts on a row belongs to that row's own menu, so don't arm a second timer for it.
  const emptyAreaLongPress = useLongPress()
  const createFileTriggerRef = useRef<(() => void) | null>(null)
  const createFolderTriggerRef = useRef<(() => void) | null>(null)
  const [sortMenuAnchor, setSortMenuAnchor] = useState<{ x: number; y: number } | null>(null)
  // "Show search filter" (Obsidian 1.16): visibility is a per-user+vault setting, the typed text is not kept.
  const { visible: filterVisible, setVisible: setFilterVisible } = useExplorerSearchFilter()
  const [filterQuery, setFilterQuery] = useState('')
  const filterInputRef = useRef<HTMLInputElement>(null)
  const activeFilter = filterVisible ? filterQuery : ''
  const filterActive = isExplorerFilterActive(activeFilter)
  const toggleFilter = useCallback(() => {
    const next = !filterVisible
    setFilterVisible(next)
    if (next) requestAnimationFrame(() => filterInputRef.current?.focus())
    else setFilterQuery('')
  }, [filterVisible, setFilterVisible])
  const emptyAreaPointerDown = (e: React.PointerEvent<Element>): void => {
    // Text fields keep the native selection/paste menu.
    if (e.target instanceof Element && e.target.closest('.tree-node-row, input, textarea, [contenteditable="true"]')) return
    emptyAreaLongPress.onPointerDown(e)
  }
  const { state, dispatch, apiClient } = useAppContext()
  const { tabState, tabDispatch } = useTabContext()
  const { t } = useTranslation()
  const explorerSortOrder = useExplorerSortOrder()
  const selectedVaultPermission = state.vaults.find((v) => v.id === state.selectedVaultId)?.permission
  // app.json showUnsupportedFiles: hide files Slatebase cannot open from the tree only when the key is
  // EXPLICITLY false. Slatebase has always shown every file, so an absent key (and `true`) keeps that —
  // we do not adopt Obsidian's hide-by-default here, or existing vaults would suddenly lose every
  // non-note/media file. Subscribe for re-render, decide on the file's own value.
  useAppConfigValue('showUnsupportedFiles')
  const hideUnsupportedFiles = getAppConfigFileValue('showUnsupportedFiles') === false
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set(getWorkspaceState().expandedPaths))
  const [expandedVaults, setExpandedVaults] = useState<Set<string>>(() => new Set(getWorkspaceState().expandedVaults))
  const [showCreateVaultForm, setShowCreateVaultForm] = useState(false)
  const [renameVaultDialog, setRenameVaultDialog] = useState<{ vaultId: string; name: string; error: string | null } | null>(null)
  const [moveDialog, setMoveDialog] = useState<{ node: DirectoryTree; vaultId: string } | null>(null)
  const [mergeDialog, setMergeDialog] = useState<{ node: DirectoryTree; vaultId: string } | null>(null)
  // Folders the item of the open "Move to…" dialog may go into; empty (not a stuck dialog) if the tree was unloaded meanwhile.
  const moveTree = moveDialog ? state.vaultTrees[moveDialog.vaultId] : undefined
  const moveNodePath = moveDialog?.node.path
  const moveFolders = useMemo(
    () => (moveTree && moveNodePath !== undefined ? [...getValidDropTargets(moveTree, moveNodePath)] : []),
    [moveTree, moveNodePath],
  )
  const [newVaultName, setNewVaultName] = useState('')
  const [vaultValidationError, setVaultValidationError] = useState<string | null>(null)
  const [dragState, setDragState] = useState<DragState>({
    draggedPath: null,
    draggedVaultId: null,
    validTargets: new Set(),
    isMoving: false,
  })
  const [externalDropState, setExternalDropState] = useState<ExternalDropState>({
    targetPath: null,
    targetVaultId: null,
  })
  const [contextMenuState, setContextMenuState] = useState<ContextMenuState>({
    visible: false,
    x: 0,
    y: 0,
    targetNode: null,
    vaultId: null,
  })
  const [inlineInputState, setInlineInputState] = useState<InlineInputState>({
    visible: false,
    mode: 'newFile',
    parentPath: '',
    node: null,
    vaultId: null,
  })
  // The current render's delete, for the effect that handles delete requests from the palette
  const performDeleteRef = useRef<(node: DirectoryTree | null, vaultId: string | null) => void>(() => {})
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; node: DirectoryTree | null; vaultId: string | null }>({
    open: false,
    node: null,
    vaultId: null,
  })

  // Template selector state
  const [templateSelectorOpen, setTemplateSelectorOpen] = useState(false)
  const [templateSelectorVaultId, setTemplateSelectorVaultId] = useState<string | null>(null)
  const [templateTargetDir, setTemplateTargetDir] = useState('')

  // Vault statistics tooltip state
  const [vaultTooltips, setVaultTooltips] = useState<Record<string, string>>({})
  const tooltipFetchRef = useRef<Set<string>>(new Set())

  // Counter to force re-render when favorites change
  const [, setFavoritesVersion] = useState(0)
  // `${vaultId}::${path}` of every note that has a public link (own links only).
  const [sharedKeys, setSharedKeys] = useState<Set<string>>(() => new Set())

  // Several handlers below (delete, rename, move, create, drag/drop, lazy-load) each
  // independently fetch-then-dispatch a fresh tree. Without the sequence guard in
  // vaultTreeRequestSeq, an older request that happens to resolve after a newer one
  // (e.g. a lazy-load expand racing a delete) would overwrite current state with
  // stale data — a deleted file reappearing in the explorer is the visible symptom.
  const refreshVaultTree = useCallback(async (vaultIdToRefresh: string): Promise<DirectoryTree> => {
    const seq = (vaultTreeRequestSeq.get(vaultIdToRefresh) ?? 0) + 1
    vaultTreeRequestSeq.set(vaultIdToRefresh, seq)
    const tree = await apiClient!.fetchVaultTree(vaultIdToRefresh)
    if (vaultTreeRequestSeq.get(vaultIdToRefresh) === seq) {
      dispatch({ type: 'VAULT_TREE_LOADED', payload: { vaultId: vaultIdToRefresh, tree } })
    }
    return tree
  }, [apiClient, dispatch])

  // Persist expanded paths/vaults to workspace store. Once the vault list is known,
  // IDs of vaults that no longer exist are dropped so stale entries do not linger.
  useEffect(() => {
    if (state.vaults.length === 0) {
      updateExpandedState([...expandedPaths], [...expandedVaults])
      return
    }
    const knownIds = new Set(state.vaults.map((v) => v.id))
    updateExpandedState(
      [...expandedPaths].filter((key) => knownIds.has(key.split('::')[0] ?? '')),
      [...expandedVaults].filter((id) => knownIds.has(id)),
    )
  }, [expandedPaths, expandedVaults, state.vaults])

  // On mount: lazy-load trees for vaults that were persisted as expanded
  const hasLoadedPersistedVaultsRef = useRef(false)
  useEffect(() => {
    if (hasLoadedPersistedVaultsRef.current) return
    if (expandedVaults.size === 0) return
    // Wait for the vault list: persisted IDs of vaults that no longer exist (deleted,
    // or no longer shared) must not be fetched — every one of them is a 404 on /tree.
    if (state.vaults.length === 0) return
    hasLoadedPersistedVaultsRef.current = true
    const knownIds = new Set(state.vaults.map((v) => v.id))
    for (const vaultId of expandedVaults) {
      if (!knownIds.has(vaultId)) continue
      if (!state.vaultTrees[vaultId] && apiClient && !state.vaultTreesLoading.has(vaultId)) {
        dispatch({ type: 'VAULT_TREE_LOADING', payload: vaultId })
        refreshVaultTree(vaultId).catch(
          () => { /* silently ignore — vault will show empty */ },
        )
      }
    }
  }, [expandedVaults, state.vaults, state.vaultTrees, state.vaultTreesLoading, dispatch, refreshVaultTree])

  useEffect(() => {
    if (!publicSharesEnabled || !apiClient) return
    let cancelled = false
    const load = (): void => {
      apiClient.listMyPublicShares().then(
        (shares) => { if (!cancelled) setSharedKeys(new Set(shares.map((s) => `${s.vaultId}::${s.filePath}`))) },
        () => { /* markers are optional; keep the last known state */ },
      )
    }
    load()
    window.addEventListener(PUBLIC_SHARES_CHANGED_EVENT, load)
    return () => {
      cancelled = true
      window.removeEventListener(PUBLIC_SHARES_CHANGED_EVENT, load)
    }
  }, [publicSharesEnabled, apiClient])

  /** Check if a file is a favorite for a given vault. */
  const checkIsFavorite = useCallback((vaultId: string, path: string): boolean => {
    return favoritesStore.isFavorite(vaultId, path)
  }, [])

  /** Toggle favorite status for a file. Triggers re-render via version counter. */
  const handleToggleFavorite = useCallback((vaultId: string, path: string) => {
    if (favoritesStore.isFavorite(vaultId, path)) {
      favoritesStore.remove(vaultId, path)
    } else {
      favoritesStore.add(vaultId, path)
    }
    setFavoritesVersion((v) => v + 1)
  }, [])

  // Determine the active file path (from the active tab)
  const activeTab = tabState.tabs.find((tab) => tab.id === tabState.activeTabId)
  const selectedFilePath = activeTab?.filePath ?? null
  const selectedFileVaultId = activeTab?.vaultId ?? null

  // Register the create file trigger for the header button and the command palette
  useEffect(() => {
    const trigger = () => {
      const vaultId = state.selectedVaultId
      if (!vaultId) return
      // app.json `newFileLocation` / `newFileFolderPath`: the vault root, the open note's folder or a fixed folder
      const parentPath = resolveNewNoteFolder(
        getAppConfigValue('newFileLocation'),
        getAppConfigValue('newFileFolderPath'),
        selectedFileVaultId === vaultId ? selectedFilePath : null,
        state.vaultTrees[vaultId],
      )
      setInlineInputState({
        visible: true,
        mode: 'newFile',
        parentPath,
        node: null,
        vaultId,
      })
      // Ensure the vault, and the folder the note goes into, are expanded
      setExpandedVaults((prev) => {
        const next = new Set(prev)
        next.add(vaultId)
        return next
      })
      if (parentPath !== '') {
        setExpandedPaths((prev) => {
          const next = new Set(prev)
          let acc = ''
          for (const segment of parentPath.split('/')) {
            acc = acc ? `${acc}/${segment}` : segment
            next.add(`${vaultId}::${acc}`)
          }
          return next
        })
      }
    }
    createFileTriggerRef.current = trigger
    onRegisterCreateFile?.(trigger)
  }, [onRegisterCreateFile, state.selectedVaultId, state.vaultTrees, selectedFilePath, selectedFileVaultId])

  // Register the create folder trigger for core commands (file-explorer:new-folder)
  useEffect(() => {
    const trigger = () => {
      const vaultId = state.selectedVaultId
      if (!vaultId) return
      setInlineInputState({
        visible: true,
        mode: 'newFolder',
        parentPath: '',
        node: null,
        vaultId,
      })
      setExpandedVaults((prev) => {
        const next = new Set(prev)
        next.add(vaultId)
        return next
      })
    }
    createFolderTriggerRef.current = trigger
    onRegisterCreateFolder?.(trigger)
  }, [onRegisterCreateFolder, state.selectedVaultId])

  // Reveal a specific file or folder in the tree (file-explorer:reveal-active-file
  // core command, and the Breadcrumb's segment clicks — Requirement 7.3/7.4): expand
  // ancestor folders, then scroll the target into view once it's rendered.
  const pendingRevealRef = useRef<{ path: string; kind: 'file' | 'folder' } | null>(null)
  useEffect(() => {
    function applyReveal(detail: { path: string; kind?: 'file' | 'folder'; vaultId?: string } | null | undefined) {
      if (!detail || detail.path === undefined) return
      const vaultId = detail.vaultId ?? state.selectedVaultId
      if (!vaultId) return
      const kind = detail.kind ?? 'file'

      setExpandedVaults((prev) => {
        const next = new Set(prev)
        next.add(vaultId)
        return next
      })

      if (detail.path === '') {
        // Requirement 7.4: the vault-name breadcrumb segment scrolls to vault root —
        // no specific tree node to expand or find, just ensure the vault is open.
        pendingRevealRef.current = null
        const container = document.querySelector('.file-explorer-tree, .file-explorer')
        container?.scrollTo({ top: 0, behavior: 'smooth' })
        return
      }

      pendingRevealRef.current = { path: detail.path, kind }
      setExpandedPaths((prev) => {
        const next = new Set(prev)
        const segments = detail.path.split('/')
        // For a file, expand every ancestor folder (up to, not including, the file itself).
        // For a folder, also expand the folder itself so its contents become visible.
        const depth = kind === 'folder' ? segments.length : segments.length - 1
        let acc = ''
        for (let i = 0; i < depth; i++) {
          acc = acc ? `${acc}/${segments[i]}` : segments[i]
          // TreeNode/handleToggleFolder key expandedPaths by `${vaultId}::${path}`
          // (a folder can share its relative path across vaults), not the bare path.
          next.add(`${vaultId}::${acc}`)
        }
        return next
      })
    }

    function handleRevealFile(e: Event) {
      applyReveal((e as CustomEvent<{ path: string; kind?: 'file' | 'folder'; vaultId?: string }>).detail)
    }

    // Pick up a reveal request made before this listener existed — e.g. auto-reveal
    // or the reveal-active-file command switch the panel to 'explorer' and dispatch
    // in the same tick FileExplorer mounts, so the live event below can be missed.
    // See revealFileBridge.ts. Only consume once a vault is actually selected —
    // otherwise applyReveal would no-op and the request would be lost for good
    // instead of staying pending until selectedVaultId is ready.
    if (state.selectedVaultId) {
      applyReveal(consumePendingReveal())
    }

    window.addEventListener('slatebase:reveal-file', handleRevealFile)
    return () => window.removeEventListener('slatebase:reveal-file', handleRevealFile)
  }, [state.selectedVaultId])

  // Rename/delete a specific file or folder from outside the explorer (tab bar,
  // backlinks/outgoing links, search results, graph nodes — see fileNavigation.ts):
  // expand ancestors so the target row exists in the DOM, then open the same
  // inline-rename / delete-confirm UI a right-click inside the explorer would.
  useEffect(() => {
    function expandAncestors(vaultId: string, path: string, kind: 'file' | 'folder') {
      setExpandedVaults((prev) => {
        const next = new Set(prev)
        next.add(vaultId)
        return next
      })
      setExpandedPaths((prev) => {
        const next = new Set(prev)
        const segments = path.split('/')
        const depth = kind === 'folder' ? segments.length : segments.length - 1
        let acc = ''
        for (let i = 0; i < depth; i++) {
          acc = acc ? `${acc}/${segments[i]}` : segments[i]
          next.add(`${vaultId}::${acc}`)
        }
        return next
      })
    }

    function buildSyntheticNode(path: string, kind: 'file' | 'folder'): DirectoryTree {
      return { name: path.split('/').pop() ?? path, path, type: kind === 'folder' ? 'directory' : 'file' }
    }

    function applyRename(detail: { path: string; kind?: 'file' | 'folder' } | null | undefined) {
      const vaultId = state.selectedVaultId
      if (!detail || !vaultId) return
      const kind = detail.kind ?? 'file'
      expandAncestors(vaultId, detail.path, kind)
      setInlineInputState({
        visible: true,
        mode: 'rename',
        parentPath: '',
        node: buildSyntheticNode(detail.path, kind),
        vaultId,
      })
    }

    function applyDelete(detail: { path: string; kind?: 'file' | 'folder' } | null | undefined) {
      const vaultId = state.selectedVaultId
      if (!detail || !vaultId) return
      const kind = detail.kind ?? 'file'
      const node = buildSyntheticNode(detail.path, kind)
      if (!getAppConfigValue('promptDelete')) {
        performDeleteRef.current(node, vaultId)
        return
      }
      expandAncestors(vaultId, detail.path, kind)
      setDeleteConfirm({ open: true, node, vaultId })
    }

    function applyMove(detail: { path: string; kind?: 'file' | 'folder' } | null | undefined) {
      const vaultId = state.selectedVaultId
      if (!detail || !vaultId) return
      setMoveDialog({ node: buildSyntheticNode(detail.path, detail.kind ?? 'file'), vaultId })
    }

    function handleMoveRequest(e: Event) {
      applyMove((e as CustomEvent<{ path: string; kind?: 'file' | 'folder' }>).detail)
    }
    function handleRenameRequest(e: Event) {
      applyRename((e as CustomEvent<{ path: string; kind?: 'file' | 'folder' }>).detail)
    }
    function handleDeleteRequest(e: Event) {
      applyDelete((e as CustomEvent<{ path: string; kind?: 'file' | 'folder' }>).detail)
    }

    if (state.selectedVaultId) {
      applyRename(consumePendingRename())
      applyDelete(consumePendingDelete())
      applyMove(consumePendingMove())
    }

    window.addEventListener('slatebase:rename-file', handleRenameRequest)
    window.addEventListener('slatebase:delete-file', handleDeleteRequest)
    window.addEventListener('slatebase:move-file', handleMoveRequest)
    return () => {
      window.removeEventListener('slatebase:rename-file', handleRenameRequest)
      window.removeEventListener('slatebase:delete-file', handleDeleteRequest)
      window.removeEventListener('slatebase:move-file', handleMoveRequest)
    }
  }, [state.selectedVaultId])

  // Runs after every render: once the revealed file's/folder's ancestors are expanded
  // and it exists in the DOM, scroll to it and clear the pending request.
  useEffect(() => {
    const pending = pendingRevealRef.current
    if (!pending) return
    const nodeClass = pending.kind === 'folder' ? 'tree-node--directory' : 'tree-node--file'
    // data-node-path (not data-path): the <li> carries Slatebase's own internal
    // tracking attribute, distinct from the `data-path` now on the row's title
    // <button> (see TreeNode.tsx) — that one has to stay a unique, single-element
    // match per row for plugins like Iconize that scrape it via a bare
    // `document.querySelector('[data-path="..."]')`.
    const el = document.querySelector(`[data-node-path="${CSS.escape(pending.path)}"].${nodeClass}`)
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' })
      pendingRevealRef.current = null
    }
  })

  // Register the create vault trigger for the toolbar button
  useEffect(() => {
    if (onRegisterCreateVault) {
      onRegisterCreateVault(() => {
        setShowCreateVaultForm(true)
        setNewVaultName('')
        setVaultValidationError(null)
      })
    }
  }, [onRegisterCreateVault])

  /** Creates a new .canvas file with empty content and opens it. */
  async function createCanvasFile(vaultId: string, parentPath: string) {
    if (!apiClient) return
    setInlineInputState({
      visible: true,
      mode: 'newCanvas',
      parentPath,
      node: null,
      vaultId,
    })
    // Ensure the vault is expanded so the inline input is visible
    setExpandedVaults((prev) => {
      const next = new Set(prev)
      next.add(vaultId)
      return next
    })
  }

  /** Creates a starter `.base` (whole vault, table of file names) with a free name in the folder and opens it. */
  async function createBaseFile(vaultId: string, parentPath: string) {
    if (!apiClient) return
    const starter = [
      'properties:',
      '  file.name:',
      '    displayName: Name',
      'views:',
      '  - type: table',
      '    name: View',
      '    order:',
      '      - file.name',
      '',
    ].join('\n')
    try {
      // The cached tree may be stale; fetch the folder's current children for a collision-free name.
      const tree = await apiClient.fetchVaultTree(vaultId)
      let folder: DirectoryTree | undefined = tree
      for (const segment of parentPath.split('/').filter(Boolean)) {
        folder = folder?.children?.find((c) => c.type === 'directory' && c.name === segment)
      }
      const existing = new Set((folder?.children ?? []).map((c) => c.name))
      let name = 'Neue Base.base'
      for (let i = 2; existing.has(name); i++) name = `Neue Base ${i}.base`
      const filePath = parentPath ? `${parentPath}/${name}` : name
      await apiClient.saveFile(vaultId, filePath, starter)
      setExpandedVaults((prev) => new Set(prev).add(vaultId))
      if (parentPath) {
        setExpandedPaths((prev) => new Set(prev).add(`${vaultId}::${parentPath}`))
      }
      await refreshVaultTree(vaultId)
      if (state.selectedVaultId !== vaultId) {
        dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
      }
      openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, name)
      showToast('success', t('fileOps.created', { name }))
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('fileOps.baseCreateError')))
    }
  }

  // Register the create canvas trigger for the toolbar button
  useEffect(() => {
    if (onRegisterCreateCanvas) {
      onRegisterCreateCanvas(() => {
        const vaultId = state.selectedVaultId
        if (!vaultId || !apiClient) return
        void createCanvasFile(vaultId, '')
      })
    }
  }, [onRegisterCreateCanvas, state.selectedVaultId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Subscribe to vault:change events for statistics cache invalidation
  useEffect(() => {
    return onRealtimeVaultChange((event) => {
      invalidateStatisticsCache(event.vaultId)
      // Clear the tooltip text so it re-fetches on next hover
      setVaultTooltips((prev) => {
        const next = { ...prev }
        delete next[event.vaultId]
        return next
      })
      tooltipFetchRef.current.delete(event.vaultId)
    })
  }, [])

  /** Handle mouse entering a vault entry row — fetch and display statistics tooltip. */
  const handleVaultMouseEnter = useCallback((vaultId: string) => {
    // If we already have a tooltip or fetch is in-flight, use cached
    const cached = getCachedStatistics(vaultId)
    if (cached) {
      setVaultTooltips((prev) => ({ ...prev, [vaultId]: formatStatisticsTooltip(cached) }))
      return
    }

    // Avoid multiple fetches for the same vault
    if (tooltipFetchRef.current.has(vaultId)) return
    tooltipFetchRef.current.add(vaultId)

    if (!apiClient) return

    fetchVaultStatistics(apiClient, vaultId).then((entry) => {
      if (entry) {
        setVaultTooltips((prev) => ({ ...prev, [vaultId]: formatStatisticsTooltip(entry) }))
      } else {
        // Show error text only if no cached value exists
        setVaultTooltips((prev) => {
          if (prev[vaultId]) return prev // Keep existing tooltip
          return { ...prev, [vaultId]: t('fileOps.statisticsUnavailable') }
        })
      }
    }).catch(() => {
      setVaultTooltips((prev) => {
        if (prev[vaultId]) return prev
        return { ...prev, [vaultId]: t('fileOps.statisticsUnavailable') }
      })
    })
  }, [apiClient])

  /** Handle vault creation form submission. */
  async function handleCreateVaultSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = newVaultName.trim()
    if (trimmed.length === 0) {
      setVaultValidationError(t('vault.nameEmpty'))
      return
    }
    if (trimmed.length > 128) {
      setVaultValidationError(t('vault.nameTooLong', { max: 128 }))
      return
    }
    if (state.vaults.some((v) => v.name === trimmed)) {
      setVaultValidationError(t('vault.nameExists', { name: trimmed }))
      return
    }
    if (!apiClient) return

    try {
      const vault = await apiClient.createVault(trimmed)
      dispatch({ type: 'VAULT_CREATED', payload: vault })
      setShowCreateVaultForm(false)
      setNewVaultName('')
      setVaultValidationError(null)
      // Auto-expand the new vault
      setExpandedVaults((prev) => {
        const next = new Set(prev)
        next.add(vault.id)
        return next
      })
      // Select the new vault
      dispatch({ type: 'VAULT_SELECTED', payload: vault.id })
    } catch (err: unknown) {
      setVaultValidationError(extractErrorMessage(err, t('common.error')))
    }
  }

  /** Toggle a vault's expanded state and lazy-load its tree. */
  function handleToggleVault(vaultId: string) {
    // Select this vault on click
    if (state.selectedVaultId !== vaultId) {
      dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
      // Update legacy directoryTree
      const tree = state.vaultTrees[vaultId]
      if (tree) {
        dispatch({ type: 'TREE_LOADED', payload: tree })
      }
    }

    const wasExpanded = expandedVaults.has(vaultId)

    setExpandedVaults((prev) => {
      const next = new Set(prev)
      if (next.has(vaultId)) {
        next.delete(vaultId)
      } else {
        next.add(vaultId)
      }
      return next
    })

    // Lazy-load tree outside of setState updater (avoids dispatch-during-render warning)
    if (!wasExpanded && !state.vaultTrees[vaultId] && apiClient && !state.vaultTreesLoading.has(vaultId)) {
      dispatch({ type: 'VAULT_TREE_LOADING', payload: vaultId })
      refreshVaultTree(vaultId).catch(
        () => { /* silently ignore — vault will show empty */ },
      )
    }
  }

  function handleToggleFolder(path: string) {
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(path)) {
        next.delete(path)
      } else {
        next.add(path)
      }
      return next
    })
  }

  function handleSelectFile(vaultId: string, filePath: string, fileName: string) {
    if (apiClient) {
      // Implicitly select this vault
      if (state.selectedVaultId !== vaultId) {
        dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
        // Update the legacy directoryTree
        const tree = state.vaultTrees[vaultId]
        if (tree) {
          dispatch({ type: 'TREE_LOADED', payload: tree })
        }
      }
      openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, fileName)
    }
  }

  // --- Context Menu Handlers ---

  /**
   * Build extra context menu items contributed by plugins via
   * `workspace.on('file-menu', (menu, file, source) => menu.addItem(...))`
   * (Obsidian's real event for "user right-clicked a file/folder in the
   * explorer"). Returns [] when no plugin is listening (or none are loaded
   * yet), in which case the menu looks exactly as it did before this existed.
   */
  function buildFileMenuItems(node: DirectoryTree): ContextMenuItem[] {
    const file: TFile | TFolder = node.type === 'file'
      ? buildTFileFromPath(node.path)
      : buildTFolderFromPath(node.path, node.name)
    return buildPluginMenuItems('file-menu', [file, 'file-explorer-context-menu'], 'file-explorer-plugin-menu')
  }

  function handleContextMenu(e: React.MouseEvent, node: DirectoryTree, vaultId: string) {
    e.preventDefault()
    e.stopPropagation()
    setContextMenuState({
      visible: true,
      x: e.clientX,
      y: e.clientY,
      targetNode: node,
      vaultId,
    })
  }

  /** Handle right-click on vault row (show context menu with vault root as target). */
  function handleVaultContextMenu(e: React.MouseEvent, vault: VaultInfo) {
    e.preventDefault()
    e.stopPropagation()
    // Create a synthetic root node representing the vault root
    const rootNode: DirectoryTree = {
      name: vault.name,
      path: '',
      type: 'directory',
      children: [],
    }
    setContextMenuState({
      visible: true,
      x: e.clientX,
      y: e.clientY,
      targetNode: rootNode,
      vaultId: vault.id,
    })
  }

  /** Handle right-click on empty area of the file explorer. */
  function handleEmptyAreaContextMenu(e: React.MouseEvent) {
    // Don't override context menu if it bubbled from a child node
    // (child handlers call stopPropagation, so if we get here, it's the empty area)
    e.preventDefault()

    // Use selected vault, or fall back to first vault
    const vaultId = state.selectedVaultId ?? state.vaults[0]?.id
    const vault = vaultId ? state.vaults.find((v) => v.id === vaultId) : undefined

    // Create a synthetic root node for the selected vault (none without vaults: the menu then only offers "Neuer Vault")
    const rootNode: DirectoryTree = {
      name: vault?.name ?? '',
      path: '',
      type: 'directory',
      children: [],
    }
    setContextMenuState({
      visible: true,
      x: e.clientX,
      y: e.clientY,
      targetNode: rootNode,
      vaultId: vault ? vault.id : null,
      emptyArea: true,
    })
  }

  function handleCloseContextMenu() {
    setContextMenuState((prev) => ({ ...prev, visible: false }))
  }

  function handleNewFile(parentPath: string) {
    const vaultId = contextMenuState.vaultId
    if (!vaultId) return
    // Expand the parent folder so the inline input is visible
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      next.add(`${vaultId}::${parentPath}`)
      return next
    })
    setInlineInputState({
      visible: true,
      mode: 'newFile',
      parentPath,
      node: null,
      vaultId,
    })
  }

  function handleNewFolder(parentPath: string) {
    const vaultId = contextMenuState.vaultId
    if (!vaultId) return
    // Expand the parent folder so the inline input is visible
    setExpandedPaths((prev) => {
      const next = new Set(prev)
      next.add(`${vaultId}::${parentPath}`)
      return next
    })
    setInlineInputState({
      visible: true,
      mode: 'newFolder',
      parentPath,
      node: null,
      vaultId,
    })
  }

  async function handleCopyFile(node: DirectoryTree) {
    const vaultId = contextMenuState.vaultId
    if (!vaultId || !apiClient) return

    // Determine a target path for the copy (same directory, with suffix)
    const parentDir = node.path.lastIndexOf('/') === -1
      ? ''
      : node.path.slice(0, node.path.lastIndexOf('/'))
    const ext = node.name.lastIndexOf('.') > 0 ? node.name.slice(node.name.lastIndexOf('.')) : ''
    const baseName = ext ? node.name.slice(0, node.name.lastIndexOf('.')) : node.name
    const copyName = `${baseName}-Kopie${ext}`
    const copyPath = parentDir ? `${parentDir}/${copyName}` : copyName

    try {
      // Read the source file content and save as a copy
      const fileContent = await apiClient.fetchFileContent(vaultId, node.path)
      await apiClient.saveFile(vaultId, copyPath, fileContent.content)
      await refreshVaultTree(vaultId)
      showToast('success', `${copyName}`)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('fileOps.copyError')))
    }
  }

  /** Opens the note picker for "Merge with…". */
  function handleMergeFile(node: DirectoryTree) {
    const vaultId = contextMenuState.vaultId
    if (!vaultId || !apiClient) return
    setMergeDialog({ node, vaultId })
  }

  /** Appends the note to the chosen target note and deletes it, like `note-composer:merge-file`. */
  async function mergeNodeInto(vaultId: string, node: DirectoryTree, targetPath: string) {
    if (!apiClient) return
    if (targetPath === node.path) {
      showToast('error', t('fileOps.mergeSelfError'))
      return
    }
    try {
      const target = await apiClient.fetchFileContent(vaultId, targetPath)
      const source = await apiClient.fetchFileContent(vaultId, node.path)
      await apiClient.saveFile(vaultId, targetPath, `${target.content}\n\n${source.content}`)
      await apiClient.deleteContent(vaultId, node.path)
      tabDispatch({ type: 'CLOSE_TABS_BY_PATH', payload: { pathPrefix: node.path } })
      await refreshVaultTree(vaultId)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('fileOps.mergeError')))
    }
  }

  /** Opens the folder picker ("Move to…"), the touch-friendly counterpart of dragging onto a folder. */
  function handleMoveFile(node: DirectoryTree) {
    const vaultId = contextMenuState.vaultId
    if (!vaultId || !apiClient) return
    setMoveDialog({ node, vaultId })
  }

  async function moveNodeToFolder(vaultId: string, node: DirectoryTree, targetFolderPath: string) {
    if (!apiClient) return
    const fileName = node.path.split('/').pop() ?? node.name
    const destinationPath = targetFolderPath ? `${targetFolderPath}/${fileName}` : fileName

    if (destinationPath === node.path) return

    try {
      await apiClient.moveContent(vaultId, node.path, destinationPath)
      await refreshVaultTree(vaultId)
      tabDispatch({
        type: 'UPDATE_TAB_PATHS',
        payload: { oldPathPrefix: node.path, newPathPrefix: destinationPath },
      })

      // Update favorites path on move
      favoritesStore.updatePath(vaultId, node.path, destinationPath)
      notifyPublicSharesChanged()
      setFavoritesVersion((v) => v + 1)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('fileOps.moveError')))
    }
  }

  function handleExportVault() {
    const vaultId = contextMenuState.vaultId
    if (!vaultId || !apiClient) return
    const vault = state.vaults.find((v) => v.id === vaultId)
    void exportVault(dispatch, apiClient, vaultId, vault?.name)
  }

  /** Opens the search panel with the query scoped to a folder (`path:"folder/"`); the user types the words. */
  function handleSearchInFolder(folderPath: string) {
    if (!searchContext) return
    searchContext.dispatch({ type: 'SET_QUERY', payload: `path:"${folderPath.replace(/"/g, '')}/" ` })
    window.dispatchEvent(new CustomEvent('slatebase:open-search'))
  }

  /** "Copy path" submenu: vault-relative path or the path with the vault name in front. */
  function buildCopyPathItem(node: DirectoryTree, vaultId: string | null): ContextMenuItem {
    const vaultName = state.vaults.find((v) => v.id === vaultId)?.name ?? ''
    const copy = (text: string) => { void navigator.clipboard.writeText(text).then(() => showToast('success', text)).catch(() => { /* clipboard denied */ }) }
    return {
      id: 'copyPath',
      label: t('commonUi.c_fm_copyPath'),
      icon: <Copy size={14} />,
      submenu: [
        { id: 'copyPathVault', label: t('commonUi.c_fm_pathVault'), run: () => copy(node.path) },
        { id: 'copyPathFull', label: t('commonUi.c_fm_pathFull'), run: () => copy(`${vaultName}/${node.path}`) },
      ],
    }
  }

  function handleNewFromTemplate(targetDir = '') {
    const vaultId = contextMenuState.vaultId
    if (!vaultId) return
    setTemplateTargetDir(targetDir)
    setTemplateSelectorVaultId(vaultId)
    setTemplateSelectorOpen(true)
  }

  function handleTemplateFileCreated(filePath: string, fileName: string) {
    const vaultId = templateSelectorVaultId
    if (!vaultId || !apiClient) return
    // Open the created file in a tab
    openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, fileName.endsWith('.md') ? fileName : `${fileName}.md`)
    // Refresh file tree
    refreshVaultTree(vaultId).catch(() => { /* ignore */ })
  }

  function handleRename(node: DirectoryTree) {
    setInlineInputState({
      visible: true,
      mode: 'rename',
      parentPath: '',
      node,
      vaultId: contextMenuState.vaultId,
    })
  }

  function handleDelete(node: DirectoryTree) {
    // app.json `promptDelete` off: no confirmation (the item still goes to the trash)
    if (!getAppConfigValue('promptDelete')) {
      performDelete(node, contextMenuState.vaultId)
      return
    }
    setDeleteConfirm({ open: true, node, vaultId: contextMenuState.vaultId })
  }

  function handleDeleteConfirmed() {
    const node = deleteConfirm.node
    const vaultId = deleteConfirm.vaultId
    setDeleteConfirm({ open: false, node: null, vaultId: null })
    performDelete(node, vaultId)
  }

  function performDelete(node: DirectoryTree | null, vaultId: string | null) {
    if (!node || !vaultId || !apiClient) return

    // Close affected tabs and drop favorites immediately, before the delete request
    // round-trips. Recreating a file at the same path (e.g. a daily note for the same
    // day) reuses a deterministic tab id (vaultId::filePath); if the old tab were still
    // open when that happens, OPEN_TAB would reactivate it with its stale content
    // instead of loading the freshly created file. Doing this synchronously — rather
    // than in the delete's .then() — closes that window regardless of network timing.
    tabDispatch({
      type: 'CLOSE_TABS_BY_PATH',
      payload: { pathPrefix: node.path },
    })
    favoritesStore.removeByPath(vaultId, node.path)
    setFavoritesVersion((v) => v + 1)

    apiClient.deleteContent(vaultId, node.path).then(async () => {
      // Reload tree for this vault
      await refreshVaultTree(vaultId)
      notifyPublicSharesChanged()
    }).catch((err: unknown) => {
      showToast('error', extractErrorMessage(err, t('fileOps.deleteError')))
    })
  }

  useEffect(() => { performDeleteRef.current = performDelete })

  function handleDeleteCancelled() {
    setDeleteConfirm({ open: false, node: null, vaultId: null })
  }

  /** Renames a vault via PATCH; the dialog stays open with the error on conflict. */
  async function handleRenameVault(vaultId: string, name: string) {
    if (!apiClient) return
    try {
      await apiClient.renameVault(vaultId, name)
      dispatch({ type: 'VAULT_RENAMED', payload: { vaultId, name } })
      setRenameVaultDialog(null)
    } catch (err: unknown) {
      setRenameVaultDialog((prev) => (prev ? { ...prev, error: extractErrorMessage(err, t('common.error')) } : prev))
    }
  }

  /** Handles a context menu action selection for the currently targeted node. */
  function handleMenuSelect(action: string) {
    const node = contextMenuState.targetNode
    if (!node) return

    switch (action) {
      case 'newFile': {
        const parentPath = node.type === 'directory'
          ? node.path
          : node.path.lastIndexOf('/') === -1 ? '' : node.path.slice(0, node.path.lastIndexOf('/'))
        handleNewFile(parentPath)
        break
      }
      case 'newFolder': {
        const parentPath = node.type === 'directory'
          ? node.path
          : node.path.lastIndexOf('/') === -1 ? '' : node.path.slice(0, node.path.lastIndexOf('/'))
        handleNewFolder(parentPath)
        break
      }
      case 'newCanvas': {
        const vaultId = contextMenuState.vaultId
        if (!vaultId) break
        const parentPath = node.type === 'directory'
          ? node.path
          : node.path.lastIndexOf('/') === -1 ? '' : node.path.slice(0, node.path.lastIndexOf('/'))
        void createCanvasFile(vaultId, parentPath)
        break
      }
      case 'newBase': {
        const vaultId = contextMenuState.vaultId
        if (!vaultId) break
        const parentPath = node.type === 'directory'
          ? node.path
          : node.path.lastIndexOf('/') === -1 ? '' : node.path.slice(0, node.path.lastIndexOf('/'))
        void createBaseFile(vaultId, parentPath)
        break
      }
      case 'newVault':
        setShowCreateVaultForm(true)
        break
      case 'renameVault': {
        const vault = state.vaults.find((v) => v.id === contextMenuState.vaultId)
        if (vault) setRenameVaultDialog({ vaultId: vault.id, name: vault.name, error: null })
        break
      }
      case 'rename':
        handleRename(node)
        break
      case 'delete':
        handleDelete(node)
        break
      case 'copy':
        void handleCopyFile(node)
        break
      case 'move':
        handleMoveFile(node)
        break
      case 'merge':
        handleMergeFile(node)
        break
      case 'export':
        handleExportVault()
        break
      case 'newFromTemplate':
        handleNewFromTemplate(node.type === 'directory' ? node.path : '')
        break
      case 'searchInFolder':
        handleSearchInFolder(node.path)
        break
      case 'toggleFavorite':
        if (contextMenuState.vaultId) {
          handleToggleFavorite(contextMenuState.vaultId, node.path)
        }
        break
      case 'versions':
        if (contextMenuState.vaultId && onOpenVersions) {
          onOpenVersions(contextMenuState.vaultId, node.path)
        }
        break
      case 'publicShare':
        if (contextMenuState.vaultId) {
          openPublicShareDialog(contextMenuState.vaultId, node.path)
        }
        break
      case 'copyLink':
        void copyLinkWithFeedback(contextMenuState.vaultId, node.path)
        break
    }
  }

  // --- Inline Input Handlers ---

  async function handleInlineConfirm(value: string) {
    const vaultId = inlineInputState.vaultId
    if (!vaultId || !apiClient) return

    if (inlineInputState.mode === 'newFile') {
      const normalizedName = normalizeFileName(value)
      const validationError = validateFileName(normalizedName)
      if (validationError) return

      const filePath = inlineInputState.parentPath
        ? `${inlineInputState.parentPath}/${normalizedName}`
        : normalizedName

      try {
        await apiClient.saveFile(vaultId, filePath, '')
        await refreshVaultTree(vaultId)
        // Implicitly select this vault and open the file
        if (state.selectedVaultId !== vaultId) {
          dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
        }
        openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, normalizedName)
      } catch (err: unknown) {
        const msg = err !== null && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : t('fileOps.createError')
        showToast('error', msg)
      }
    } else if (inlineInputState.mode === 'newFolder') {
      const normalizedName = normalizeFileName(value)
      const validationError = validateFileName(normalizedName)
      if (validationError) return

      const folderPath = inlineInputState.parentPath
        ? `${inlineInputState.parentPath}/${normalizedName}`
        : normalizedName

      // Create a folder by creating a placeholder file inside it, then the folder exists
      // We use saveFile with a .gitkeep or directly with a trailing path that implies directory
      const placeholderPath = `${folderPath}/.gitkeep`

      try {
        await apiClient.saveFile(vaultId, placeholderPath, '')
        // Delete the placeholder — the folder now exists on the backend
        await apiClient.deleteContent(vaultId, placeholderPath)
        await refreshVaultTree(vaultId)
        // Expand the new folder
        setExpandedPaths((prev) => {
          const next = new Set(prev)
          next.add(`${vaultId}::${folderPath}`)
          return next
        })
      } catch (err: unknown) {
        const msg = err !== null && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : t('fileOps.createError')
        showToast('error', msg)
      }
    } else if (inlineInputState.mode === 'newCanvas') {
      const trimmedName = value.trim()
      if (!trimmedName) return
      const validationError = validateFileName(trimmedName.endsWith('.canvas') ? trimmedName : `${trimmedName}.canvas`)
      if (validationError) return

      // Ensure .canvas extension
      const canvasName = trimmedName.endsWith('.canvas') ? trimmedName : `${trimmedName}.canvas`
      const filePath = inlineInputState.parentPath
        ? `${inlineInputState.parentPath}/${canvasName}`
        : canvasName
      const emptyCanvas = '{\n\t"nodes": [],\n\t"edges": []\n}'

      try {
        await apiClient.saveFile(vaultId, filePath, emptyCanvas)
        await refreshVaultTree(vaultId)
        if (state.selectedVaultId !== vaultId) {
          dispatch({ type: 'VAULT_SELECTED', payload: vaultId })
        }
        openTab(tabDispatch, dispatch, apiClient, vaultId, filePath, canvasName)
        showToast('success', t('fileOps.created', { name: canvasName }))
      } catch (err: unknown) {
        showToast('error', extractErrorMessage(err, t('fileOps.canvasCreateError')))
      }
    } else if (inlineInputState.mode === 'rename') {
      const node = inlineInputState.node
      if (!node) return

      let newName = value
      if (newName === node.name) {
        setInlineInputState((prev) => ({ ...prev, visible: false }))
        return
      }

      // For files: preserve original extension if none provided
      if (node.type === 'file') {
        const lastDot = node.name.lastIndexOf('.')
        if (lastDot > 0) {
          const originalExt = node.name.slice(lastDot)
          const newNameHasDot = newName.lastIndexOf('.')
          if (newNameHasDot <= 0) {
            newName = newName + originalExt
          }
        }
      }

      const validationError = validateFileName(newName, 255)
      if (validationError) return

      try {
        await apiClient.renameContent(vaultId, node.path, newName)
        await refreshVaultTree(vaultId)

        // Update tab paths
        const oldPath = node.path
        const parentDir = oldPath.lastIndexOf('/') === -1
          ? ''
          : oldPath.slice(0, oldPath.lastIndexOf('/'))
        const newPath = parentDir ? `${parentDir}/${newName}` : newName

        tabDispatch({
          type: 'UPDATE_TAB_PATHS',
          payload: { oldPathPrefix: oldPath, newPathPrefix: newPath },
        })

        // Update favorites path on rename
        favoritesStore.updatePath(vaultId, oldPath, newPath)
        notifyPublicSharesChanged()
        setFavoritesVersion((v) => v + 1)
      } catch (err: unknown) {
        const msg = err !== null && typeof err === 'object' && 'message' in err
          ? (err as { message: string }).message
          : t('fileOps.renameError')
        showToast('error', msg)
      }
    }

    setInlineInputState((prev) => ({ ...prev, visible: false }))
  }

  function handleInlineCancel() {
    setInlineInputState((prev) => ({ ...prev, visible: false }))
  }

  // --- Drag & Drop Handlers ---

  // HTMLElement: these five handlers are shared with TreeNode, where the
  // title row is a <button> (the old drag-wrapper <div> was folded into it
  // to close an Obsidian-DOM-compat gap — see TreeNode.tsx). The vault-row
  // and explorer-container handlers below stay on HTMLDivElement since those
  // wrappers are still plain divs.
  const handleDragStart = useCallback((e: React.DragEvent<HTMLElement>, nodePath: string, nodeType: 'file' | 'directory', vaultId: string) => {
    const vault = state.vaults.find((v) => v.id === vaultId)
    if (vault?.permission === 'read' || dragState.isMoving) {
      e.preventDefault()
      return
    }

    const tree = state.vaultTrees[vaultId]
    if (!tree) {
      e.preventDefault()
      return
    }

    const validTargets = getValidDropTargets(tree, nodePath)

    setDragState({
      draggedPath: nodePath,
      draggedVaultId: vaultId,
      validTargets,
      isMoving: false,
    })

    e.dataTransfer.effectAllowed = 'copyMove'
    e.dataTransfer.setData('application/x-slatebase-path', nodePath)
    e.dataTransfer.setData('application/x-slatebase-type', nodeType)
    e.dataTransfer.setData('application/x-slatebase-vaultid', vaultId)

    const target = e.currentTarget as HTMLElement
    target.style.opacity = '0.5'
  }, [state.vaults, state.vaultTrees, dragState.isMoving])

  const handleDragEnd = useCallback((e: React.DragEvent<HTMLElement>) => {
    const target = e.currentTarget as HTMLElement
    target.style.opacity = ''
    setDragState((prev) => ({
      ...prev,
      draggedPath: null,
      draggedVaultId: null,
      validTargets: new Set(),
    }))
  }, [])

  const handleDragOver = useCallback((e: React.DragEvent<HTMLElement>, folderPath: string, vaultId: string) => {
    // Internal DnD (moving files within the explorer)
    if (dragState.validTargets.has(folderPath)) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      return
    }

    // External file drag from OS (no internal drag in progress)
    if (!dragState.draggedPath && e.dataTransfer.types.includes('Files')) {
      // Don't accept external drops on read-only vaults
      const vault = state.vaults.find((v) => v.id === vaultId)
      if (vault?.permission === 'read') return

      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'

      setExternalDropState((prev) => {
        if (prev.targetPath === folderPath && prev.targetVaultId === vaultId) return prev
        return { targetPath: folderPath, targetVaultId: vaultId }
      })
    }
  }, [dragState.validTargets, dragState.draggedPath, state.vaults])

  const handleDragLeave = useCallback((_e: React.DragEvent<HTMLElement>, folderPath: string, vaultId: string) => {
    // Clear external drop target when leaving a folder
    setExternalDropState((prev) => {
      if (prev.targetPath === folderPath && prev.targetVaultId === vaultId) {
        return { targetPath: null, targetVaultId: null }
      }
      return prev
    })
  }, [])

  const handleDrop = useCallback(async (e: React.DragEvent<HTMLElement>, targetFolderPath: string, dropVaultId: string) => {
    e.preventDefault()

    // Clear external drop state
    setExternalDropState({ targetPath: null, targetVaultId: null })

    // Check if this is an external file drop from OS
    if (!dragState.draggedPath && e.dataTransfer.files.length > 0) {
      e.stopPropagation()
      if (!apiClient) return

      const vault = state.vaults.find((v) => v.id === dropVaultId)
      if (!vault || vault.permission === 'read') return

      const droppedFiles = Array.from(e.dataTransfer.files)

      // Validate: max 50 files
      if (droppedFiles.length > 50) {
        showToast('error', translateNow('commonUi.c_fe_tooMany', { n: droppedFiles.length }))
        return
      }

      // Validate individual file sizes (100 MB max)
      const maxFileSize = 104857600
      const validFiles: File[] = []
      for (const file of droppedFiles) {
        if (file.size > maxFileSize) {
          showToast('error', translateNow('commonUi.c_fe_tooBig', { name: file.name }))
          continue
        }
        validFiles.push(file)
      }

      if (validFiles.length === 0) return

      try {
        await apiClient.uploadFiles(dropVaultId, validFiles, targetFolderPath)
        await refreshVaultTree(dropVaultId)
      } catch (err) {
        for (const file of validFiles) {
          const reason = err instanceof Error ? err.message : 'Upload fehlgeschlagen'
          showToast('error', `"${file.name}": ${reason}`)
        }
      }
      return
    }

    // Internal DnD: move file/folder within vault
    if (!dragState.validTargets.has(targetFolderPath)) return
    if (!dragState.draggedPath || !dragState.draggedVaultId) return
    if (!apiClient) return

    const vaultId = dragState.draggedVaultId
    const draggedPath = dragState.draggedPath
    const draggedFileName = draggedPath.split('/').pop() ?? draggedPath

    const destinationPath = targetFolderPath
      ? `${targetFolderPath}/${draggedFileName}`
      : draggedFileName

    setDragState({
      draggedPath: null,
      draggedVaultId: null,
      validTargets: new Set(),
      isMoving: true,
    })

    try {
      await apiClient.moveContent(vaultId, draggedPath, destinationPath)
      await refreshVaultTree(vaultId)
      tabDispatch({
        type: 'UPDATE_TAB_PATHS',
        payload: { oldPathPrefix: draggedPath, newPathPrefix: destinationPath },
      })

      // Update favorites path on drag-drop move
      favoritesStore.updatePath(vaultId, draggedPath, destinationPath)
      notifyPublicSharesChanged()
      setFavoritesVersion((v) => v + 1)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('fileOps.moveError')))
    } finally {
      setDragState({
        draggedPath: null,
        draggedVaultId: null,
        validTargets: new Set(),
        isMoving: false,
      })
    }
  }, [dragState.validTargets, dragState.draggedPath, dragState.draggedVaultId, apiClient, state.vaults, tabDispatch, t, refreshVaultTree])

  // --- Root Drop Zone Handlers (per vault) ---

  const handleRootDragOver = useCallback((e: React.DragEvent<HTMLDivElement>, vaultId: string) => {
    // Internal DnD
    if (dragState.validTargets.has('') && dragState.draggedVaultId === vaultId) {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      return
    }
    // External file drag
    if (!dragState.draggedPath && e.dataTransfer.types.includes('Files')) {
      const vault = state.vaults.find((v) => v.id === vaultId)
      if (vault?.permission === 'read') return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = 'copy'
      setExternalDropState((prev) => {
        if (prev.targetPath === '' && prev.targetVaultId === vaultId) return prev
        return { targetPath: '', targetVaultId: vaultId }
      })
    }
  }, [dragState.validTargets, dragState.draggedPath, dragState.draggedVaultId, state.vaults])

  const handleRootDrop = useCallback((e: React.DragEvent<HTMLDivElement>, vaultId: string) => {
    e.preventDefault()
    handleDrop(e, '', vaultId)
  }, [handleDrop])

  /** Clear external drop state when dragging leaves the explorer entirely. */
  const handleExplorerDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    // Only clear if leaving the container itself (not bubbling from children)
    const container = e.currentTarget
    const relatedTarget = e.relatedTarget as Node | null
    if (relatedTarget && container.contains(relatedTarget)) return
    setExternalDropState({ targetPath: null, targetVaultId: null })
  }, [])

  /** Render vault status badges. */
  function renderVaultBadges(vault: VaultInfo) {
    return (
      <>
        {vault.permission === 'read' && (
          <span className="vault-status-icon vault-status-icon--read" title={t('vault.permissionRead')}>
            <Eye size={11} />
          </span>
        )}
        {vault.permission === 'write' && (
          <span className="vault-status-icon vault-status-icon--write" title={t('vault.permissionWrite')}>
            <Pencil size={11} />
          </span>
        )}
        {(vault.shareCount ?? 0) > 0 && (
          <span className="vault-status-icon vault-status-icon--shared" title={t('vault.shared', { count: vault.shareCount ?? 0 })}>
            <Users size={11} />
          </span>
        )}
      </>
    )
  }

  return (
    <div
      className={`file-explorer-container${dragState.isMoving ? ' file-explorer--moving' : ''}`}
      onContextMenu={handleEmptyAreaContextMenu}
      {...emptyAreaLongPress}
      onPointerDown={emptyAreaPointerDown}
      onDragLeave={handleExplorerDragLeave}
    >
      {/* Loading indicator while moving */}
      {dragState.isMoving && (
        <div className="file-explorer-moving-indicator">
          {t('fileOps.moving')}
        </div>
      )}

      <div className="file-explorer-actions" role="toolbar" aria-label={t('commonUi.c_fe_explorer')}>
        {([
          { id: 'newVault', icon: <Database size={15} />, label: t('commonUi.c_newVault'), needsVault: false, action: () => setShowCreateVaultForm(true) },
          { id: 'newFile', icon: <FilePlus size={15} />, label: t('commonUi.c_newFile'), needsVault: true, action: () => createFileTriggerRef.current?.() },
          { id: 'newFolder', icon: <FolderPlus size={15} />, label: t('contextMenu.newFolder'), needsVault: true, action: () => createFolderTriggerRef.current?.() },
          { id: 'newCanvas', icon: <LayoutDashboard size={15} />, label: t('commonUi.c_newCanvas'), needsVault: true, action: () => { if (state.selectedVaultId) void createCanvasFile(state.selectedVaultId, '') } },
          ...(basesEnabled ? [{ id: 'newBase', icon: <Table size={15} />, label: t('commonUi.c_newBase'), needsVault: true, action: () => { if (state.selectedVaultId) void createBaseFile(state.selectedVaultId, '') } }] : []),
          { id: 'sort', icon: <ArrowUpDown size={15} />, label: t('commonUi.c_es_title'), needsVault: true, action: (e: React.MouseEvent) => { const r = e.currentTarget.getBoundingClientRect(); setSortMenuAnchor({ x: r.left, y: r.bottom }) } },
          { id: 'filter', icon: <ListFilter size={15} />, label: filterVisible ? t('commonUi.c_es_filterHide') : t('commonUi.c_es_filterShow'), needsVault: false, pressed: filterVisible, action: toggleFilter },
        ] as Array<{ id: string; icon: React.ReactNode; label: string; needsVault: boolean; pressed?: boolean; action: (e: React.MouseEvent) => void }>).map((item) => {
          const disabled = item.needsVault && (!state.selectedVaultId || selectedVaultPermission === 'read')
          return (
            <button
              key={item.id}
              type="button"
              className="file-explorer-action-btn"
              title={item.label}
              aria-label={item.label}
              aria-disabled={disabled || undefined}
              aria-pressed={item.pressed}
              onClick={disabled ? undefined : item.action}
            >
              {item.icon}
            </button>
          )
        })}
      </div>

      {filterVisible && (
        <ExplorerFilterInput value={filterQuery} onChange={setFilterQuery} inputRef={filterInputRef} />
      )}

      {/* Vault list as tree */}
      {state.vaults.length === 0 ? (
        <p className="file-explorer-empty">{t('vault.noVaults')}</p>
      ) : (
        <>
          <nav className="file-explorer" aria-label={t('commonUi.c_fe_explorer')}>
          {/* nav-files-container: real Obsidian has one vault, so this class
              wraps its whole tree, and its top-level folders/files sit
              directly inside one inner <div> (`.nav-files-container > div >
              .nav-folder`, which themes such as AnuPpuccin's rainbow folders
              select). Slatebase shows several vaults side by side: each
              vault contributes a row <div> followed by one such group <div>
              (tree-node-children--vault) holding its top-level nodes. The
              row stays a sibling of the group, not inside it, so `:nth-child`
              rainbow colours start at the vault's first folder. */}
          <div className="file-explorer-tree nav-files-container" role="tree">
            {state.vaults.map((vault) => {
              const isExpanded = expandedVaults.has(vault.id)
              const isSelected = state.selectedVaultId === vault.id
              const rawTree = state.vaultTrees[vault.id]
              // Hide unsupported files only when explicitly turned off (folders always stay).
              const tree = rawTree && hideUnsupportedFiles ? filterUnsupportedFiles(rawTree) : rawTree
              const isLoading = state.vaultTreesLoading.has(vault.id)
              const permission = vault.permission
              // Search filter: only loaded trees can be filtered; folders with a match below them show open.
              const visibleChildren = (tree?.children ?? []).filter((child: DirectoryTree) => child.name !== '.trash' && child.name !== '.versions')
              const filtered = filterExplorerChildren(visibleChildren, activeFilter)
              const treeExpandedPaths = filterActive
                ? new Set([...expandedPaths, ...filtered.expandedFolders.map((path) => `${vault.id}::${path}`)])
                : expandedPaths

              // Show new file/folder/canvas input at vault root level
              const showRootNewFileInput = inlineInputState.visible
                && (inlineInputState.mode === 'newFile' || inlineInputState.mode === 'newFolder' || inlineInputState.mode === 'newCanvas')
                && inlineInputState.parentPath === ''
                && inlineInputState.vaultId === vault.id

              return (
                <React.Fragment key={vault.id}>
                <div className="tree-node tree-node--vault">
                  <div
                    className={`tree-node-row tree-node-row--vault${isSelected ? ' tree-node-row--vault-selected' : ''}${(externalDropState.targetPath === '' && externalDropState.targetVaultId === vault.id) || (dragState.draggedPath !== null && dragState.draggedVaultId === vault.id && dragState.validTargets.has('')) ? ' tree-node--drop-target' : ''}`}
                    onContextMenu={(e) => handleVaultContextMenu(e, vault)}
                    {...vaultLongPress}
                    onMouseEnter={() => handleVaultMouseEnter(vault.id)}
                    onDragOver={(e) => handleRootDragOver(e, vault.id)}
                    onDragLeave={() => setExternalDropState((prev) => prev.targetPath === '' && prev.targetVaultId === vault.id ? { targetPath: null, targetVaultId: null } : prev)}
                    onDrop={(e) => handleRootDrop(e, vault.id)}
                  >
                    <button
                      type="button"
                      className="tree-node-toggle tree-node-toggle--vault"
                      aria-expanded={isExpanded}
                      onClick={() => handleToggleVault(vault.id)}
                      title={vaultTooltips[vault.id] || vault.name}
                    >
                      <span className="tree-node-chevron" aria-hidden="true">
                        {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                      </span>
                      <Database size={14} style={{ flexShrink: 0, color: isSelected ? 'var(--accent)' : 'var(--sidebar-text)' }} />
                      <span className="tree-node-name tree-node-name--vault">
                        {vault.name}
                      </span>
                      {renderVaultBadges(vault)}
                    </button>
                  </div>
                </div>

                  {/* Vault content (expanded) */}
                  {isExpanded && (
                    <div
                      className="tree-node-children tree-node-children--vault tree-item-children nav-folder-children"
                      role="group"
                      onDragOver={(e) => { if (e.target === e.currentTarget) handleRootDragOver(e, vault.id) }}
                      onDrop={(e) => { if (e.target === e.currentTarget) handleRootDrop(e, vault.id) }}
                    >
                      {isLoading && (
                        <div className="tree-node tree-node--loading">
                          <span className="tree-node-loading-text">{t('common.loading')}</span>
                        </div>
                      )}
                      {!isLoading && tree?.children && tree.children.length > 0 && (
                        sortExplorerEntries(filtered.children, explorerSortOrder).map((child) => (
                          <TreeNode
                            key={child.path}
                            node={child}
                            selectedFilePath={selectedFileVaultId === vault.id ? selectedFilePath : null}
                            expandedPaths={treeExpandedPaths}
                            onToggleFolder={handleToggleFolder}
                            onSelectFile={(filePath, fileName) => handleSelectFile(vault.id, filePath, fileName)}
                            dragState={dragState}
                            externalDropState={externalDropState}
                            permission={permission}
                            vaultId={vault.id}
                            onDragStart={handleDragStart}
                            onDragEnd={handleDragEnd}
                            onDragOver={handleDragOver}
                            onDragLeave={handleDragLeave}
                            onDrop={handleDrop}
                            onContextMenu={handleContextMenu}
                            inlineInputState={inlineInputState}
                            onInlineConfirm={handleInlineConfirm}
                            onInlineCancel={handleInlineCancel}
                            isFavorite={(path) => checkIsFavorite(vault.id, path)}
                            onToggleFavorite={(path) => handleToggleFavorite(vault.id, path)}
                            isShared={publicSharesEnabled ? (path) => sharedKeys.has(`${vault.id}::${path}`) : undefined}
                          />
                        ))
                      )}
                      {!isLoading && filterActive && tree?.children && tree.children.length > 0 && filtered.children.length === 0 && (
                        <div className="tree-node tree-node--empty">
                          <span className="tree-node-empty-text" role="status">{t('commonUi.c_es_filterNoMatches')}</span>
                        </div>
                      )}
                      {!isLoading && tree && (!tree.children || tree.children.length === 0) && (
                        <div className="tree-node tree-node--empty">
                          <span className="tree-node-empty-text">{t('vault.empty')}</span>
                        </div>
                      )}
                      {showRootNewFileInput && (
                        <div className="tree-node tree-node--file">
                          <div className="tree-node-row">
                            <InlineInput
                              initialValue=""
                              onConfirm={handleInlineConfirm}
                              onCancel={handleInlineCancel}
                              validate={(value) => {
                                if (inlineInputState.mode === 'newCanvas') {
                                  const name = value.trim().endsWith('.canvas') ? value.trim() : `${value.trim()}.canvas`
                                  return validateFileName(name)
                                }
                                const normalized = normalizeFileName(value)
                                return validateFileName(normalized)
                              }}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </React.Fragment>
              )
            })}
          </div>
        </nav>
        </>
      )}

      {/* Create Vault Form */}
      {showCreateVaultForm && (
        <div className="file-explorer-create-vault">
          <form className="file-explorer-create-vault-form" onSubmit={handleCreateVaultSubmit}>
            <input
              type="text"
              className="file-explorer-create-vault-input"
              placeholder={t('vault.vaultNamePlaceholder')}
              value={newVaultName}
              onChange={(e) => setNewVaultName(e.target.value)}
              maxLength={128}
              aria-label={t('vault.vaultNameLabel')}
              autoFocus
            />
            <div className="file-explorer-create-vault-actions">
              <button type="submit" className="file-explorer-create-vault-submit">OK</button>
              <button type="button" className="file-explorer-create-vault-cancel" onClick={() => setShowCreateVaultForm(false)}>×</button>
            </div>
            {vaultValidationError && (
              <p className="file-explorer-create-vault-error" role="alert">{vaultValidationError}</p>
            )}
          </form>
        </div>
      )}

      {/* Context Menu */}
      {contextMenuState.visible && contextMenuState.targetNode && (() => {
        const node = contextMenuState.targetNode!
        const permission = state.vaults.find((v) => v.id === contextMenuState.vaultId)?.permission ?? 'read'
        const isReadOnly = permission === 'read'
        const isRoot = node.path === ''
        const isFile = node.type === 'file'
        const isFolder = node.type === 'directory' && !isRoot

        let menuItems: ContextMenuItem[]

        if (isReadOnly) {
          // Read-only users: no write actions, show hint
          // Copying a link only needs read access, so a file still offers it.
          menuItems = [
            ...(isFile ? [{ id: 'copyLink', label: t('contextMenu.copyLink'), icon: <Link size={14} /> }] : []),
            { id: 'no-actions', label: t('contextMenu.noActions'), disabled: true },
          ]
        } else if (isFile) {
          // File context menu: Umbenennen, Löschen, Kopieren, Verschieben, Favorit, Versionen
          const fileFavorited = contextMenuState.vaultId
            ? favoritesStore.isFavorite(contextMenuState.vaultId, node.path)
            : false
          menuItems = [
            {
              id: 'toggleFavorite',
              label: fileFavorited ? t('contextMenu.removeFavorite') : t('contextMenu.addFavorite'),
              icon: <Star size={14} />,
            },
            { id: 'separator-fav', label: '', separator: true },
            { id: 'rename', label: t('contextMenu.rename'), icon: <Pencil size={14} /> },
            { id: 'delete', label: t('contextMenu.delete'), icon: <Trash2 size={14} /> },
            { id: 'separator-1', label: '', separator: true },
            { id: 'copy', label: t('contextMenu.copy'), icon: <Copy size={14} /> },
            { id: 'move', label: t('contextMenu.move'), icon: <Move size={14} /> },
            ...(node.name.toLowerCase().endsWith('.md')
              ? [{ id: 'merge', label: t('commonUi.c_fm_merge'), icon: <Merge size={14} /> }]
              : []),
            { id: 'separator-2', label: '', separator: true },
            { id: 'copyLink', label: t('contextMenu.copyLink'), icon: <Link size={14} /> },
            buildCopyPathItem(node, contextMenuState.vaultId),
            { id: 'versions', label: 'Versionen', icon: <History size={14} /> },
            // Public links are for notes only, and only while the admin has enabled the feature.
            ...(publicSharesEnabled && node.name.toLowerCase().endsWith('.md')
              ? [{ id: 'publicShare', label: t('commonUi.c_fe_publicLink'), icon: <Link2 size={14} /> }]
              : []),
          ]
          menuItems = [...menuItems, ...buildFileMenuItems(node)]
        } else if (isFolder) {
          // Folder context menu: Neuer Ordner, Neue Datei, Neues Canvas, Umbenennen, Löschen
          menuItems = [
            { id: 'newFolder', label: t('contextMenu.newFolder'), icon: <FolderPlus size={14} /> },
            { id: 'newFile', label: t('contextMenu.newFile'), icon: <FilePlus size={14} /> },
            { id: 'newCanvas', label: 'Neues Canvas', icon: <LayoutDashboard size={14} /> },
            ...(basesEnabled ? [{ id: 'newBase', label: 'Neue Base', icon: <Database size={14} /> }] : []),
            { id: 'newFromTemplate', label: 'Neue Notiz aus Vorlage', icon: <FileText size={14} /> },
            { id: 'separator-1', label: '', separator: true },
            { id: 'rename', label: t('contextMenu.rename'), icon: <Pencil size={14} /> },
            { id: 'move', label: t('contextMenu.move'), icon: <Move size={14} /> },
            { id: 'delete', label: t('contextMenu.delete'), icon: <Trash2 size={14} /> },
            { id: 'separator-2', label: '', separator: true },
            { id: 'searchInFolder', label: t('commonUi.c_fm_searchInFolder'), icon: <Search size={14} /> },
            buildCopyPathItem(node, contextMenuState.vaultId),
          ]
          menuItems = [...menuItems, ...buildFileMenuItems(node)]
        } else {
          // Vault entry context menu: Neuer Ordner, Neue Datei, Neues Canvas, Neue Notiz aus Vorlage, Export
          menuItems = [
            { id: 'newFolder', label: t('contextMenu.newFolder'), icon: <FolderPlus size={14} /> },
            { id: 'newFile', label: t('contextMenu.newFile'), icon: <FilePlus size={14} /> },
            { id: 'newCanvas', label: 'Neues Canvas', icon: <LayoutDashboard size={14} /> },
            ...(basesEnabled ? [{ id: 'newBase', label: 'Neue Base', icon: <Database size={14} /> }] : []),
            { id: 'newFromTemplate', label: 'Neue Notiz aus Vorlage', icon: <FileText size={14} /> },
            { id: 'separator-1', label: '', separator: true },
            ...(permission === 'owner' ? [{ id: 'renameVault', label: t('vault.renameVault'), icon: <Pencil size={14} /> }] : []),
            { id: 'export', label: t('contextMenu.export'), icon: <Download size={14} /> },
          ]
        }

        if (contextMenuState.emptyArea) {
          // Below the vault list: "Neuer Vault" first, then the selected vault's root actions (none without vault / when read-only).
          const rootItems = !contextMenuState.vaultId || isReadOnly ? [] : menuItems
          menuItems = [
            { id: 'newVault', label: t('vault.newVault'), icon: <Database size={14} /> },
            ...(rootItems.length > 0 ? [{ id: 'separator-vault', label: '', separator: true }, ...rootItems] : []),
          ]
        }

        // Sorting applies to the whole explorer, so every folder-level menu offers it (not files, not read-only).
        if (!isReadOnly && !isFile && contextMenuState.vaultId) {
          menuItems = [
            ...menuItems,
            { id: 'separator-sort', label: '', separator: true },
            {
              id: 'explorerSort',
              label: t('commonUi.c_es_title'),
              icon: <ArrowUpDown size={14} />,
              submenu: buildExplorerSortMenuItems(getExplorerSortLabels(t), explorerSortOrder, (order) => changeExplorerSortOrder(t, order)),
            },
            { id: 'explorerFilter', label: t('commonUi.c_es_filterShow'), icon: <ListFilter size={14} />, checked: filterVisible, run: toggleFilter },
          ]
        }

        return (
          <ContextMenu
            x={contextMenuState.x}
            y={contextMenuState.y}
            items={menuItems}
            onClose={handleCloseContextMenu}
            onSelect={handleMenuSelect}
          />
        )
      })()}

      {sortMenuAnchor && (
        <ContextMenu
          x={sortMenuAnchor.x}
          y={sortMenuAnchor.y}
          items={buildExplorerSortMenuItems(getExplorerSortLabels(t), explorerSortOrder, (order) => changeExplorerSortOrder(t, order))}
          onClose={() => setSortMenuAnchor(null)}
          onSelect={() => setSortMenuAnchor(null)}
        />
      )}

      {renameVaultDialog && (
        <RenameVaultModal
          open
          currentName={renameVaultDialog.name}
          error={renameVaultDialog.error}
          onCancel={() => setRenameVaultDialog(null)}
          onSubmit={(name) => { void handleRenameVault(renameVaultDialog.vaultId, name) }}
        />
      )}

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={deleteConfirm.open}
        title={t('fileOps.deleteConfirmTitle')}
        message={
          deleteConfirm.node?.type === 'directory'
            ? t('fileOps.deleteConfirmFolder', { name: deleteConfirm.node?.name ?? '' })
            : t('fileOps.deleteConfirmMessage', { name: deleteConfirm.node?.name ?? '' })
        }
        confirmLabel={t('common.delete')}
        variant="danger"
        onConfirm={handleDeleteConfirmed}
        onCancel={handleDeleteCancelled}
      />

      {/* Move-to folder picker */}
      {moveDialog && (
        <MoveTargetDialog
          itemName={moveDialog.node.name}
          vaultName={state.vaults.find((v) => v.id === moveDialog.vaultId)?.name ?? ''}
          folders={moveFolders}
          currentFolder={moveDialog.node.path.includes('/') ? moveDialog.node.path.slice(0, moveDialog.node.path.lastIndexOf('/')) : ''}
          onSelect={(folder) => {
            const { vaultId, node } = moveDialog
            setMoveDialog(null)
            void moveNodeToFolder(vaultId, node, folder)
          }}
          onClose={() => setMoveDialog(null)}
        />
      )}

      {/* Merge-with note picker */}
      {mergeDialog && state.vaultTrees[mergeDialog.vaultId] && (
        <MergeTargetDialog
          itemName={mergeDialog.node.name}
          sourcePath={mergeDialog.node.path}
          tree={state.vaultTrees[mergeDialog.vaultId] as DirectoryTree}
          onSelect={(targetPath) => {
            const { vaultId, node } = mergeDialog
            setMergeDialog(null)
            void mergeNodeInto(vaultId, node, targetPath)
          }}
          onClose={() => setMergeDialog(null)}
        />
      )}

      {/* Template Selector Modal */}
      {templateSelectorVaultId && apiClient && (
        <TemplateSelector
          isOpen={templateSelectorOpen}
          onClose={() => setTemplateSelectorOpen(false)}
          apiClient={apiClient}
          vaultId={templateSelectorVaultId}
          targetDir={templateTargetDir}
          onFileCreated={handleTemplateFileCreated}
        />
      )}
    </div>
  )
}
