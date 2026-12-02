import { useState, useEffect, type FormEvent } from 'react'
import type { IApiClient } from '../api'
import { useTranslation } from '../i18n'
import { Settings, Save } from 'lucide-react'
import { VersionCheckCard } from './VersionCheckCard'
import { FeatureTogglesSection } from './settings/FeatureTogglesSection'

/**
 * Shape of the server configuration returned by GET /api/v1/admin/config.
 */
export interface ServerConfigData {
  port: number
  host: string
  allowedOrigins: string[]
  maxFileSize: number
  logLevel: 'debug' | 'info' | 'warn' | 'error'
  trash?: { retentionDays: number }
  versions?: { maxPerFile: number }
  maxVaultsPerUser?: number
  maxDirectoryDepth?: number
  cleanup?: { intervalHours: number }
  upload?: { maxFileSizeBytes: number; maxFilesPerDrop: number; maxImagePasteSize: number }
  maxImportFileSize?: number
  maxImportFiles?: number
  maxImportDepth?: number
  mcp?: { maxFileSize: number; rateLimit: number }
  proxy?: { allowedOrigins: string[] }
  sessionDurationHours?: number
  sessionMaxLifetimeDays?: number
  sse?: { maxConnections: number; maxPerUser: number }
  /** Top-level config keys pinned by an environment variable (read-only in the UI). */
  shadowedByEnv?: string[]
}

/** Props for the AdminConfigPage component. */
export interface AdminConfigPageProps {
  /** API client instance for making admin requests. */
  apiClient: IApiClient
  /** When true, hides the feature toggles section (used in unified settings where feature toggles have their own section). */
  hideFeatureToggles?: boolean
  /** Shows only the cards of one tab of the server configuration. Omitted: all cards. */
  tab?: ServerConfigTab
}

/** The tabs of the server configuration that are backed by this page's form. */
export type ServerConfigTab = 'general' | 'content' | 'mcp'

/** Valid log level values. */
const VALID_LOG_LEVELS: ReadonlyArray<string> = ['debug', 'info', 'warn', 'error']

/**
 * Validation errors for the config form fields.
 */
interface ConfigFormErrors {
  port?: string
  host?: string
  logLevel?: string
  maxFileSize?: string
  trashRetentionDays?: string
  versionsMaxPerFile?: string
  maxVaultsPerUser?: string
  limits?: string
}

/**
 * Admin server configuration page.
 * Displays current config in a card-based layout with clear sections.
 */
export function AdminConfigPage({ apiClient, hideFeatureToggles, tab }: AdminConfigPageProps) {
  const { t } = useTranslation()

  const [config, setConfig] = useState<ServerConfigData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Form state
  const [port, setPort] = useState('')
  const [host, setHost] = useState('')
  const [allowedOrigins, setAllowedOrigins] = useState('')
  const [maxFileSize, setMaxFileSize] = useState('')
  const [logLevel, setLogLevel] = useState('')
  const [trashRetentionDays, setTrashRetentionDays] = useState('')
  const [versionsMaxPerFile, setVersionsMaxPerFile] = useState('')
  const [maxVaultsPerUser, setMaxVaultsPerUser] = useState('')
  const [maxDirectoryDepth, setMaxDirectoryDepth] = useState('')
  const [cleanupIntervalHours, setCleanupIntervalHours] = useState('')
  const [uploadMaxFileSize, setUploadMaxFileSize] = useState('')
  const [uploadMaxFilesPerDrop, setUploadMaxFilesPerDrop] = useState('')
  const [uploadMaxImagePasteSize, setUploadMaxImagePasteSize] = useState('')
  const [importMaxFileSize, setImportMaxFileSize] = useState('')
  const [importMaxFiles, setImportMaxFiles] = useState('')
  const [importMaxDepth, setImportMaxDepth] = useState('')
  const [mcpMaxFileSize, setMcpMaxFileSize] = useState('')
  const [mcpRateLimit, setMcpRateLimit] = useState('')
  const [proxyAllowedOrigins, setProxyAllowedOrigins] = useState('')
  const [sessionDurationHours, setSessionDurationHours] = useState('')
  const [sessionMaxLifetimeDays, setSessionMaxLifetimeDays] = useState('')
  const [sseMaxConnections, setSseMaxConnections] = useState('')
  const [sseMaxPerUser, setSseMaxPerUser] = useState('')
  /** Keys the server reports as pinned by an environment variable. */
  const [shadowedByEnv, setShadowedByEnv] = useState<string[]>([])

  // UI state
  const [errors, setErrors] = useState<ConfigFormErrors>({})
  const [isSaving, setIsSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)


  useEffect(() => {
    let cancelled = false

    async function loadConfig(): Promise<void> {
      setIsLoading(true)
      setLoadError(null)
      try {
        const response = await fetch('/api/v1/admin/config', {
          method: 'GET',
          headers: buildAuthHeaders(apiClient),
        })
        if (!response.ok) {
          const body = await response.json().catch(() => ({ message: t('admin.config.loadError') }))
          throw new Error(body.message ?? `HTTP ${response.status}`)
        }
        const data: ServerConfigData = await response.json()
        if (!cancelled) {
          setConfig(data)
          setPort(String(data.port))
          setHost(data.host)
          setAllowedOrigins(data.allowedOrigins.join(', '))
          setMaxFileSize(String(data.maxFileSize))
          setLogLevel(data.logLevel)
          setTrashRetentionDays(String(data.trash?.retentionDays ?? 30))
          setVersionsMaxPerFile(String(data.versions?.maxPerFile ?? 20))
          setMaxVaultsPerUser(String(data.maxVaultsPerUser ?? 50))
          setMaxDirectoryDepth(String(data.maxDirectoryDepth ?? 50))
          setCleanupIntervalHours(String(data.cleanup?.intervalHours ?? 24))
          setUploadMaxFileSize(String(data.upload?.maxFileSizeBytes ?? 104857600))
          setUploadMaxFilesPerDrop(String(data.upload?.maxFilesPerDrop ?? 50))
          setUploadMaxImagePasteSize(String(data.upload?.maxImagePasteSize ?? 10485760))
          setImportMaxFileSize(String(data.maxImportFileSize ?? 524288000))
          setImportMaxFiles(String(data.maxImportFiles ?? 500))
          setImportMaxDepth(String(data.maxImportDepth ?? 10))
          setMcpMaxFileSize(String(data.mcp?.maxFileSize ?? 16777216))
          setMcpRateLimit(String(data.mcp?.rateLimit ?? 60))
          setProxyAllowedOrigins((data.proxy?.allowedOrigins ?? []).join('\n'))
          setSessionDurationHours(String(data.sessionDurationHours ?? 24))
          setSessionMaxLifetimeDays(String(data.sessionMaxLifetimeDays ?? 7))
          setSseMaxConnections(String(data.sse?.maxConnections ?? 1000))
          setSseMaxPerUser(String(data.sse?.maxPerUser ?? 3))
          setShadowedByEnv(data.shadowedByEnv ?? [])
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : t('admin.config.unknownError'))
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadConfig()
    return () => { cancelled = true }
  }, [apiClient])

  function validate(): boolean {
    const newErrors: ConfigFormErrors = {}
    const portNum = parseInt(port, 10)
    if (isNaN(portNum) || portNum < 1 || portNum > 65535) {
      newErrors.port = t('admin.config.portError')
    }
    if (host.trim() === '') {
      newErrors.host = t('admin.config.hostError')
    }
    if (!VALID_LOG_LEVELS.includes(logLevel)) {
      newErrors.logLevel = t('admin.config.logLevelError')
    }
    const maxFileSizeNum = parseInt(maxFileSize, 10)
    if (isNaN(maxFileSizeNum) || maxFileSizeNum <= 0) {
      newErrors.maxFileSize = t('admin.config.maxFileSizeError')
    }
    const retentionNum = parseInt(trashRetentionDays, 10)
    if (isNaN(retentionNum) || retentionNum < 0 || retentionNum > 365) {
      newErrors.trashRetentionDays = t('admin.config.trashRetentionDaysError')
    }
    const maxVersionsNum = parseInt(versionsMaxPerFile, 10)
    if (isNaN(maxVersionsNum) || maxVersionsNum < 0 || maxVersionsNum > 100) {
      newErrors.versionsMaxPerFile = t('admin.config.versionsMaxPerFileError')
    }

    const vaultsPerUser = parseInt(maxVaultsPerUser, 10)
    if (isNaN(vaultsPerUser) || vaultsPerUser < 1 || vaultsPerUser > 1000) {
      newErrors.maxVaultsPerUser = t('commonUi.c_ac_range1000')
    }

    // The remaining limits share one message: they are all "a positive whole
    // number", and a field-by-field message would repeat the same sentence
    // eleven times without telling the admin anything new.
    const positiveFields: Array<[string, number, number]> = [
      [t('commonUi.c_ac_dirDepthShort'), parseInt(maxDirectoryDepth, 10), 200],
      [t('commonUi.c_ac_cleanupShort'), parseInt(cleanupIntervalHours, 10), 720],
      [t('commonUi.c_ac_uploadSizeShort'), parseInt(uploadMaxFileSize, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_filesPerUpload'), parseInt(uploadMaxFilesPerDrop, 10), 1000],
      [t('commonUi.c_ac_pasteSizeShort'), parseInt(uploadMaxImagePasteSize, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_importSizeShort'), parseInt(importMaxFileSize, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_importFiles'), parseInt(importMaxFiles, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_importDepthShort'), parseInt(importMaxDepth, 10), 100],
      [t('commonUi.c_ac_mcpSizeShort'), parseInt(mcpMaxFileSize, 10), Number.MAX_SAFE_INTEGER],
      ['MCP-Rate-Limit', parseInt(mcpRateLimit, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_sessionDurationShort'), parseInt(sessionDurationHours, 10), 8760],
      [t('commonUi.c_ac_sessionLifetimeShort'), parseInt(sessionMaxLifetimeDays, 10), 365],
      ['SSE-Verbindungen', parseInt(sseMaxConnections, 10), 100000],
      ['SSE pro Nutzer', parseInt(sseMaxPerUser, 10), 1000],
    ]
    const invalid = positiveFields.filter(([, value, max]) => isNaN(value) || value < 1 || value > max)
    if (invalid.length > 0) {
      newErrors.limits = t('commonUi.c_ac_invalidValue', { labels: invalid.map(([label]) => label).join(', ') })
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>): Promise<void> {
    e.preventDefault()
    setSaveMessage(null)
    setSaveError(null)
    if (!validate()) return

    setIsSaving(true)
    const originsArray = allowedOrigins.split(',').map((o) => o.trim()).filter((o) => o.length > 0)
    const payload = {
      port: parseInt(port, 10),
      host: host.trim(),
      logLevel: logLevel as 'debug' | 'info' | 'warn' | 'error',
      maxFileSize: parseInt(maxFileSize, 10),
      allowedOrigins: originsArray,
      trash: { retentionDays: parseInt(trashRetentionDays, 10) },
      versions: { maxPerFile: parseInt(versionsMaxPerFile, 10) },
      maxVaultsPerUser: parseInt(maxVaultsPerUser, 10),
      maxDirectoryDepth: parseInt(maxDirectoryDepth, 10),
      maxImportFileSize: parseInt(importMaxFileSize, 10),
      maxImportFiles: parseInt(importMaxFiles, 10),
      maxImportDepth: parseInt(importMaxDepth, 10),
      cleanup: { intervalHours: parseInt(cleanupIntervalHours, 10) },
      upload: {
        maxFileSizeBytes: parseInt(uploadMaxFileSize, 10),
        maxFilesPerDrop: parseInt(uploadMaxFilesPerDrop, 10),
        maxImagePasteSize: parseInt(uploadMaxImagePasteSize, 10),
      },
      mcp: {
        maxFileSize: parseInt(mcpMaxFileSize, 10),
        rateLimit: parseInt(mcpRateLimit, 10),
      },
      proxy: {
        // Accept both newlines and commas as separators so paste-friendly.
        allowedOrigins: proxyAllowedOrigins
          .split(/[\n,]/)
          .map((o) => o.trim())
          .filter((o) => o.length > 0),
      },
      sessionDurationHours: parseInt(sessionDurationHours, 10),
      sessionMaxLifetimeDays: parseInt(sessionMaxLifetimeDays, 10),
      sse: {
        maxConnections: parseInt(sseMaxConnections, 10),
        maxPerUser: parseInt(sseMaxPerUser, 10),
      },
    }

    try {
      const response = await fetch('/api/v1/admin/config', {
        method: 'PUT',
        headers: { ...buildAuthHeaders(apiClient), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({ message: t('admin.config.saveError') }))
        throw new Error(body.message ?? `HTTP ${response.status}`)
      }
      const body = await response.json().catch(() => null) as
        { message?: string; shadowedByEnv?: string[] } | null
      setShadowedByEnv(body?.shadowedByEnv ?? [])
      setSaveMessage(body?.message ?? t('admin.config.saveSuccess'))
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : t('admin.config.unknownError'))
    } finally {
      setIsSaving(false)
    }
  }


  if (isLoading) {
    return <div className="admin-config-page"><p className="admin-config-loading">{t('common.loading')}</p></div>
  }

  if (loadError) {
    return (
      <div className="admin-config-page">
        <div className="admin-config-message admin-config-message--error">{loadError}</div>
      </div>
    )
  }

  if (!config) return null

  /** True when a config key is pinned by an environment variable. */
  const isPinned = (key: string): boolean => shadowedByEnv.includes(key)

  /** Renders the shared "pinned by environment" hint for a field. */
  const envHint = (key: string) =>
    isPinned(key) ? <p className="admin-config-hint">{t('admin.config.envPinned')}</p> : null

  /** True when the cards of a tab are shown (all of them without a tab filter). */
  const showTab = (name: ServerConfigTab): boolean => tab === undefined || tab === name

  return (
    <div className="admin-config-page">
      {tab === undefined && (
      <div className="admin-config-header">
        <Settings size={22} color="var(--accent-text)" />
        <h1 className="admin-config-title">{t('admin.config.title')}</h1>
      </div>
      )}

      {/* Version Check */}
      {showTab('general') && <VersionCheckCard />}

      {/* Feature-Toggles section */}
      {!hideFeatureToggles && (
      <section className="admin-config-card">
        <h2 className="admin-config-card-title">{t('commonUi.c_ac_featureToggles')}</h2>
        <FeatureTogglesSection apiClient={apiClient} />
      </section>
      )}

      {/* Network section */}
      <form className="admin-config-form" onSubmit={handleSubmit} noValidate>
        {showTab('general') && (<>
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.networkTitle')}</h2>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-port">{t('admin.config.portLabel')}</label>
              <input
                id="config-port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                disabled={isPinned('port')}
                aria-invalid={errors.port !== undefined}
              />
              {envHint('port')}
              {errors.port && <p className="admin-config-field-error">{errors.port}</p>}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-host">{t('admin.config.hostLabel')}</label>
              <input
                id="config-host"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                disabled={isPinned('host')}
                aria-invalid={errors.host !== undefined}
              />
              {envHint('host')}
              {errors.host && <p className="admin-config-field-error">{errors.host}</p>}
            </div>
          </div>
          <div className="admin-config-field">
            <label htmlFor="config-allowed-origins">{t('admin.config.allowedOriginsLabel')}</label>
            <input
              id="config-allowed-origins"
              type="text"
              value={allowedOrigins}
              onChange={(e) => setAllowedOrigins(e.target.value)}
              disabled={isPinned('allowedOrigins')}
              placeholder="http://localhost:5173, https://example.com"
            />
            <p className="admin-config-hint">{t('admin.config.allowedOriginsHint')}</p>
            {envHint('allowedOrigins')}
          </div>
        </section>

        {/* Limits section */}
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.limitsTitle')}</h2>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-max-file-size">{t('admin.config.maxFileSizeLabel')}</label>
              <input
                id="config-max-file-size"
                type="number"
                min={1}
                value={maxFileSize}
                onChange={(e) => setMaxFileSize(e.target.value)}
                disabled={isPinned('maxFileSize')}
                aria-invalid={errors.maxFileSize !== undefined}
              />
              {envHint('maxFileSize')}
              {errors.maxFileSize && <p className="admin-config-field-error">{errors.maxFileSize}</p>}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-log-level">{t('admin.config.logLevelLabel')}</label>
              <select
                id="config-log-level"
                value={logLevel}
                onChange={(e) => setLogLevel(e.target.value)}
                disabled={isPinned('logLevel')}
                aria-invalid={errors.logLevel !== undefined}
              >
                <option value="debug">Debug</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
              {envHint('logLevel')}
              {errors.logLevel && <p className="admin-config-field-error">{errors.logLevel}</p>}
            </div>
          </div>
        </section>

        {/* Protection / Schutzmaßnahmen section */}
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.protectionTitle')}</h2>
          <p className="admin-config-hint">{t('admin.config.protectionHint')}</p>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-trash-retention">{t('admin.config.trashRetentionDaysLabel')}</label>
              <input
                id="config-trash-retention"
                type="number"
                min={0}
                max={365}
                value={trashRetentionDays}
                onChange={(e) => setTrashRetentionDays(e.target.value)}
                aria-invalid={errors.trashRetentionDays !== undefined}
              />
              <p className="admin-config-hint">{t('admin.config.trashRetentionDaysHint')}</p>
              {errors.trashRetentionDays && <p className="admin-config-field-error">{errors.trashRetentionDays}</p>}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-versions-max">{t('admin.config.versionsMaxPerFileLabel')}</label>
              <input
                id="config-versions-max"
                type="number"
                min={0}
                max={100}
                value={versionsMaxPerFile}
                onChange={(e) => setVersionsMaxPerFile(e.target.value)}
                aria-invalid={errors.versionsMaxPerFile !== undefined}
              />
              <p className="admin-config-hint">{t('admin.config.versionsMaxPerFileHint')}</p>
              {errors.versionsMaxPerFile && <p className="admin-config-field-error">{errors.versionsMaxPerFile}</p>}
            </div>
          </div>
        </section>

        </>)}

        {/* Vaults & Uploads — limits that were previously config-file only */}
        {showTab('content') && (<>
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('commonUi.c_ac_vaultsUploads')}</h2>
          <p className="admin-config-hint">
            {t('commonUi.c_ac_intro1')} <code>config/default.json</code>{t('commonUi.c_ac_intro2')}
          </p>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-max-vaults-per-user">{t('commonUi.c_ac_vaultsPerUser')}</label>
              <input
                id="config-max-vaults-per-user"
                type="number"
                min={1}
                max={1000}
                value={maxVaultsPerUser}
                onChange={(e) => setMaxVaultsPerUser(e.target.value)}
                aria-invalid={errors.maxVaultsPerUser !== undefined}
              />
              <p className="admin-config-hint">
                {t('commonUi.c_ac_vaultsPerUserHint')}
              </p>
              {errors.maxVaultsPerUser && <p className="admin-config-field-error">{errors.maxVaultsPerUser}</p>}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-max-directory-depth">{t('commonUi.c_ac_maxDepth')}</label>
              <input
                id="config-max-directory-depth"
                type="number"
                min={1}
                max={200}
                value={maxDirectoryDepth}
                onChange={(e) => setMaxDirectoryDepth(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_maxDepthHint')}</p>
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-upload-max-size">{t('commonUi.c_ac_uploadSize')}</label>
              <input
                id="config-upload-max-size"
                type="number"
                min={1}
                value={uploadMaxFileSize}
                onChange={(e) => setUploadMaxFileSize(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_uploadSizeHint')}</p>
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-upload-max-files">{t('commonUi.c_ac_filesPerUpload')}</label>
              <input
                id="config-upload-max-files"
                type="number"
                min={1}
                max={1000}
                value={uploadMaxFilesPerDrop}
                onChange={(e) => setUploadMaxFilesPerDrop(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_filesPerUploadHint')}</p>
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-upload-paste-size">{t('commonUi.c_ac_pasteSize')}</label>
              <input
                id="config-upload-paste-size"
                type="number"
                min={1}
                value={uploadMaxImagePasteSize}
                onChange={(e) => setUploadMaxImagePasteSize(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_pasteSizeHint')}</p>
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-cleanup-interval">{t('commonUi.c_ac_cleanup')}</label>
              <input
                id="config-cleanup-interval"
                type="number"
                min={1}
                max={720}
                value={cleanupIntervalHours}
                onChange={(e) => setCleanupIntervalHours(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_cleanupHint')}</p>
            </div>
          </div>
        </section>

        {/* Import & MCP */}
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.importTitle')}</h2>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-import-max-size">{t('commonUi.c_ac_importSize')}</label>
              <input
                id="config-import-max-size"
                type="number"
                min={1}
                value={importMaxFileSize}
                onChange={(e) => setImportMaxFileSize(e.target.value)}
                disabled={isPinned('maxImportFileSize')}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_importSizeHint')}</p>
              {envHint('maxImportFileSize')}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-import-max-files">{t('commonUi.c_ac_importFiles')}</label>
              <input
                id="config-import-max-files"
                type="number"
                min={1}
                value={importMaxFiles}
                onChange={(e) => setImportMaxFiles(e.target.value)}
                disabled={isPinned('maxImportFiles')}
              />
              {envHint('maxImportFiles')}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-import-max-depth">{t('commonUi.c_ac_importDepth')}</label>
              <input
                id="config-import-max-depth"
                type="number"
                min={1}
                max={100}
                value={importMaxDepth}
                onChange={(e) => setImportMaxDepth(e.target.value)}
                disabled={isPinned('maxImportDepth')}
              />
              {envHint('maxImportDepth')}
            </div>
          </div>
        </section>
        </>)}

        {/* MCP limits */}
        {showTab('mcp') && (
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.mcpTitle')}</h2>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-mcp-max-size">{t('commonUi.c_ac_mcpSize')}</label>
              <input
                id="config-mcp-max-size"
                type="number"
                min={1}
                value={mcpMaxFileSize}
                onChange={(e) => setMcpMaxFileSize(e.target.value)}
              />
              <p className="admin-config-hint">
                {t('commonUi.c_ac_mcpSizeHint')}
              </p>
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-mcp-rate-limit">{t('commonUi.c_ac_mcpRate')}</label>
              <input
                id="config-mcp-rate-limit"
                type="number"
                min={1}
                value={mcpRateLimit}
                onChange={(e) => setMcpRateLimit(e.target.value)}
              />
              <p className="admin-config-hint">{t('commonUi.c_ac_perToken')}</p>
            </div>
          </div>
        </section>
        )}

        {/* Plugin request proxy — SSRF allowlist for the Obsidian requestUrl() proxy */}
        {showTab('content') && (
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.proxyTitle')}</h2>
          <p className="admin-config-hint">{t('admin.config.proxyHint')}</p>
          <div className="admin-config-field">
            <label htmlFor="config-proxy-origins">{t('admin.config.proxyAllowedOriginsLabel')}</label>
            <textarea
              id="config-proxy-origins"
              rows={5}
              value={proxyAllowedOrigins}
              onChange={(e) => setProxyAllowedOrigins(e.target.value)}
              disabled={isPinned('proxy')}
              placeholder={'api.github.com\nraw.githubusercontent.com\n*.githubusercontent.com'}
            />
            <p className="admin-config-hint">{t('admin.config.proxyAllowedOriginsHint')}</p>
            {envHint('proxy')}
          </div>
        </section>
        )}

        {/* Sessions & Realtime */}
        {showTab('general') && (
        <section className="admin-config-card">
          <h2 className="admin-config-card-title">{t('admin.config.sessionsRealtimeTitle')}</h2>
          <p className="admin-config-hint">{t('admin.config.sessionsRealtimeHint')}</p>
          <div className="admin-config-grid">
            <div className="admin-config-field">
              <label htmlFor="config-session-duration">{t('admin.config.sessionDurationLabel')}</label>
              <input
                id="config-session-duration"
                type="number"
                min={1}
                max={8760}
                value={sessionDurationHours}
                onChange={(e) => setSessionDurationHours(e.target.value)}
                disabled={isPinned('sessionDurationHours')}
              />
              <p className="admin-config-hint">{t('admin.config.sessionDurationHint')}</p>
              {envHint('sessionDurationHours')}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-session-lifetime">{t('admin.config.sessionLifetimeLabel')}</label>
              <input
                id="config-session-lifetime"
                type="number"
                min={1}
                max={365}
                value={sessionMaxLifetimeDays}
                onChange={(e) => setSessionMaxLifetimeDays(e.target.value)}
                disabled={isPinned('sessionMaxLifetimeDays')}
              />
              <p className="admin-config-hint">{t('admin.config.sessionLifetimeHint')}</p>
              {envHint('sessionMaxLifetimeDays')}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-sse-max-connections">{t('admin.config.sseMaxConnectionsLabel')}</label>
              <input
                id="config-sse-max-connections"
                type="number"
                min={1}
                max={100000}
                value={sseMaxConnections}
                onChange={(e) => setSseMaxConnections(e.target.value)}
                disabled={isPinned('sse')}
              />
              <p className="admin-config-hint">{t('admin.config.sseMaxConnectionsHint')}</p>
              {envHint('sse')}
            </div>
            <div className="admin-config-field">
              <label htmlFor="config-sse-max-per-user">{t('admin.config.sseMaxPerUserLabel')}</label>
              <input
                id="config-sse-max-per-user"
                type="number"
                min={1}
                max={1000}
                value={sseMaxPerUser}
                onChange={(e) => setSseMaxPerUser(e.target.value)}
                disabled={isPinned('sse')}
              />
              <p className="admin-config-hint">{t('admin.config.sseMaxPerUserHint')}</p>
              {envHint('sse')}
            </div>
          </div>
        </section>
        )}

        {/* Limit errors can come from fields of another tab, so they show on every tab */}
        {errors.limits && <p className="admin-config-field-error" role="alert">{errors.limits}</p>}

        {/* Messages */}
        {saveMessage && <div className="admin-config-message admin-config-message--success">{saveMessage}</div>}
        {shadowedByEnv.length > 0 && (
          <div className="admin-config-message admin-config-message--error">
            {t('admin.config.envPinnedSummary')}: {shadowedByEnv.join(', ')}
          </div>
        )}
        {saveError && <div className="admin-config-message admin-config-message--error">{saveError}</div>}

        <button type="submit" className="admin-config-btn admin-config-btn--primary" disabled={isSaving}>
          <Save size={14} />
          {isSaving ? t('admin.config.saving') : t('admin.config.saveConfig')}
        </button>
      </form>

    </div>
  )
}

function buildAuthHeaders(apiClient: IApiClient): Record<string, string> {
  const headers: Record<string, string> = {}
  const csrfToken = apiClient.getCsrfToken()
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken
  return headers
}
