import { useState, useEffect, type FormEvent, type ReactNode } from 'react'
import type { IApiClient } from '../api'
import { useTranslation } from '../i18n'
import { Save } from 'lucide-react'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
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
      [t('commonUi.c_ac_mcpRateShort'), parseInt(mcpRateLimit, 10), Number.MAX_SAFE_INTEGER],
      [t('commonUi.c_ac_sessionDurationShort'), parseInt(sessionDurationHours, 10), 8760],
      [t('commonUi.c_ac_sessionLifetimeShort'), parseInt(sessionMaxLifetimeDays, 10), 365],
      [t('commonUi.c_ac_sseConnShort'), parseInt(sseMaxConnections, 10), 100000],
      [t('commonUi.c_ac_ssePerUserShort'), parseInt(sseMaxPerUser, 10), 1000],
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
    return <p role="status" className="st-field__hint">{t('common.loading')}</p>
  }

  if (loadError) {
    return <p role="alert" className="st-message st-message--error">{loadError}</p>
  }

  if (!config) return null

  /** True when a config key is pinned by an environment variable. */
  const isPinned = (key: string): boolean => shadowedByEnv.includes(key)

  /** True when the cards of a tab are shown (all of them without a tab filter). */
  const showTab = (name: ServerConfigTab): boolean => tab === undefined || tab === name

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('admin.config.title')}</SettingsPageHeading>

      {/* Version Check */}
      {showTab('general') && <VersionCheckCard />}

      {/* Feature-Toggles section */}
      {!hideFeatureToggles && (
        <SettingSection title={t('commonUi.c_ac_featureToggles')}>
          <FeatureTogglesSection apiClient={apiClient} />
        </SettingSection>
      )}

      <form className="appearance-section" onSubmit={handleSubmit} noValidate>
        {showTab('general') && (<>
        {/* Network section */}
        <SettingSection title={t('admin.config.networkTitle')}>
          <div className="st-form">
            <Field id="config-port" label={t('admin.config.portLabel')} pinned={isPinned('port')} error={errors.port}>
              <input
                id="config-port"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
                disabled={isPinned('port')}
                aria-invalid={errors.port !== undefined}
              />
            </Field>
            <Field id="config-host" label={t('admin.config.hostLabel')} pinned={isPinned('host')} error={errors.host}>
              <input
                id="config-host"
                className="st-input"
                type="text"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                disabled={isPinned('host')}
                aria-invalid={errors.host !== undefined}
              />
            </Field>
            <Field
              id="config-allowed-origins"
              label={t('admin.config.allowedOriginsLabel')}
              hint={t('admin.config.allowedOriginsHint')}
              pinned={isPinned('allowedOrigins')}
            >
              <input
                id="config-allowed-origins"
                className="st-input"
                type="text"
                value={allowedOrigins}
                onChange={(e) => setAllowedOrigins(e.target.value)}
                disabled={isPinned('allowedOrigins')}
                placeholder="http://localhost:5173, https://example.com"
              />
            </Field>
          </div>
        </SettingSection>

        {/* Limits section */}
        <SettingSection title={t('admin.config.limitsTitle')}>
          <div className="st-form">
            <Field id="config-max-file-size" label={t('admin.config.maxFileSizeLabel')} pinned={isPinned('maxFileSize')} error={errors.maxFileSize}>
              <input
                id="config-max-file-size"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={maxFileSize}
                onChange={(e) => setMaxFileSize(e.target.value)}
                disabled={isPinned('maxFileSize')}
                aria-invalid={errors.maxFileSize !== undefined}
              />
            </Field>
            <Field id="config-log-level" label={t('admin.config.logLevelLabel')} pinned={isPinned('logLevel')} error={errors.logLevel}>
              <select
                id="config-log-level"
                className="st-select"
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
            </Field>
          </div>
        </SettingSection>

        {/* Protection / Schutzmaßnahmen section */}
        <SettingSection title={t('admin.config.protectionTitle')} description={t('admin.config.protectionHint')}>
          <div className="st-form">
            <Field
              id="config-trash-retention"
              label={t('admin.config.trashRetentionDaysLabel')}
              hint={t('admin.config.trashRetentionDaysHint')}
              error={errors.trashRetentionDays}
            >
              <input
                id="config-trash-retention"
                className="st-input st-input--short"
                type="number"
                min={0}
                max={365}
                value={trashRetentionDays}
                onChange={(e) => setTrashRetentionDays(e.target.value)}
                aria-invalid={errors.trashRetentionDays !== undefined}
              />
            </Field>
            <Field
              id="config-versions-max"
              label={t('admin.config.versionsMaxPerFileLabel')}
              hint={t('admin.config.versionsMaxPerFileHint')}
              error={errors.versionsMaxPerFile}
            >
              <input
                id="config-versions-max"
                className="st-input st-input--short"
                type="number"
                min={0}
                max={100}
                value={versionsMaxPerFile}
                onChange={(e) => setVersionsMaxPerFile(e.target.value)}
                aria-invalid={errors.versionsMaxPerFile !== undefined}
              />
            </Field>
          </div>
        </SettingSection>

        {/* Sessions & Realtime — rarely changed, folded; its limit errors show below the cards */}
        <SettingSection
          title={t('admin.config.sessionsRealtimeTitle')}
          description={t('admin.config.sessionsRealtimeHint')}
          collapsible
          defaultOpen={false}
        >
          <div className="st-form">
            <Field id="config-session-duration" label={t('admin.config.sessionDurationLabel')} hint={t('admin.config.sessionDurationHint')} pinned={isPinned('sessionDurationHours')}>
              <input
                id="config-session-duration"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={8760}
                value={sessionDurationHours}
                onChange={(e) => setSessionDurationHours(e.target.value)}
                disabled={isPinned('sessionDurationHours')}
              />
            </Field>
            <Field id="config-session-lifetime" label={t('admin.config.sessionLifetimeLabel')} hint={t('admin.config.sessionLifetimeHint')} pinned={isPinned('sessionMaxLifetimeDays')}>
              <input
                id="config-session-lifetime"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={365}
                value={sessionMaxLifetimeDays}
                onChange={(e) => setSessionMaxLifetimeDays(e.target.value)}
                disabled={isPinned('sessionMaxLifetimeDays')}
              />
            </Field>
            <Field id="config-sse-max-connections" label={t('admin.config.sseMaxConnectionsLabel')} hint={t('admin.config.sseMaxConnectionsHint')} pinned={isPinned('sse')}>
              <input
                id="config-sse-max-connections"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={100000}
                value={sseMaxConnections}
                onChange={(e) => setSseMaxConnections(e.target.value)}
                disabled={isPinned('sse')}
              />
            </Field>
            <Field id="config-sse-max-per-user" label={t('admin.config.sseMaxPerUserLabel')} hint={t('admin.config.sseMaxPerUserHint')} pinned={isPinned('sse')}>
              <input
                id="config-sse-max-per-user"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={1000}
                value={sseMaxPerUser}
                onChange={(e) => setSseMaxPerUser(e.target.value)}
                disabled={isPinned('sse')}
              />
            </Field>
          </div>
        </SettingSection>
        </>)}

        {/* Vaults & Uploads — limits that were previously config-file only */}
        {showTab('content') && (<>
        <SettingSection title={t('commonUi.c_ac_vaultsUploads')}>
          <div className="st-form">
            <p className="st-field__hint">
              {t('commonUi.c_ac_intro1')} <code>config/default.json</code>{t('commonUi.c_ac_intro2')}
            </p>
            <Field id="config-max-vaults-per-user" label={t('commonUi.c_ac_vaultsPerUser')} hint={t('commonUi.c_ac_vaultsPerUserHint')} error={errors.maxVaultsPerUser}>
              <input
                id="config-max-vaults-per-user"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={1000}
                value={maxVaultsPerUser}
                onChange={(e) => setMaxVaultsPerUser(e.target.value)}
                aria-invalid={errors.maxVaultsPerUser !== undefined}
              />
            </Field>
            <Field id="config-max-directory-depth" label={t('commonUi.c_ac_maxDepth')} hint={t('commonUi.c_ac_maxDepthHint')}>
              <input
                id="config-max-directory-depth"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={200}
                value={maxDirectoryDepth}
                onChange={(e) => setMaxDirectoryDepth(e.target.value)}
              />
            </Field>
            <Field id="config-upload-max-size" label={t('commonUi.c_ac_uploadSize')} hint={t('commonUi.c_ac_uploadSizeHint')}>
              <input
                id="config-upload-max-size"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={uploadMaxFileSize}
                onChange={(e) => setUploadMaxFileSize(e.target.value)}
              />
            </Field>
            <Field id="config-upload-max-files" label={t('commonUi.c_ac_filesPerUpload')} hint={t('commonUi.c_ac_filesPerUploadHint')}>
              <input
                id="config-upload-max-files"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={1000}
                value={uploadMaxFilesPerDrop}
                onChange={(e) => setUploadMaxFilesPerDrop(e.target.value)}
              />
            </Field>
            <Field id="config-upload-paste-size" label={t('commonUi.c_ac_pasteSize')} hint={t('commonUi.c_ac_pasteSizeHint')}>
              <input
                id="config-upload-paste-size"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={uploadMaxImagePasteSize}
                onChange={(e) => setUploadMaxImagePasteSize(e.target.value)}
              />
            </Field>
            <Field id="config-cleanup-interval" label={t('commonUi.c_ac_cleanup')} hint={t('commonUi.c_ac_cleanupHint')}>
              <input
                id="config-cleanup-interval"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={720}
                value={cleanupIntervalHours}
                onChange={(e) => setCleanupIntervalHours(e.target.value)}
              />
            </Field>
          </div>
        </SettingSection>

        {/* Import — rarely changed, folded */}
        <SettingSection title={t('admin.config.importTitle')} collapsible defaultOpen={false}>
          <div className="st-form">
            <Field id="config-import-max-size" label={t('commonUi.c_ac_importSize')} hint={t('commonUi.c_ac_importSizeHint')} pinned={isPinned('maxImportFileSize')}>
              <input
                id="config-import-max-size"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={importMaxFileSize}
                onChange={(e) => setImportMaxFileSize(e.target.value)}
                disabled={isPinned('maxImportFileSize')}
              />
            </Field>
            <Field id="config-import-max-files" label={t('commonUi.c_ac_importFiles')} pinned={isPinned('maxImportFiles')}>
              <input
                id="config-import-max-files"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={importMaxFiles}
                onChange={(e) => setImportMaxFiles(e.target.value)}
                disabled={isPinned('maxImportFiles')}
              />
            </Field>
            <Field id="config-import-max-depth" label={t('commonUi.c_ac_importDepth')} pinned={isPinned('maxImportDepth')}>
              <input
                id="config-import-max-depth"
                className="st-input st-input--short"
                type="number"
                min={1}
                max={100}
                value={importMaxDepth}
                onChange={(e) => setImportMaxDepth(e.target.value)}
                disabled={isPinned('maxImportDepth')}
              />
            </Field>
          </div>
        </SettingSection>

        {/* Plugin request proxy — SSRF allowlist for the Obsidian requestUrl() proxy; folded */}
        <SettingSection title={t('admin.config.proxyTitle')} description={t('admin.config.proxyHint')} collapsible defaultOpen={false}>
          <div className="st-form">
            <Field
              id="config-proxy-origins"
              label={t('admin.config.proxyAllowedOriginsLabel')}
              hint={t('admin.config.proxyAllowedOriginsHint')}
              pinned={isPinned('proxy')}
            >
              <textarea
                id="config-proxy-origins"
                className="st-textarea st-textarea--mono"
                rows={5}
                value={proxyAllowedOrigins}
                onChange={(e) => setProxyAllowedOrigins(e.target.value)}
                disabled={isPinned('proxy')}
                placeholder={'api.github.com\nraw.githubusercontent.com\n*.githubusercontent.com'}
              />
            </Field>
          </div>
        </SettingSection>
        </>)}

        {/* MCP limits */}
        {showTab('mcp') && (
        <SettingSection title={t('admin.config.mcpTitle')}>
          <div className="st-form">
            <Field id="config-mcp-max-size" label={t('commonUi.c_ac_mcpSize')} hint={t('commonUi.c_ac_mcpSizeHint')}>
              <input
                id="config-mcp-max-size"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={mcpMaxFileSize}
                onChange={(e) => setMcpMaxFileSize(e.target.value)}
              />
            </Field>
            <Field id="config-mcp-rate-limit" label={t('commonUi.c_ac_mcpRate')} hint={t('commonUi.c_ac_perToken')}>
              <input
                id="config-mcp-rate-limit"
                className="st-input st-input--short"
                type="number"
                min={1}
                value={mcpRateLimit}
                onChange={(e) => setMcpRateLimit(e.target.value)}
              />
            </Field>
          </div>
        </SettingSection>
        )}

        {/* Limit errors can come from fields of a folded card or another tab, so they show on every tab */}
        {errors.limits && <p className="st-message st-message--error" role="alert">{errors.limits}</p>}

        {/* Messages */}
        {saveMessage && <p className="st-message st-message--success" role="status">{saveMessage}</p>}
        {shadowedByEnv.length > 0 && (
          <p className="st-message st-message--error">
            {t('admin.config.envPinnedSummary')}: {shadowedByEnv.join(', ')}
          </p>
        )}
        {saveError && <p className="st-message st-message--error" role="alert">{saveError}</p>}

        <div className="st-actions">
          <Button type="submit" variant="primary" disabled={isSaving}>
            <Save size={14} aria-hidden="true" />
            {isSaving ? t('admin.config.saving') : t('admin.config.saveConfig')}
          </Button>
        </div>
      </form>
    </div>
  )
}

interface FieldProps {
  id: string
  label: string
  hint?: string
  /** True when the value is pinned by an environment variable. */
  pinned?: boolean
  error?: string
  children: ReactNode
}

/** A labelled form field: label, control, hint, env-pinned note and validation error. */
function Field({ id, label, hint, pinned = false, error, children }: FieldProps) {
  const { t } = useTranslation()
  return (
    <div className="st-field">
      <label className="st-field__label" htmlFor={id}>{label}</label>
      {children}
      {hint !== undefined && <p className="st-field__hint">{hint}</p>}
      {pinned && <p className="st-field__hint">{t('admin.config.envPinned')}</p>}
      {error && <p className="st-message st-message--error">{error}</p>}
    </div>
  )
}

function buildAuthHeaders(apiClient: IApiClient): Record<string, string> {
  const headers: Record<string, string> = {}
  const csrfToken = apiClient.getCsrfToken()
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken
  return headers
}
