/**
 * PluginStoreBrowser — Main Plugin Store Browser component.
 *
 * Loads the community plugin list, manages search/filter state,
 * coordinates install/update actions, and integrates PluginStoreSearch,
 * PluginStoreCard, and UpdateBanner sub-components.
 */
import { useState, useEffect, useCallback, useMemo, useId, useRef } from 'react'
import { Loader2 } from 'lucide-react'
import { Button, SettingSection } from '../settings/ui'
import type { IApiClient, CommunityPluginEntry, UpdateCheckResult, BulkUpdateResult, PluginManifest, PluginReleaseStats, PluginInstallResult } from '../../api'
import { useTranslation } from '../../i18n'
import { extractErrorMessage } from '../../utils/error'
import type { PluginStoreDisplayEntry, PluginStoreStatus, PluginStoreSortField, PluginStoreSortDirection } from './types'
import { PluginStoreSearch } from './PluginStoreSearch'
import { PluginStoreCard } from './PluginStoreCard'
import { UpdateBanner } from './UpdateBanner'
import { POPULAR_PLUGIN_IDS } from './popularPlugins'
import { PluginDetailPanel } from './PluginDetailPanel'
import './PluginStoreBrowser.css'
import { warnFailure } from '../../utils/reportFailure'

/**
 * Cards rendered at once. The registry lists thousands of plugins; rendering all of them on every keystroke blocks the
 * main thread long enough that the search field drops keys. The list grows as the user scrolls.
 */
export const PLUGIN_PAGE_SIZE = 50

/** Whether the list should grow by itself while scrolling (not for reduced motion, not without the API). */
function canAutoLoad(): boolean {
  if (typeof IntersectionObserver === 'undefined') return false
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
}

/** Props for the PluginStoreBrowser component. */
export interface PluginStoreBrowserProps {
  /** Current vault ID to manage plugins for. */
  vaultId: string
  /** API client instance for making authenticated requests. */
  apiClient: IApiClient
  /** Called after a plugin is successfully installed, updated, or bulk-updated, so the parent can refresh its own "installed" list. */
  onPluginInstalled?: () => void
  /** Whether a freshly installed plugin is activated right away. Shows the checkbox when `onActivateAfterInstallChange` is given. */
  activateAfterInstall?: boolean
  /** Called when the "activate after installation" checkbox changes. */
  onActivateAfterInstallChange?: (value: boolean) => void
  /** Activates a freshly installed plugin; awaited before `onPluginInstalled`. Only called when `activateAfterInstall` is on. */
  onActivate?: (result: PluginInstallResult) => Promise<void>
  /** Ids of installed plugins that are currently switched off. Together with `onEnablePlugin` this shows an "Aktivieren" button. */
  inactivePluginIds?: ReadonlySet<string>
  /** Activates an installed plugin (the installed list's own toggle, incl. its eval warning). */
  onEnablePlugin?: (pluginId: string) => Promise<void>
}

/**
 * Main Plugin Store Browser component.
 *
 * Responsibilities:
 * 1. Load plugin list on mount via apiClient.getStorePlugins()
 * 2. Manage local state for search, filters, installing/updating sets, errors
 * 3. Client-side filtering of the plugin list
 * 4. Coordinate install/update actions
 * 5. Check for updates via apiClient.checkPluginUpdates(vaultId)
 * 6. Integrate PluginStoreSearch, PluginStoreCard, and UpdateBanner
 */
export function PluginStoreBrowser({ vaultId, apiClient, onPluginInstalled, activateAfterInstall = false, onActivateAfterInstallChange, onActivate, inactivePluginIds, onEnablePlugin }: PluginStoreBrowserProps) {
  const { t } = useTranslation()
  const activateId = useId()
  const [enablingPlugins, setEnablingPlugins] = useState<ReadonlySet<string>>(new Set())

  const handleEnable = useCallback(async (pluginId: string) => {
    if (!onEnablePlugin) return
    setEnablingPlugins((prev) => new Set(prev).add(pluginId))
    try {
      await onEnablePlugin(pluginId)
    } finally {
      setEnablingPlugins((prev) => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
    }
  }, [onEnablePlugin])

  // ─── State ──────────────────────────────────────────────────────────────────

  const [plugins, setPlugins] = useState<CommunityPluginEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [showCompatibleOnly, setShowCompatibleOnly] = useState(false)
  const [showNotInstalled, setShowNotInstalled] = useState(false)
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null)
  const [installingPlugins, setInstallingPlugins] = useState<Set<string>>(new Set())
  const [updatingPlugins, setUpdatingPlugins] = useState<Set<string>>(new Set())
  const [pluginErrors, setPluginErrors] = useState<Map<string, string>>(new Map())
  const [bulkResult, setBulkResult] = useState<BulkUpdateResult | null>(null)
  const [isUpdatingAll, setIsUpdatingAll] = useState(false)
  const [installedPlugins, setInstalledPlugins] = useState<PluginManifest[]>([])
  const [selectedPlugin, setSelectedPlugin] = useState<PluginStoreDisplayEntry | null>(null)
  const [selectedCategory, setSelectedCategory] = useState('')
  const [pluginStats, setPluginStats] = useState<Record<string, PluginReleaseStats>>({})
  const [sortField, setSortField] = useState<PluginStoreSortField>('downloads')
  const [sortDirection, setSortDirection] = useState<PluginStoreSortDirection>('desc')

  // ─── Data Loading ───────────────────────────────────────────────────────────

  const loadPlugins = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [storeResult, installedResult] = await Promise.all([
        apiClient.getStorePlugins(),
        apiClient.listPlugins(vaultId),
      ])
      setPlugins(storeResult.plugins)
      setInstalledPlugins(installedResult.plugins)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('pluginStore.loadError')))
    } finally {
      setLoading(false)
    }
  }, [apiClient, vaultId, t])

  useEffect(() => {
    void loadPlugins()
  }, [loadPlugins])

  // Fetch release stats (non-blocking, best-effort)
  useEffect(() => {
    void (async () => {
      try {
        const result = await apiClient.getPluginStats()
        setPluginStats(result.stats)
      } catch (err) {
        warnFailure('plugin-store', err, 'download counts are not shown')
      }
    })()
  }, [apiClient])

  // ─── Derived Data ───────────────────────────────────────────────────────────

  /** Set of installed plugin IDs for quick lookup. */
  const installedPluginIds = useMemo(() => {
    return new Set(installedPlugins.map(p => p.id))
  }, [installedPlugins])

  /** Map of installed plugin ID → version. */
  const installedVersionMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of installedPlugins) {
      map.set(p.id, p.version)
    }
    return map
  }, [installedPlugins])

  /** Map of plugin ID → update info from last update check. */
  const updateInfoMap = useMemo(() => {
    if (updateCheck === null) return new Map<string, { latestVersion: string; releaseUrl: string }>()
    const map = new Map<string, { latestVersion: string; releaseUrl: string }>()
    for (const info of updateCheck.plugins) {
      if (info.hasUpdate) {
        map.set(info.pluginId, { latestVersion: info.latestVersion, releaseUrl: info.releaseUrl })
      }
    }
    return map
  }, [updateCheck])

  // ─── Filtering ──────────────────────────────────────────────────────────────

  /** Derive categories from plugin descriptions/names for filtering. */
  const categories = useMemo(() => {
    return deriveCategories(plugins)
  }, [plugins])

  /** Get the category for a specific plugin. */
  const pluginCategoryMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of plugins) {
      map.set(p.id, categorizePlugin(p))
    }
    return map
  }, [plugins])

  const filteredPlugins = useMemo(() => {
    return plugins.filter(p => {
      if (searchQuery) {
        const q = searchQuery.toLowerCase()
        if (!p.name.toLowerCase().includes(q) &&
            !p.author.toLowerCase().includes(q) &&
            !p.description.toLowerCase().includes(q)) {
          return false
        }
      }
      if (showNotInstalled && installedPluginIds.has(p.id)) {
        return false
      }
      if (selectedCategory && pluginCategoryMap.get(p.id) !== selectedCategory) {
        return false
      }
      return true
    })
  }, [plugins, searchQuery, showNotInstalled, installedPluginIds, selectedCategory, pluginCategoryMap])

  // ─── Display Entries ────────────────────────────────────────────────────────

  /** Build display entries enriched with local state. */
  const displayEntries: PluginStoreDisplayEntry[] = useMemo(() => {
    const entries = filteredPlugins.map(p => {
      const isInstalled = installedPluginIds.has(p.id)
      const installedVersion = installedVersionMap.get(p.id)
      const updateInfo = updateInfoMap.get(p.id)
      const hasUpdate = updateInfo !== undefined
      const isInstalling = installingPlugins.has(p.id)
      const isUpdating = updatingPlugins.has(p.id)
      const pluginError = pluginErrors.get(p.id)

      let status: PluginStoreStatus = 'available'
      if (isInstalling) status = 'installing'
      else if (isUpdating) status = 'updating'
      else if (hasUpdate) status = 'update-available'
      else if (isInstalled) status = 'installed'

      const stats = pluginStats[p.id]

      return {
        id: p.id,
        name: p.name,
        author: p.author,
        description: p.description,
        repo: p.repo,
        isInstalled,
        isInactive: isInstalled && inactivePluginIds?.has(p.id) === true,
        isEnabling: enablingPlugins.has(p.id),
        installedVersion,
        latestVersion: updateInfo?.latestVersion,
        hasUpdate,
        status,
        error: pluginError,
        releaseUrl: updateInfo?.releaseUrl,
        isPopular: POPULAR_PLUGIN_IDS.has(p.id),
        downloads: stats?.downloads,
        updatedAt: stats?.updatedAt,
      }
    })

    // Sort entries
    const dir = sortDirection === 'asc' ? 1 : -1
    entries.sort((a, b) => {
      switch (sortField) {
        case 'downloads': {
          const da = a.downloads ?? 0
          const db = b.downloads ?? 0
          return (da - db) * dir
        }
        case 'name':
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) * dir
        case 'author':
          return a.author.localeCompare(b.author, undefined, { sensitivity: 'base' }) * dir
        case 'updatedAt': {
          const ta = a.updatedAt ?? ''
          const tb = b.updatedAt ?? ''
          return ta.localeCompare(tb) * dir
        }
        default:
          return 0
      }
    })

    return entries
  }, [filteredPlugins, installedPluginIds, installedVersionMap, updateInfoMap, installingPlugins, updatingPlugins, pluginErrors, pluginStats, sortField, sortDirection, inactivePluginIds, enablingPlugins])

  // ─── Paging ─────────────────────────────────────────────────────────────────

  // A changed search, filter or sort starts again at the first page. The count is stored together with the view it
  // belongs to, so a new view falls back to one page during render instead of rendering everything first.
  const viewKey = JSON.stringify([searchQuery, showNotInstalled, selectedCategory, sortField, sortDirection])
  const [paging, setPaging] = useState({ viewKey, count: PLUGIN_PAGE_SIZE })
  const visibleCount = paging.viewKey === viewKey ? paging.count : PLUGIN_PAGE_SIZE
  const visibleEntries = displayEntries.slice(0, visibleCount)
  const hasMore = visibleEntries.length < displayEntries.length
  const sentinelRef = useRef<HTMLDivElement>(null)

  const loadMore = useCallback(() => {
    setPaging((p) => ({ viewKey, count: (p.viewKey === viewKey ? p.count : PLUGIN_PAGE_SIZE) + PLUGIN_PAGE_SIZE }))
  }, [viewKey])

  useEffect(() => {
    const node = sentinelRef.current
    if (!node || !hasMore || !canAutoLoad()) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) loadMore()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loadMore, visibleCount])

  // ─── Actions ────────────────────────────────────────────────────────────────

  const handleInstall = useCallback(async (pluginId: string, repo: string) => {
    setInstallingPlugins(prev => new Set(prev).add(pluginId))
    setPluginErrors(prev => {
      const next = new Map(prev)
      next.delete(pluginId)
      return next
    })

    try {
      const result = await apiClient.installFromStore(vaultId, pluginId, repo)
      // The card keeps its "installing" state until activation is done, so it never reads "installed" while the plugin loads.
      if (activateAfterInstall && onActivate) {
        try {
          await onActivate(result)
        } catch (err: unknown) {
          setPluginErrors(prev => new Map(prev).set(pluginId, extractErrorMessage(err, 'Aktivierung fehlgeschlagen')))
        }
      }
      // Add to installed plugins list
      setInstalledPlugins(prev => [...prev, result.manifest as PluginManifest])
      setInstallingPlugins(prev => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
      onPluginInstalled?.()
    } catch (err: unknown) {
      setInstallingPlugins(prev => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
      setPluginErrors(prev => {
        const next = new Map(prev)
        next.set(pluginId, extractErrorMessage(err, 'Installation failed'))
        return next
      })
    }
  }, [apiClient, vaultId, onPluginInstalled, activateAfterInstall, onActivate])

  const handleUpdate = useCallback(async (pluginId: string) => {
    setUpdatingPlugins(prev => new Set(prev).add(pluginId))
    setPluginErrors(prev => {
      const next = new Map(prev)
      next.delete(pluginId)
      return next
    })

    try {
      const result = await apiClient.updatePlugin(vaultId, pluginId)
      setUpdatingPlugins(prev => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
      // Update installed plugins list with new version
      setInstalledPlugins(prev =>
        prev.map(p => p.id === pluginId ? result.manifest as PluginManifest : p)
      )
      // Remove from update info
      setUpdateCheck(prev => {
        if (prev === null) return null
        return {
          ...prev,
          plugins: prev.plugins.map(p =>
            p.pluginId === pluginId ? { ...p, hasUpdate: false } : p
          ),
        }
      })
      onPluginInstalled?.()
    } catch (err: unknown) {
      setUpdatingPlugins(prev => {
        const next = new Set(prev)
        next.delete(pluginId)
        return next
      })
      setPluginErrors(prev => {
        const next = new Map(prev)
        next.set(pluginId, extractErrorMessage(err, 'Update failed'))
        return next
      })
    }
  }, [apiClient, vaultId, onPluginInstalled])

  const handleUpdateAll = useCallback(async () => {
    setIsUpdatingAll(true)
    setBulkResult(null)

    try {
      const result = await apiClient.updateAllPlugins(vaultId)
      setBulkResult(result)
      // Refresh installed plugins after bulk update
      try {
        const installedResult = await apiClient.listPlugins(vaultId)
        setInstalledPlugins(installedResult.plugins)
      } catch (err) {
        warnFailure('plugin-store', err, 'the installed list may be out of date')
      }
      // Clear update check to reflect new state
      setUpdateCheck(null)
      onPluginInstalled?.()
    } catch (err: unknown) {
      setBulkResult({
        updated: [],
        failed: [{ pluginId: '*', reason: extractErrorMessage(err, 'Bulk update failed') }],
      })
    } finally {
      setIsUpdatingAll(false)
    }
  }, [apiClient, vaultId, onPluginInstalled])

  const handleCheckUpdates = useCallback(async () => {
    try {
      const result = await apiClient.checkPluginUpdates(vaultId)
      setUpdateCheck(result)
    } catch (err) {
      warnFailure('plugin-store', err, 'the update check is skipped')
    }
  }, [apiClient, vaultId])

  // Check for updates on mount if there are installed plugins
  useEffect(() => {
    if (installedPlugins.length > 0) {
      void handleCheckUpdates()
    }
  }, [installedPlugins.length, handleCheckUpdates])

  const handleResetFilters = useCallback(() => {
    setSearchQuery('')
    setShowCompatibleOnly(false)
    setShowNotInstalled(false)
    setSelectedCategory('')
  }, [])

  // ─── Update count ───────────────────────────────────────────────────────────

  const updateCount = useMemo(() => {
    if (updateCheck === null) return 0
    return updateCheck.plugins.filter(p => p.hasUpdate).length
  }, [updateCheck])

  // ─── Render ─────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="plugin-store-browser">
        <div className="plugin-store-browser__loading">
          <Loader2 size={20} className="spin" aria-hidden="true" />
          <span>{t('pluginStore.loading')}</span>
        </div>
      </div>
    )
  }

  if (error !== null) {
    return (
      <div className="plugin-store-browser">
        <div className="st-message st-message--error plugin-store-browser__error" role="alert">
          <span className="plugin-store-browser__error-message">{error}</span>
          <Button size="sm" onClick={() => void loadPlugins()}>
            {t('pluginStore.retry')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="plugin-store-browser">
      <SettingSection>
      <PluginStoreSearch
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        showCompatibleOnly={showCompatibleOnly}
        onCompatibleChange={setShowCompatibleOnly}
        showNotInstalled={showNotInstalled}
        onNotInstalledChange={setShowNotInstalled}
        selectedCategory={selectedCategory}
        onCategoryChange={setSelectedCategory}
        categories={categories}
        totalCount={plugins.length}
        filteredCount={displayEntries.length}
        sortField={sortField}
        onSortFieldChange={setSortField}
        sortDirection={sortDirection}
        onSortDirectionChange={setSortDirection}
      />

      {onActivateAfterInstallChange && (
        <label className="st-check" htmlFor={activateId}>
          <input
            id={activateId}
            type="checkbox"
            checked={activateAfterInstall}
            onChange={(e) => onActivateAfterInstallChange(e.target.checked)}
          />
          {t('pluginStore.activateAfterInstall')}
        </label>
      )}
      </SettingSection>

      <UpdateBanner
        updateCount={updateCount}
        isUpdating={isUpdatingAll}
        onUpdateAll={handleUpdateAll}
        bulkResult={bulkResult}
      />

      {displayEntries.length === 0 ? (
        <SettingSection>
          <div className="plugin-store-browser__empty">
            <span>{t('pluginStore.noResults')}</span>
            <Button size="sm" onClick={handleResetFilters}>
              {t('pluginStore.resetFilters')}
            </Button>
          </div>
        </SettingSection>
      ) : (
        <div className="plugin-store-browser__list">
          {visibleEntries.map(plugin => (
            <PluginStoreCard
              key={plugin.id}
              plugin={plugin}
              onInstall={handleInstall}
              onUpdate={handleUpdate}
              onClick={setSelectedPlugin}
              onEnable={onEnablePlugin ? (id) => { void handleEnable(id) } : undefined}
            />
          ))}
          {hasMore && (
            <div className="plugin-store-browser__more" ref={sentinelRef}>
              <Button onClick={loadMore}>{t('settingsUi.loadMore')}</Button>
            </div>
          )}
        </div>
      )}

      {selectedPlugin !== null && (
        <PluginDetailPanel
          plugin={displayEntries.find((e) => e.id === selectedPlugin.id) ?? selectedPlugin}
          apiClient={apiClient}
          onInstall={handleInstall}
          onUpdate={handleUpdate}
          onEnable={onEnablePlugin ? (id) => { void handleEnable(id) } : undefined}
          onClose={() => setSelectedPlugin(null)}
        />
      )}
    </div>
  )
}

// ─── Category Utilities ───────────────────────────────────────────────────────

/** Category keywords mapped to category labels. */
const CATEGORY_RULES: Array<{ label: string; keywords: string[] }> = [
  { label: 'Editor', keywords: ['editor', 'editing', 'markdown', 'writing', 'text', 'format', 'toolbar', 'vim', 'cursor'] },
  { label: 'Navigation', keywords: ['navigation', 'search', 'file', 'folder', 'explorer', 'sidebar', 'tabs', 'workspace'] },
  { label: 'Data & Queries', keywords: ['data', 'database', 'query', 'table', 'csv', 'dataview', 'chart', 'graph'] },
  { label: 'Tasks & Planning', keywords: ['task', 'todo', 'kanban', 'calendar', 'daily', 'agenda', 'planner', 'journal'] },
  { label: 'Appearance', keywords: ['theme', 'css', 'style', 'icon', 'font', 'color', 'banner', 'header'] },
  { label: 'Integration', keywords: ['sync', 'git', 'api', 'import', 'export', 'publish', 'share', 'cloud'] },
  { label: 'Media', keywords: ['image', 'video', 'audio', 'embed', 'pdf', 'draw', 'diagram', 'excalidraw', 'canvas'] },
  { label: 'Templates', keywords: ['template', 'templater', 'snippet', 'macro', 'quickadd'] },
  { label: 'Links & References', keywords: ['link', 'backlink', 'reference', 'citation', 'footnote', 'wikilink', 'url'] },
]

/**
 * Categorize a single plugin based on its name and description.
 * Returns the first matching category or 'Sonstiges' (Other).
 */
function categorizePlugin(plugin: { name: string; description: string }): string {
  const text = `${plugin.name} ${plugin.description}`.toLowerCase()
  for (const rule of CATEGORY_RULES) {
    for (const keyword of rule.keywords) {
      if (text.includes(keyword)) {
        return rule.label
      }
    }
  }
  return 'Sonstiges'
}

/**
 * Derive the sorted list of categories present in the plugin list.
 * Only includes categories that have at least one plugin.
 */
function deriveCategories(plugins: Array<{ name: string; description: string }>): string[] {
  const seen = new Set<string>()
  for (const p of plugins) {
    seen.add(categorizePlugin(p))
  }
  // Sort alphabetically but put "Sonstiges" last
  const sorted = [...seen].sort((a, b) => {
    if (a === 'Sonstiges') return 1
    if (b === 'Sonstiges') return -1
    return a.localeCompare(b)
  })
  return sorted
}
