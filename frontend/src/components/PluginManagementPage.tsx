import './PluginManagementPage.css'
import { useState, useEffect, useCallback, useRef, useContext, type KeyboardEvent, type ReactNode } from 'react'
import type { IApiClient, PluginInstallResult, PluginManifest, PluginRegistryData } from '../api'
import { PluginUpload } from './PluginUpload'
import { CompatibilityAnalyzer } from '../plugins/compat/compatibility-analyzer'
import type { ApiCallClassification } from '../plugins/compat/compatibility-analyzer'
import { PluginContext } from '../plugins/compat/plugin-context'
import {
  Plug, Settings, AlertTriangle, RefreshCw, ChevronDown, ChevronRight, ChevronLeft,
  CheckCircle2, AlertCircle, HelpCircle, XCircle, Save, Trash2, Loader2,
} from 'lucide-react'
import { ConfirmModal } from './ConfirmModal'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
import { extractErrorMessage } from '../utils/error'
import { useTranslation, translateNow } from '../i18n'
import { PluginStoreBrowser, PluginDetailPanel } from './plugin-store'
import type { PluginStoreDisplayEntry } from './plugin-store'
import { mountSettingTab, waitForElement } from '../plugins/compat/setting-tab-mount'
import { useVaultPluginChanges } from '../hooks/useVaultPluginChanges'
import { subscribeSettingsReveal, takePluginRevealRequest } from '../state/settingsSearchTarget'
import { revealSettingText } from './settings/revealSettingText'
import { showToast } from './ToastNotification'
import { toastFailure, warnFailure } from '../utils/reportFailure'

// ─── Types ───────────────────────────────────────────────────────────────────

/** Tab for plugin management page */
type PluginTab = 'installed' | 'available' | 'import'

/** Plugin status types */
type PluginStatus = 'active' | 'inactive' | 'error' | 'loading'

/** Compatibility levels */
type CompatibilityLevel = 'full' | 'partial' | 'unsupported' | 'unknown'

/** Merged plugin data for display */
interface PluginDisplayItem {
  pluginId: string
  name: string
  version: string
  author: string
  description: string
  status: PluginStatus
  compatibilityLevel: CompatibilityLevel
  compatibilityReasons: string[]
  compatibilityApiCalls: ApiCallClassification[]
  error?: string
  hasSettings: boolean
  hasEvalUsage: boolean
}

/** Props for the PluginManagementPage component. */
export interface PluginManagementPageProps {
  /** API client instance for making authenticated requests. */
  apiClient: IApiClient
  /** Current vault ID to manage plugins for. */
  vaultId: string
}

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * Plugin management page displaying installed plugins with controls for
 * activation/deactivation, settings, and compatibility details.
 */
export function PluginManagementPage({ apiClient, vaultId }: PluginManagementPageProps) {
  const { t } = useTranslation()
  const [activeTab, setActiveTab] = useState<PluginTab>('installed')
  const [plugins, setPlugins] = useState<PluginDisplayItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedPlugin, setExpandedPlugin] = useState<string | null>(null)
  const [togglingPlugins, setTogglingPlugins] = useState<Set<string>>(new Set())
  const [reloadingPlugins, setReloadingPlugins] = useState<Set<string>>(new Set())
  const [registryData, setRegistryData] = useState<PluginRegistryData | null>(null)
  const [settingsModal, setSettingsModal] = useState<{ pluginId: string; pluginName: string } | null>(null)
  const [settingsJson, setSettingsJson] = useState('')
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState<{ pluginId: string; pluginName: string } | null>(null)
  const [deletingPlugins, setDeletingPlugins] = useState<Set<string>>(new Set())
  const [evalWarningConfirm, setEvalWarningConfirm] = useState<{ pluginId: string; pluginName: string } | null>(null)
  const [updateCount, setUpdateCount] = useState<number>(0)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<Map<string, { latestVersion: string; repo: string }>>(new Map())
  const [hasCheckedUpdates, setHasCheckedUpdates] = useState(false)
  const [updatingPlugins, setUpdatingPlugins] = useState<Set<string>>(new Set())
  const [isUpdatingAll, setIsUpdatingAll] = useState(false)
  const [activateAfterInstall, setActivateAfterInstall] = useState(false)
  const [detailPluginId, setDetailPluginId] = useState<string | null>(null)
  /** Repo per plugin id, learned from the community list (installed manifests carry none). */
  const [detailRepos, setDetailRepos] = useState<Map<string, string>>(new Map())

  const analyzerRef = useRef(new CompatibilityAnalyzer())
  const settingsContainerRef = useRef<HTMLDivElement>(null)
  /** Counts opened settings dialogs, so a late result of an earlier open never touches the current one. */
  const settingsOpenRef = useRef(0)
  const pluginContext = useContext(PluginContext)
  // The provider builds a new context value on every render. Read it through a ref in the
  // load callbacks: as a dependency it re-ran the initial (non-silent) load on each provider
  // render, which swapped the page to its loading state and remounted an open settings dialog
  // with an empty host (Leaflet's settings flashed and vanished).
  const pluginContextRef = useRef(pluginContext)
  useEffect(() => {
    pluginContextRef.current = pluginContext
  }, [pluginContext])

  // ─── Background: Analyze compatibility + detect settings ───────────────

  /**
   * Fetches bundles for all plugins, runs compatibility analysis, and checks
   * if settings exist. Updates both the display list and the persisted registry.
   */
  const analyzeAndDetectSettings = useCallback(async (
    manifests: PluginManifest[],
    _registry: PluginRegistryData | null,
  ): Promise<void> => {
    const updates: Array<{
      pluginId: string
      compatibilityLevel?: CompatibilityLevel
      compatibilityReasons?: string[]
      compatibilityApiCalls?: ApiCallClassification[]
      hasSettings?: boolean
    }> = []

    await Promise.all(manifests.map(async (manifest) => {
      const update: {
        pluginId: string
        compatibilityLevel?: CompatibilityLevel
        compatibilityReasons?: string[]
        compatibilityApiCalls?: ApiCallClassification[]
        hasSettings?: boolean
      } = {
        pluginId: manifest.id,
      }

      // 1. Compatibility analysis (always run to populate reasons/apiCalls)
      try {
        const bundle = await apiClient.loadBundle(vaultId, manifest.id)
        const report = analyzerRef.current.analyze(bundle, manifest)
        update.compatibilityLevel = report.level
        update.compatibilityReasons = report.reasons
        update.compatibilityApiCalls = report.apiCalls
      } catch (err) {
        warnFailure('plugins', err, `compatibility of "${manifest.id}" stays unknown`)
      }

      // 2. Settings icon: show it only when the plugin actually has something to configure —
      // either a native settings tab (addSettingTab) or a non-empty data.json to raw-edit.
      // A plugin with neither (e.g. Base Graph) would otherwise open an empty {} JSON editor.
      let hasSettings = pluginContextRef.current?.settingTabRegistry.has(manifest.id) ?? false
      if (!hasSettings) {
        try {
          const data = await apiClient.loadSettings(vaultId, manifest.id)
          hasSettings = data !== null && data !== undefined &&
            !(typeof data === 'object' && Object.keys(data as object).length === 0)
        } catch (err) {
          warnFailure('plugins', err, `no settings button for "${manifest.id}"`)
        }
      }
      update.hasSettings = hasSettings

      updates.push(update)
    }))

    // Apply updates to display list
    if (updates.length > 0) {
      setPlugins(prev => prev.map(p => {
        const upd = updates.find(u => u.pluginId === p.pluginId)
        if (!upd) return p
        return {
          ...p,
          compatibilityLevel: upd.compatibilityLevel ?? p.compatibilityLevel,
          compatibilityReasons: upd.compatibilityReasons ?? p.compatibilityReasons,
          compatibilityApiCalls: upd.compatibilityApiCalls ?? p.compatibilityApiCalls,
          hasSettings: upd.hasSettings ?? p.hasSettings,
        }
      }))

      // Compatibility analysis is display-only. Persisting a full registry
      // snapshot here can overwrite newer activation state from the loader.
    }
  }, [apiClient, vaultId])

  // ─── Load plugins ──────────────────────────────────────────────────────

  /**
   * Loads the plugin list and the registry. `silent` is for background refreshes (another user or
   * a sync changed the vault): no loading state, no error banner, so the list does not flicker and
   * a failed refresh keeps what is shown. Running plugins are never touched by this.
   */
  const loadPlugins = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true)
      setError(null)
    }
    try {
      const [manifestsResult, registry] = await Promise.all([
        apiClient.listPlugins(vaultId),
        apiClient.loadRegistry(vaultId).catch((err: unknown) => { warnFailure('plugins', err, 'the plugin registry is treated as empty'); return null }),
      ])

      const manifests: PluginManifest[] = manifestsResult.plugins ?? []
      setRegistryData(registry)

      const merged: PluginDisplayItem[] = manifests.map((manifest) => {
        const regEntry = registry?.plugins?.[manifest.id]
        return {
          pluginId: manifest.id,
          name: manifest.name,
          version: manifest.version,
          author: manifest.author ?? translateNow('commonUi.c_pm_unknown'),
          description: manifest.description ?? '',
          status: regEntry?.status === 'loading'
            ? 'active'
            : (regEntry?.status as PluginStatus) ?? 'inactive',
          compatibilityLevel: (regEntry?.compatibilityLevel as CompatibilityLevel) ?? 'unknown',
          compatibilityReasons: [],
          compatibilityApiCalls: [],
          error: regEntry?.error,
          // Conservative default: the settings icon is shown only after the background analysis
          // confirms a native settings tab or a non-empty data.json, so a settings-less plugin
          // never flashes an icon that opens an empty editor.
          hasSettings: false,
          hasEvalUsage: regEntry?.hasEvalUsage === true,
        }
      })

      setPlugins(merged)

      // Background: Analyze compatibility and detect settings for each plugin
      void analyzeAndDetectSettings(manifests, registry)
    } catch (err: unknown) {
      if (!silent) setError(extractErrorMessage(err, translateNow('commonUi.c_pm_loadFailed')))
    } finally {
      if (!silent) setLoading(false)
    }
  }, [apiClient, vaultId, analyzeAndDetectSettings])

  // Another user, tab or a sync installed, updated, deleted or (de)activated a plugin
  useVaultPluginChanges(vaultId, () => void loadPlugins(true))

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadPlugins()
  }, [loadPlugins])

  // A settings-search hit inside a plugin's own settings: open that plugin's dialog, then scroll to the text.
  // The request may have been issued before this page mounted (the section loads lazily), hence the initial take.
  const openSettingsRef = useRef(openSettings)
  useEffect(() => {
    openSettingsRef.current = openSettings
  })
  useEffect(() => {
    let stopReveal: (() => void) | null = null
    let disposed = false
    const handle = (): void => {
      const request = takePluginRevealRequest()
      if (request === null) return
      const name = pluginContextRef.current?.plugins.find((p) => p.pluginId === request.pluginId)?.manifest.name ?? request.pluginId
      void (async () => {
        await openSettingsRef.current(request.pluginId, name)
        if (disposed || request.text === '') return
        const host = await waitForElement(() => settingsContainerRef.current)
        if (disposed || host === null) return
        stopReveal?.()
        stopReveal = revealSettingText(host, request.text)
      })()
    }
    handle()
    const unsubscribe = subscribeSettingsReveal(handle)
    return () => {
      disposed = true
      unsubscribe()
      stopReveal?.()
    }
  }, [])

  // Leaving the section or closing the window while a plugin's settings are open must still call hide() on its tab.
  const openSettingsPluginRef = useRef<string | null>(null)
  useEffect(() => {
    openSettingsPluginRef.current = settingsModal?.pluginId ?? null
  }, [settingsModal])
  useEffect(() => () => {
    const id = openSettingsPluginRef.current
    if (id === null) return
    const tab = pluginContextRef.current?.settingTabRegistry.get(id)
    if (tab) { try { tab.hide() } catch (err) { warnFailure('plugins', err, 'the settings tab did not close cleanly') } }
  }, [])

  // Check for available updates on mount (for badge on "Verfügbare Plugins" tab)
  useEffect(() => {
    void (async () => {
      try {
        const result = await apiClient.checkPluginUpdates(vaultId)
        const map = new Map<string, { latestVersion: string; repo: string }>()
        for (const info of result.plugins) {
          if (info.hasUpdate) map.set(info.pluginId, { latestVersion: info.latestVersion, repo: info.repo })
        }
        setUpdateInfo(map)
        setUpdateCount(map.size)
        setHasCheckedUpdates(true)
      } catch (err) {
        warnFailure('plugins', err, 'the update check is skipped')
      }
    })()
  }, [apiClient, vaultId])

  // ─── Check for updates handler ─────────────────────────────────────────

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true)
    try {
      const result = await apiClient.checkPluginUpdates(vaultId)
      const map = new Map<string, { latestVersion: string; repo: string }>()
      let count = 0
      for (const info of result.plugins) {
        if (info.hasUpdate) {
          map.set(info.pluginId, { latestVersion: info.latestVersion, repo: info.repo })
          count++
        }
      }
      setUpdateInfo(map)
      setUpdateCount(count)
      setHasCheckedUpdates(true)
    } catch (err) {
      toastFailure('plugin-updates', err)
    } finally {
      setCheckingUpdates(false)
    }
  }

  // ─── README detail (same panel as in the store) ─────────────────────────

  /** Opens the README panel; the repo comes from the update check or the community list. */
  async function openDetail(plugin: PluginDisplayItem): Promise<void> {
    let repo = updateInfo.get(plugin.pluginId)?.repo ?? detailRepos.get(plugin.pluginId)
    if (!repo) {
      try {
        const { plugins: list } = await apiClient.getStorePlugins()
        repo = list.find((entry) => entry.id === plugin.pluginId)?.repo
      } catch (err: unknown) {
        toastFailure('plugins', err)
        return
      }
    }
    if (!repo) {
      console.warn(`[plugins] no community entry for "${plugin.pluginId}", README not loadable`)
      showToast('warning', t('pluginStore.detailNoRepo'))
      return
    }
    const found = repo
    setDetailRepos((prev) => new Map(prev).set(plugin.pluginId, found))
    setDetailPluginId(plugin.pluginId)
  }

  function buildDetailEntry(plugin: PluginDisplayItem, repo: string): PluginStoreDisplayEntry {
    const update = updateInfo.get(plugin.pluginId)
    return {
      id: plugin.pluginId,
      name: plugin.name,
      author: plugin.author,
      description: plugin.description,
      repo,
      isInstalled: true,
      isInactive: plugin.status === 'inactive',
      installedVersion: plugin.version,
      ...(update ? { latestVersion: update.latestVersion } : {}),
      hasUpdate: update !== undefined,
      status: updatingPlugins.has(plugin.pluginId)
        ? 'updating'
        : update ? 'update-available' : 'installed',
    }
  }

  // ─── Update single plugin handler ───────────────────────────────────────

  async function handleUpdatePlugin(pluginId: string): Promise<void> {
    setUpdatingPlugins(prev => new Set(prev).add(pluginId))
    try {
      await apiClient.updatePlugin(vaultId, pluginId)
      // Remove from updateInfo after successful update
      setUpdateInfo(prev => {
        const next = new Map(prev)
        next.delete(pluginId)
        return next
      })
      setUpdateCount(prev => Math.max(0, prev - 1))
      // Reload plugins to show new version
      void loadPlugins()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('pluginStore.update') + ' fehlgeschlagen'))
    } finally {
      setUpdatingPlugins(prev => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
    }
  }

  // ─── Update all plugins handler ────────────────────────────────────────

  async function handleUpdateAllInstalled(): Promise<void> {
    setIsUpdatingAll(true)
    try {
      await apiClient.updateAllPlugins(vaultId)
      setUpdateInfo(new Map())
      setUpdateCount(0)
      // Reload to reflect new versions
      void loadPlugins()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('pluginStore.updateAll') + ' fehlgeschlagen'))
    } finally {
      setIsUpdatingAll(false)
    }
  }

  // ─── Settings modal handlers ───────────────────────────────────────────

  async function openSettings(pluginId: string, pluginName: string): Promise<void> {
    const openId = ++settingsOpenRef.current
    const isCurrent = (): boolean => settingsOpenRef.current === openId
    setSettingsModal({ pluginId, pluginName })
    setSettingsError(null)
    setSettingsLoading(true)

    // Check if the plugin has a native settings tab registered
    const settingTab = pluginContext?.settingTabRegistry.get(pluginId)
    if (settingTab) {
      // The tab's host element only exists once the loading state is over. Mount the container into it *before* the
      // tab draws itself: Obsidian attaches containerEl first and plugins (Style Settings) render only when attached.
      setSettingsLoading(false)
      const host = await waitForElement(() => settingsContainerRef.current)
      if (!isCurrent()) return // another plugin's settings were opened (or the dialog closed) meanwhile
      if (!host) {
        setSettingsError(translateNow('commonUi.c_pm_settingsNotShown2'))
        return
      }
      try {
        mountSettingTab(host, settingTab, () => {
          // Check for declarative settings (Obsidian 1.13+)
          const defs = (settingTab as unknown as { getSettingDefinitions?: () => unknown[] }).getSettingDefinitions?.()
          if (defs && Array.isArray(defs) && defs.length > 0) {
            // Use declarative renderer
            void import('../plugins/compat/declarative-settings-renderer').then(({ renderSettingDefinitions }) => {
              if (!isCurrent()) return // the dialog now belongs to another plugin; its tab was cleared
              renderSettingDefinitions(
                defs as import('../plugins/compat/declarative-settings-renderer').SettingDefinitionItem[],
                settingTab.containerEl,
                settingTab as import('../plugins/compat/declarative-settings-renderer').IDeclarativeSettingTab,
              )
            }).catch((err: unknown) => {
              if (!isCurrent()) return
              console.error(`[PluginSettings] Error rendering declarative settings for "${pluginId}":`, err)
              setSettingsError(translateNow('commonUi.c_pm_settingsRenderFailed', { detail: extractErrorMessage(err, translateNow('commonUi.c_pm_unknownError')) }))
            })
          } else {
            // Classic imperative display()
            settingTab.display()
          }
        })
      } catch (err) {
        console.error(`[PluginSettings] Error rendering settings for "${pluginId}":`, err)
        const detail = extractErrorMessage(err, translateNow('commonUi.c_pm_unknownError'))
        // If the error is about uninitialized state (common during async plugin startup),
        // show a retry-friendly message instead of a permanent error
        if (detail.includes('not ready') || detail.includes('not initialized') || detail.includes('not ready yet')) {
          setSettingsError(translateNow('commonUi.c_pm_pluginInitializing'))
        } else {
          setSettingsError(translateNow('commonUi.c_pm_settingsRenderFailed', { detail: detail }))
        }
      }
      return
    }

    // Fallback: JSON editor
    try {
      const data = await apiClient.loadSettings(vaultId, pluginId)
      setSettingsJson(data !== null && data !== undefined ? JSON.stringify(data, null, 2) : '{}')
    } catch {
      setSettingsJson('{}')
      setSettingsError(translateNow('commonUi.c_pm_settingsLoadFailed'))
    } finally {
      setSettingsLoading(false)
    }
  }

  async function saveSettings(): Promise<void> {
    if (!settingsModal) return
    setSettingsSaving(true)
    setSettingsError(null)
    try {
      const parsed = JSON.parse(settingsJson)
      await apiClient.saveSettings(vaultId, settingsModal.pluginId, parsed)
      setSettingsModal(null)
    } catch (err: unknown) {
      if (err instanceof SyntaxError) {
        setSettingsError(translateNow('commonUi.c_pm_invalidJson'))
      } else {
        setSettingsError(extractErrorMessage(err, translateNow('commonUi.c_pm_saveFailed')))
      }
    } finally {
      setSettingsSaving(false)
    }
  }

  // ─── Toggle activation ────────────────────────────────────────────────

  async function handleToggle(pluginId: string): Promise<void> {
    if (togglingPlugins.has(pluginId)) return

    const plugin = plugins.find((p) => p.pluginId === pluginId)
    if (!plugin) return

    const newStatus: PluginStatus = plugin.status === 'active' ? 'inactive' : 'active'

    // Show eval usage warning before activation (not deactivation)
    if (newStatus === 'active' && plugin.hasEvalUsage) {
      setEvalWarningConfirm({ pluginId, pluginName: plugin.name })
      return
    }

    await performToggle(pluginId, plugin, newStatus)
  }

  /** Performs the actual toggle after any confirmation. */
  async function performToggle(pluginId: string, plugin: PluginDisplayItem, newStatus: PluginStatus): Promise<void> {

    // Optimistic update
    setPlugins((prev) => prev.map((p) =>
      p.pluginId === pluginId ? { ...p, status: newStatus, error: undefined } : p
    ))
    setTogglingPlugins((prev) => new Set([...prev, pluginId]))

    try {
      if (pluginContext) {
        await pluginContext.setPluginEnabled(pluginId, newStatus === 'active')
        // Deactivation reloads the whole page (plugin-context.ts setPluginEnabled) once it
        // resolves, so fetching fresh registry data here would race the navigation: the GET
        // gets aborted mid-flight and surfaces as a spurious "NetworkError when attempting to
        // fetch resource" that this function's catch block then reports as a failed toggle.
        if (newStatus === 'active') {
          setRegistryData(await apiClient.loadRegistry(vaultId))
        }
      } else {
        // Fallback for isolated rendering without PluginProvider.
        const currentRegistry = registryData ?? { version: 1 as const, plugins: {} }
        const updatedRegistry: PluginRegistryData = {
          ...currentRegistry,
          plugins: {
            ...currentRegistry.plugins,
            [pluginId]: {
              ...currentRegistry.plugins[pluginId],
              status: newStatus,
              permissions: currentRegistry.plugins[pluginId]?.permissions ?? {
                network: false,
                networkAllowlist: [],
                filesystemWrite: false,
                domManipulation: false,
              },
              compatibilityLevel: currentRegistry.plugins[pluginId]?.compatibilityLevel ?? 'unknown',
              installedAt: currentRegistry.plugins[pluginId]?.installedAt ?? new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
        }
        if (newStatus === 'active' && updatedRegistry.plugins[pluginId]) {
          delete updatedRegistry.plugins[pluginId]!.error
        }
        await apiClient.saveRegistry(vaultId, updatedRegistry)
        setRegistryData(updatedRegistry)
      }
    } catch (err: unknown) {
      console.error(`[PluginManagementPage] Failed to ${newStatus === 'active' ? 'activate' : 'deactivate'} plugin "${pluginId}":`, err)
      const detail = extractErrorMessage(err, translateNow('commonUi.c_pm_activationFailed'))
      // Rollback on failure, but surface what actually went wrong instead of
      // silently reverting to the previous (usually empty) error state.
      setPlugins((prev) => prev.map((p) =>
        p.pluginId === pluginId ? { ...p, status: newStatus === 'active' ? 'error' : plugin.status, error: detail } : p
      ))
    } finally {
      setTogglingPlugins((prev) => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
    }
  }

  /** Confirms activation of a plugin with eval usage after user acknowledged the warning. */
  function handleEvalWarningConfirm(): void {
    if (!evalWarningConfirm) return
    const plugin = plugins.find((p) => p.pluginId === evalWarningConfirm.pluginId)
    if (!plugin) {
      setEvalWarningConfirm(null)
      return
    }
    setEvalWarningConfirm(null)
    void performToggle(evalWarningConfirm.pluginId, plugin, 'active')
  }

  // ─── Reload plugin ─────────────────────────────────────────────────────

  async function handleReload(pluginId: string): Promise<void> {
    if (reloadingPlugins.has(pluginId)) return

    setReloadingPlugins((prev) => new Set([...prev, pluginId]))
    setPlugins((prev) => prev.map((p) =>
      p.pluginId === pluginId ? { ...p, status: 'loading' as PluginStatus, error: undefined } : p
    ))

    try {
      if (pluginContext) {
        // reloadPlugin() reloads the whole page once the unload completes (see
        // plugin-context.ts), so there's no point fetching fresh registry data
        // here — it would just race the navigation like the toggle path did.
        await pluginContext.reloadPlugin(pluginId)
      } else {
        const currentRegistry = registryData ?? { version: 1 as const, plugins: {} }
        const updatedRegistry: PluginRegistryData = {
          ...currentRegistry,
          plugins: {
            ...currentRegistry.plugins,
            [pluginId]: {
              ...currentRegistry.plugins[pluginId],
              status: 'active',
              permissions: currentRegistry.plugins[pluginId]?.permissions ?? {
                network: false,
                networkAllowlist: [],
                filesystemWrite: false,
                domManipulation: false,
              },
              compatibilityLevel: currentRegistry.plugins[pluginId]?.compatibilityLevel ?? 'unknown',
              installedAt: currentRegistry.plugins[pluginId]?.installedAt ?? new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            },
          },
        }
        delete updatedRegistry.plugins[pluginId]!.error
        await apiClient.saveRegistry(vaultId, updatedRegistry)
        setRegistryData(updatedRegistry)
      }
      setPlugins((prev) => prev.map((p) =>
        p.pluginId === pluginId ? { ...p, status: 'active', error: undefined } : p
      ))
    } catch (err: unknown) {
      const detail = extractErrorMessage(err, translateNow('commonUi.c_pm_reloadFailed'))
      setPlugins((prev) => prev.map((p) =>
        p.pluginId === pluginId ? { ...p, status: 'error', error: translateNow('commonUi.c_pm_reloadFailedDetail', { detail: detail }) } : p
      ))
    } finally {
      setReloadingPlugins((prev) => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
    }
  }

  // ─── Delete plugin ──────────────────────────────────────────────────────

  async function handleDelete(pluginId: string): Promise<void> {
    if (deletingPlugins.has(pluginId)) return

    setDeletingPlugins((prev) => new Set([...prev, pluginId]))

    try {
      // Deactivate first to clean up runtime registrations (icons, commands, views)
      if (pluginContext) {
        await pluginContext.setPluginEnabled(pluginId, false)
      }

      await apiClient.deletePlugin(vaultId, pluginId)

      // Remove from registry
      if (registryData) {
        const updatedRegistry: PluginRegistryData = {
          ...registryData,
          plugins: { ...registryData.plugins },
        }
        delete updatedRegistry.plugins[pluginId]
        await apiClient.saveRegistry(vaultId, updatedRegistry).catch((err: unknown) => warnFailure('plugins', err, 'the registry still lists the removed plugin'))
        setRegistryData(updatedRegistry)
      }

      // Remove from display list
      setPlugins((prev) => prev.filter((p) => p.pluginId !== pluginId))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('commonUi.c_pm_uninstallFailed')))
    } finally {
      setDeletingPlugins((prev) => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
      setDeleteConfirm(null)
    }
  }

  // ─── Compatibility level helpers ───────────────────────────────────────

  function getCompatibilityIcon(level: CompatibilityLevel) {
    switch (level) {
      case 'full': return <CheckCircle2 size={14} className="plugin-compat-icon plugin-compat-icon--full" />
      case 'partial': return <AlertCircle size={14} className="plugin-compat-icon plugin-compat-icon--partial" />
      case 'unsupported': return <XCircle size={14} className="plugin-compat-icon plugin-compat-icon--unsupported" />
      case 'unknown': return <HelpCircle size={14} className="plugin-compat-icon plugin-compat-icon--unknown" />
    }
  }

  function getCompatibilityLabel(level: CompatibilityLevel): string {
    switch (level) {
      case 'full': return 'Voll kompatibel'
      case 'partial': return 'Teilweise kompatibel'
      case 'unsupported': return 'Nicht unterstützt'
      case 'unknown': return translateNow('commonUi.c_pm_unknown')
    }
  }

  function getStatusLabel(status: PluginStatus): string {
    switch (status) {
      case 'active': return 'Aktiv'
      case 'inactive': return 'Inaktiv'
      case 'error': return 'Fehler'
      case 'loading': return 'Laden…'
    }
  }

  // ─── Render ────────────────────────────────────────────────────────────

  /**
   * Activates a plugin that was just installed. Bundles that use eval are refused here: they need the
   * confirmation dialog on the installed list, so they stay inactive and the caller shows why.
   */
  async function activateInstalled(result: PluginInstallResult): Promise<void> {
    if (result.warnings?.some((w) => w.includes('eval(') || w.includes('new Function('))) {
      throw new Error(translateNow('commonUi.c_pm_evalNotActivated'))
    }
    if (!pluginContext) throw new Error('Plugin system is not ready')
    await pluginContext.setPluginEnabled(result.pluginId, true)
  }

  const activationProps = {
    activateAfterInstall,
    onActivateAfterInstallChange: setActivateAfterInstall,
    onActivate: activateInstalled,
  }

  // Store cards offer "Aktivieren" for installed plugins that are switched off; it is the installed list's own toggle.
  const inactivePluginIds = new Set(plugins.filter((p) => p.status === 'inactive').map((p) => p.pluginId))
  const storeProps = {
    inactivePluginIds,
    onEnablePlugin: handleToggle,
  }

  const importTab = activeTab === 'import'
    ? <PluginUploadSection apiClient={apiClient} vaultId={vaultId} onPluginInstalled={() => void loadPlugins()} {...activationProps} />
    : null

  const tabDefs: Array<{ id: PluginTab; label: string; badge: number }> = [
    { id: 'installed', label: t('pluginStore.tabInstalled'), badge: 0 },
    { id: 'available', label: t('pluginStore.tabAvailable'), badge: updateCount },
    { id: 'import', label: t('pluginStore.tabImport'), badge: 0 },
  ]

  // WAI-ARIA tabs: arrow keys / Home / End move between the tabs (the active tab lives in this component's state).
  function handleTabKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    const index = tabDefs.findIndex((tab) => tab.id === activeTab)
    let next = -1
    if (e.key === 'ArrowRight') next = (index + 1) % tabDefs.length
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabDefs.length) % tabDefs.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabDefs.length - 1
    const target = tabDefs[next]
    if (!target) return
    e.preventDefault()
    setActiveTab(target.id)
    e.currentTarget.querySelector<HTMLElement>(`[data-tab-id="${target.id}"]`)?.focus()
  }

  // Styled like SettingTabs (same classes), but the active tab stays in this component: the loading, error and empty
  // states below branch on it.
  const tabBar = (
    <div className="setting-tabs__list" role="tablist" aria-label={t('commonUi.c_pm_plugins')} onKeyDown={handleTabKeyDown}>
      {tabDefs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`plugin-management-tab-${tab.id}`}
          data-tab-id={tab.id}
          aria-selected={activeTab === tab.id}
          aria-controls="plugin-management-panel"
          tabIndex={activeTab === tab.id ? 0 : -1}
          className="setting-tabs__tab"
          onClick={() => setActiveTab(tab.id)}
        >
          {tab.label}
          {tab.badge > 0 && <span className="plugin-management-tab__badge">{tab.badge}</span>}
        </button>
      ))}
    </div>
  )

  // A plugin's settings replace the list inside the settings window instead of opening a second window.
  if (settingsModal) {
    const hasNativeTab = pluginContext?.settingTabRegistry.has(settingsModal.pluginId) === true
    const closeSettings = (): void => {
      const tab = pluginContext?.settingTabRegistry.get(settingsModal.pluginId)
      if (tab) { try { tab.hide() } catch (err) { warnFailure('plugins', err, 'the settings tab did not close cleanly') } }
      setSettingsModal(null)
    }
    return (
      <div className="appearance-section plugin-management-page plugin-settings-inline">
        <div className="plugin-settings-inline-header">
          <Button variant="secondary" size="sm" onClick={closeSettings}>
            <ChevronLeft size={14} aria-hidden="true" />
            {t('commonUi.c_pm_plugins')}
          </Button>
          <h2 className="plugin-settings-modal-title">
            <Settings size={16} aria-hidden="true" />
            {t('commonUi.c_pm_settingsTitle', { name: settingsModal.pluginName })}
          </h2>
        </div>
        <div className="plugin-settings-inline-body">
          {settingsLoading ? (
            <div className="plugin-settings-loading" role="status" aria-live="polite">
              <span className="plugin-management-spinner" aria-hidden="true" />
              <span>{t('commonUi.c_pm_settingsLoading')}</span>
            </div>
          ) : hasNativeTab ? (
            /* Native plugin settings tab UI: drawn by the plugin itself */
            <div ref={settingsContainerRef} className="plugin-settings-native" data-plugin-id={settingsModal.pluginId} />
          ) : (
            /* Fallback: JSON editor */
            <SettingSection>
              <div className="st-field">
                <label className="st-field__label" htmlFor="plugin-settings-editor">
                  {t('commonUi.c_pm_jsonLabel')}
                </label>
                <textarea
                  id="plugin-settings-editor"
                  className="st-textarea st-textarea--mono"
                  value={settingsJson}
                  onChange={(e) => setSettingsJson(e.target.value)}
                  spellCheck={false}
                  rows={16}
                />
              </div>
            </SettingSection>
          )}
          {settingsError && (
            <div className="st-message st-message--error plugin-settings-error" role="alert">
              <AlertTriangle size={13} aria-hidden="true" />
              <span>{settingsError}</span>
            </div>
          )}
        </div>
        {!hasNativeTab && (
          <div className="st-actions plugin-settings-inline-footer">
            <Button variant="secondary" onClick={closeSettings}>
              {t('commonUi.c_pm_cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => void saveSettings()}
              disabled={settingsSaving || settingsLoading}
            >
              <Save size={13} aria-hidden="true" />
              {settingsSaving ? t('commonUi.c_pm_saving') : t('commonUi.c_pm_save')}
            </Button>
          </div>
        )}
      </div>
    )
  }

  const storeBrowser = (
    <PluginStoreBrowser vaultId={vaultId} apiClient={apiClient} onPluginInstalled={() => void loadPlugins()} {...activationProps} {...storeProps} />
  )

  let panel: ReactNode
  if (activeTab !== 'installed') {
    panel = importTab ?? storeBrowser
  } else if (loading) {
    panel = (
      <SettingSection>
        <div className="plugin-management-loading" role="status" aria-live="polite">
          <span className="plugin-management-spinner" aria-hidden="true" />
          <span>{t('commonUi.c_pm_pluginsLoading')}</span>
        </div>
      </SettingSection>
    )
  } else if (error) {
    panel = (
      <div className="st-message st-message--error plugin-management-error" role="alert">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>{error}</span>
        <Button size="sm" onClick={() => void loadPlugins()}>
          <RefreshCw size={12} aria-hidden="true" />
          {t('commonUi.c_pm_retry')}
        </Button>
      </div>
    )
  } else if (plugins.length === 0) {
    panel = (
      <SettingSection>
        <div className="plugin-management-empty">
          <Plug size={32} className="plugin-management-empty-icon" aria-hidden="true" />
          <p className="plugin-management-empty-title">{t('commonUi.c_pm_noPlugins')}</p>
          <p className="plugin-management-empty-text">
            {t('commonUi.c_pm_noPluginsHint')}
          </p>
        </div>
      </SettingSection>
    )
  } else {
    panel = (
      <SettingSection>
        <p className="setting-row__hint">{t('commonUi.c_pm_installedCount', { count: String(plugins.length) })}</p>
        <p className="setting-row__hint">
          {t('commonUi.c_pm_keychainHint')}
        </p>
        <div className="st-actions">
          <Button size="sm" onClick={() => void handleCheckUpdates()} disabled={checkingUpdates}>
            {checkingUpdates && <Loader2 size={14} className="plugin-spinning" aria-hidden="true" />}
            {t('pluginStore.checkUpdates')}
          </Button>
          {updateInfo.size > 0 && !checkingUpdates && (
            <>
              <span className="plugin-management-update-summary">
                {updateCount} {t('pluginStore.updatesAvailable').replace('{count}', '')}
              </span>
              <Button variant="primary" size="sm" onClick={() => void handleUpdateAllInstalled()} disabled={isUpdatingAll}>
                {isUpdatingAll && <Loader2 size={14} className="plugin-spinning" aria-hidden="true" />}
                {t('pluginStore.updateAll')}
              </Button>
            </>
          )}
          {updateInfo.size === 0 && !checkingUpdates && hasCheckedUpdates && updateCount === 0 && plugins.length > 0 && (
            <span className="plugin-management-all-up-to-date">
              <CheckCircle2 size={13} aria-hidden="true" />
              {t('pluginStore.allUpToDate')}
            </span>
          )}
        </div>

        <ul className="plugin-management-list">
          {plugins.map((plugin) => (
            <li key={plugin.pluginId} className={`plugin-card plugin-card--${plugin.status}`}>
              <div className="plugin-card-header">
                <div
                  className="plugin-card-info plugin-card-info--clickable"
                  role="button"
                  tabIndex={0}
                  title={t('pluginStore.detailOpen')}
                  onClick={() => void openDetail(plugin)}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openDetail(plugin) } }}
                >
                  <div className="plugin-card-name-row">
                    <span className="plugin-card-name">{plugin.name}</span>
                    <span className="plugin-card-version">v{plugin.version}</span>
                    {updateInfo.has(plugin.pluginId) && (
                      <span className="plugin-management-update-hint">
                        {plugin.version} → {updateInfo.get(plugin.pluginId)!.latestVersion}
                      </span>
                    )}
                    <span className={`plugin-card-status plugin-card-status--${plugin.status}`}>
                      {getStatusLabel(plugin.status)}
                    </span>
                  </div>
                  {plugin.description && (
                    <p className="plugin-card-description">
                      {plugin.description.length > 200
                        ? `${plugin.description.slice(0, 200)}…`
                        : plugin.description
                      }
                    </p>
                  )}
                </div>

                <div className="plugin-card-actions">
                  {updateInfo.has(plugin.pluginId) && (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void handleUpdatePlugin(plugin.pluginId)}
                      disabled={updatingPlugins.has(plugin.pluginId)}
                      title={t('pluginStore.update')}
                      aria-label={t('commonUi.c_pm_updateAria', { name: plugin.name })}
                    >
                      {updatingPlugins.has(plugin.pluginId) ? <Loader2 size={14} className="plugin-spinning" aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
                      {t('pluginStore.update')}
                    </Button>
                  )}
                  {/* The registry is read at render as well: a tab registered after the analysis (activation, reload)
                      shows its button on the next render without re-running the load. */}
                  {(plugin.hasSettings || pluginContext?.settingTabRegistry.has(plugin.pluginId) === true) && plugin.status === 'active' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="plugin-card-btn--settings"
                      title={t('commonUi.c_pm_settings')}
                      aria-label={t('commonUi.c_pm_settingsFor', { name: plugin.name })}
                      onClick={() => void openSettings(plugin.pluginId, plugin.name)}
                    >
                      <Settings size={14} aria-hidden="true" />
                    </Button>
                  )}
                  {plugin.status !== 'inactive' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      title={t('commonUi.c_pm_reload')}
                      aria-label={`${plugin.name}: ${t('commonUi.c_pm_reload')}`}
                      onClick={() => void handleReload(plugin.pluginId)}
                      disabled={reloadingPlugins.has(plugin.pluginId)}
                    >
                      <RefreshCw size={14} className={reloadingPlugins.has(plugin.pluginId) ? 'plugin-spinning' : ''} aria-hidden="true" />
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="plugin-card-btn--delete"
                    title={t('commonUi.c_pm_uninstall')}
                    aria-label={t('commonUi.c_pm_uninstallAria', { name: plugin.name })}
                    onClick={() => setDeleteConfirm({ pluginId: plugin.pluginId, pluginName: plugin.name })}
                    disabled={deletingPlugins.has(plugin.pluginId)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                  <label className="plugin-card-toggle" aria-label={t(plugin.status === 'active' ? 'commonUi.c_pm_deactivateAria' : 'commonUi.c_pm_activateAria', { name: plugin.name })}>
                    <input
                      type="checkbox"
                      checked={plugin.status === 'active'}
                      disabled={togglingPlugins.has(plugin.pluginId)}
                      onChange={() => void handleToggle(plugin.pluginId)}
                    />
                    <span className="plugin-card-toggle-slider" />
                  </label>
                </div>
              </div>

              {plugin.status === 'error' && plugin.error && (
                <div className="st-message st-message--error plugin-card-error" role="alert">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span className="plugin-card-error-message">{plugin.error}</span>
                </div>
              )}

              {/* Eval usage warning indicator */}
              {plugin.hasEvalUsage && plugin.status !== 'error' && (
                <div className="st-message plugin-card-eval-warning">
                  <AlertTriangle size={13} aria-hidden="true" />
                  <span>{t('pluginStore.evalWarningTitle')}: {t('pluginStore.evalWarningMessage')}</span>
                </div>
              )}

              {/* Details stay folded: compatibility, detected API calls, ids */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setExpandedPlugin(expandedPlugin === plugin.pluginId ? null : plugin.pluginId)}
                aria-expanded={expandedPlugin === plugin.pluginId}
              >
                {expandedPlugin === plugin.pluginId
                  ? <ChevronDown size={12} aria-hidden="true" />
                  : <ChevronRight size={12} aria-hidden="true" />
                }
                {t('commonUi.c_pm_compatDetails')}
              </Button>

              {expandedPlugin === plugin.pluginId && (
                <div className="plugin-card-details">
                  <div className="plugin-card-detail-row">
                    <span className="plugin-card-detail-label">{t('commonUi.c_pm_compat')}</span>
                    <span className="plugin-card-detail-value">
                      {getCompatibilityIcon(plugin.compatibilityLevel)}
                      {getCompatibilityLabel(plugin.compatibilityLevel)}
                    </span>
                  </div>

                  {plugin.compatibilityReasons.length > 0 && (
                    <div className="plugin-card-detail-reasons">
                      <span className="plugin-card-detail-label">{t('commonUi.c_pm_reason')}</span>
                      <ul className="plugin-card-reasons-list">
                        {plugin.compatibilityReasons.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {plugin.compatibilityApiCalls.length > 0 && (
                    <div className="plugin-card-detail-apicalls">
                      <span className="plugin-card-detail-label">{t('commonUi.c_pm_apiCalls')}</span>
                      <div className="plugin-card-apicalls-grid">
                        {plugin.compatibilityApiCalls.map((call) => (
                          <div key={call.method} className={`plugin-card-apicall plugin-card-apicall--${call.classification}`}>
                            <code className="plugin-card-apicall-method">{call.method}</code>
                            <span className={`plugin-card-apicall-badge plugin-card-apicall-badge--${call.classification}`}>
                              {call.classification === 'supported' && 'unterstützt'}
                              {call.classification === 'partial' && 'teilweise'}
                              {call.classification === 'unsupported' && 'nicht unterstützt'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="plugin-card-detail-row">
                    <span className="plugin-card-detail-label">{t('commonUi.c_pm_pluginId')}</span>
                    <span className="plugin-card-detail-value plugin-card-detail-value--mono">{plugin.pluginId}</span>
                  </div>
                  <div className="plugin-card-detail-row">
                    <span className="plugin-card-detail-label">{t('commonUi.c_pm_version')}</span>
                    <span className="plugin-card-detail-value">{plugin.version}</span>
                  </div>
                  {plugin.author && (
                    <div className="plugin-card-detail-row">
                      <span className="plugin-card-detail-label">{t('commonUi.c_pm_author')}</span>
                      <span className="plugin-card-detail-value">{plugin.author}</span>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </SettingSection>
    )
  }

  return (
    <div className="appearance-section plugin-management-page">
      <SettingsPageHeading>{t('commonUi.c_pm_plugins')}</SettingsPageHeading>
      {tabBar}
      <div
        id="plugin-management-panel"
        role="tabpanel"
        aria-labelledby={`plugin-management-tab-${activeTab}`}
        className="plugin-management-panel"
      >
        {panel}
      </div>

      {detailPluginId !== null && (() => {
        const plugin = plugins.find((p) => p.pluginId === detailPluginId)
        const repo = detailRepos.get(detailPluginId)
        if (!plugin || !repo) return null
        return (
          <PluginDetailPanel
            plugin={buildDetailEntry(plugin, repo)}
            apiClient={apiClient}
            onInstall={() => undefined}
            onUpdate={(id) => { void handleUpdatePlugin(id) }}
            onEnable={(id) => { void handleToggle(id) }}
            onClose={() => setDetailPluginId(null)}
          />
        )
      })()}

      {/* Both dialogs live outside the tab panel: the eval warning can also come from the store's "Aktivieren" button. */}
      <ConfirmModal
        open={deleteConfirm !== null}
        title={t('commonUi.c_pm_uninstallTitle')}
        message={t('commonUi.c_pm_uninstallMessage', { name: deleteConfirm?.pluginName ?? '' })}
        confirmLabel={t('commonUi.c_pm_uninstall')}
        variant="danger"
        onConfirm={() => { if (deleteConfirm) void handleDelete(deleteConfirm.pluginId) }}
        onCancel={() => setDeleteConfirm(null)}
      />
      <ConfirmModal
        open={evalWarningConfirm !== null}
        title={t('pluginStore.evalWarningTitle')}
        message={`${evalWarningConfirm?.pluginName ?? ''}: ${t('pluginStore.evalWarningMessage')}`}
        confirmLabel={t('pluginStore.evalWarningConfirm')}
        cancelLabel={t('pluginStore.evalWarningCancel')}
        variant="danger"
        onConfirm={handleEvalWarningConfirm}
        onCancel={() => setEvalWarningConfirm(null)}
      />
    </div>
  )
}

// ─── Helper: Upload section with directory tree from context ─────────────────

/** Props for the upload section wrapper. */
interface PluginUploadSectionProps {
  apiClient: IApiClient
  vaultId: string
  onPluginInstalled: () => void
  activateAfterInstall: boolean
  onActivateAfterInstallChange: (value: boolean) => void
  onActivate: (result: PluginInstallResult) => Promise<void>
}

/**
 * Wraps PluginUpload with access to the API client.
 */
function PluginUploadSection({ apiClient, vaultId, onPluginInstalled, ...activation }: PluginUploadSectionProps) {
  return (
    <PluginUpload
      apiClient={apiClient}
      vaultId={vaultId}
      onPluginInstalled={onPluginInstalled}
      {...activation}
    />
  )
}
