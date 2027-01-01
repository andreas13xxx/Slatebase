/**
 * TimelineSection — Settings section for the Google Maps timeline import: which own vault and folder
 * the day files go to, whether route files are written, and the upload of a `Timeline.json`. The
 * timeline belongs to the signed-in user; only vaults the user owns can be the target.
 *
 * @module components/settings/TimelineSection
 */
import { useTranslation, translateNow } from '../../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppContext, reloadVaultTree } from '../../state'
import type { TimelineConfigInfo, TimelineImportResultInfo, TimelineNamingStatus } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { PasswordInput } from '../PasswordInput'
import { SettingSection, SettingRow, Button } from './ui'
import { warnFailure } from '../../utils/reportFailure'

export function TimelineSection() {
  const { t } = useTranslation()
  const { state, dispatch, apiClient } = useAppContext()

  const [config, setConfig] = useState<TimelineConfigInfo | null>(null)
  const [folder, setFolder] = useState('')
  const [routes, setRoutes] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState<string | null>(null)
  const [result, setResult] = useState<TimelineImportResultInfo | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [keyInput, setKeyInput] = useState('')
  const [keyBusy, setKeyBusy] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [naming, setNaming] = useState<TimelineNamingStatus | null>(null)
  const [namingError, setNamingError] = useState<string | null>(null)
  /** Vault the day files go to; null until one is chosen. */
  const targetVaultId = config?.vaultId ?? null
  const ownVaults = state.vaults.filter((vault) => vault.permission === 'owner')

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getTimelineConfig()
      .then((loaded) => {
        if (cancelled) return
        setConfig(loaded)
        setFolder(loaded.targetFolder)
        setRoutes(loaded.routes)
        setError(null)
      })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('timeline.loadFailed'))) })
    return () => { cancelled = true }
  }, [apiClient])

  // The place names arrive in the background; while a run goes, ask for its progress.
  const running = naming?.state === 'running'
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    const poll = () => {
      apiClient.getTimelineNaming()
        .then((status) => { if (!cancelled) setNaming(status) })
        .catch(() => { /* a missed poll is not an error: the next one tells */ })
    }
    poll()
    if (!running) return () => { cancelled = true }
    const timer = setInterval(poll, 1500)
    return () => { cancelled = true; clearInterval(timer) }
  }, [apiClient, running])

  const handleGeocoder = useCallback(async (geocoder: TimelineConfigInfo['geocoder']) => {
    if (!apiClient) return
    setError(null)
    try {
      setConfig(await apiClient.saveTimelineConfig({ geocoder }))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('timeline.saveFailed')))
    }
  }, [apiClient])

  const handleVault = useCallback(async (choice: string) => {
    if (!apiClient) return
    setError(null)
    try {
      setConfig(await apiClient.saveTimelineConfig({ vaultId: choice === '' ? null : choice }))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('timeline.saveFailed')))
    }
  }, [apiClient])

  const handleSaveKey = useCallback(async () => {
    if (!apiClient) return
    setKeyBusy(true)
    setKeyError(null)
    try {
      setConfig(await apiClient.saveTimelineGoogleKey(keyInput.trim()))
      setKeyInput('')
    } catch (err: unknown) {
      setKeyError(extractErrorMessage(err, translateNow('timeline.googleKeyFailed')))
    } finally {
      setKeyBusy(false)
    }
  }, [apiClient, keyInput])

  const handleRemoveKey = useCallback(async () => {
    if (!apiClient) return
    setKeyBusy(true)
    setKeyError(null)
    try {
      setConfig(await apiClient.removeTimelineGoogleKey())
    } catch (err: unknown) {
      setKeyError(extractErrorMessage(err, translateNow('timeline.googleKeyFailed')))
    } finally {
      setKeyBusy(false)
    }
  }, [apiClient])

  const handleStartNaming = useCallback(async () => {
    if (!apiClient) return
    setNamingError(null)
    try {
      setNaming(await apiClient.startTimelineNaming())
    } catch (err: unknown) {
      setNamingError(extractErrorMessage(err, translateNow('timeline.namesStartFailed')))
    }
  }, [apiClient])

  const dirty = config !== null && (folder.trim() !== config.targetFolder || routes !== config.routes)

  const handleSave = useCallback(async () => {
    if (!apiClient) return
    setSaving(true)
    setError(null)
    try {
      const saved = await apiClient.saveTimelineConfig({ targetFolder: folder.trim(), routes })
      setConfig(saved)
      setFolder(saved.targetFolder)
      setRoutes(saved.routes)
      showToast('success', translateNow('timeline.saved'))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('timeline.saveFailed')))
    } finally {
      setSaving(false)
    }
  }, [apiClient, folder, routes])

  const handleImport = useCallback(async () => {
    if (!apiClient || targetVaultId === null || file === null) return
    setImporting(true)
    setImportError(null)
    setResult(null)
    try {
      setResult(await apiClient.importTimeline(file))
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      // `vault:change` skips the writer, so the new files are fetched here.
      await reloadVaultTree(dispatch, apiClient, targetVaultId)
      // With a service chosen the import has started naming; pick up its progress.
      setNaming(await apiClient.getTimelineNaming().catch((err: unknown) => { warnFailure('timeline', err, 'the naming progress is not shown'); return null }))
    } catch (err: unknown) {
      setImportError(extractErrorMessage(err, translateNow('timeline.importFailed')))
    } finally {
      setImporting(false)
    }
  }, [apiClient, targetVaultId, file, dispatch])

  const ready = config !== null && targetVaultId !== null
  const vaultKnown = targetVaultId === null || ownVaults.some((v) => v.id === targetVaultId)

  return (
    <div className="appearance-section">
      <SettingSection title={t('timeline.folderTitle')} description={t('timeline.folderDesc')}>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        <SettingRow label={t('timeline.targetVaultLabel')} htmlFor="timeline-vault" hint={t('timeline.targetVaultHint')}>
          <select
            id="timeline-vault"
            className="st-select"
            value={targetVaultId ?? ''}
            onChange={(e) => void handleVault(e.target.value)}
            disabled={config === null || ownVaults.length === 0}
          >
            <option value="">{t('timeline.targetVaultNone')}</option>
            {!vaultKnown && targetVaultId !== null && <option value={targetVaultId}>{t('timeline.targetVaultUnknown')}</option>}
            {ownVaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </SettingRow>
        {ownVaults.length === 0 && <p className="setting-row__hint">{t('timeline.needsOwnVault')}</p>}
        {!vaultKnown && <p className="st-message st-message--error" role="alert">{t('timeline.targetVaultGone')}</p>}
        <SettingRow label={t('timeline.folderLabel')} htmlFor="timeline-folder">
          <input
            id="timeline-folder"
            type="text"
            className="st-input"
            value={folder}
            maxLength={200}
            onChange={(e) => setFolder(e.target.value)}
            disabled={!ready || saving}
          />
        </SettingRow>
        <SettingRow label={t('timeline.routesLabel')} htmlFor="timeline-routes" hint={t('timeline.routesHint')}>
          <input
            id="timeline-routes"
            type="checkbox"
            checked={routes}
            onChange={(e) => setRoutes(e.target.checked)}
            disabled={!ready || saving}
          />
        </SettingRow>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleSave()} disabled={!ready || !dirty || saving || folder.trim() === ''}>
            {saving ? t('timeline.saving') : t('timeline.save')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('timeline.namesTitle')} description={t('timeline.namesDesc')}>
        <SettingRow label={t('timeline.namesService')} htmlFor="timeline-geocoder">
          <select
            id="timeline-geocoder"
            className="st-select"
            value={config?.geocoder ?? 'none'}
            onChange={(e) => void handleGeocoder(e.target.value as TimelineConfigInfo['geocoder'])}
            disabled={config === null}
          >
            <option value="none">{t('timeline.namesNone')}</option>
            <option value="osm">{t('timeline.namesOsm')}</option>
            <option value="google">{t('timeline.namesGoogle')}</option>
          </select>
        </SettingRow>
        <p className="setting-row__hint">{t('timeline.namesWarning')}</p>

        <SettingRow label={t('timeline.googleKeyLabel')} htmlFor="timeline-google-key" hint={config?.googleKeySet ? t('timeline.googleKeyStored') : t('timeline.googleKeyHint')}>
          <PasswordInput
            id="timeline-google-key"
            className="st-input"
            value={keyInput}
            autoComplete="off"
            maxLength={400}
            onChange={(e) => setKeyInput(e.target.value)}
            disabled={keyBusy}
          />
        </SettingRow>
        {keyError && <p className="st-message st-message--error" role="alert">{keyError}</p>}
        <div className="st-actions">
          <Button variant="secondary" onClick={() => void handleSaveKey()} disabled={keyBusy || keyInput.trim() === ''}>
            {t('timeline.googleKeySave')}
          </Button>
          {config?.googleKeySet && (
            <Button variant="danger" onClick={() => void handleRemoveKey()} disabled={keyBusy}>
              {t('timeline.googleKeyRemove')}
            </Button>
          )}
        </div>

        {config !== null && config.geocoder !== 'none' && ready && (
          <div className="st-actions">
            <Button variant="secondary" onClick={() => void handleStartNaming()} disabled={running}>
              {t('timeline.namesRun')}
            </Button>
          </div>
        )}
        {namingError && <p className="st-message st-message--error" role="alert">{namingError}</p>}
        {naming && naming.state !== 'idle' && (
          <div role="status" aria-live="polite">
            {naming.state === 'running' && <p>{t('timeline.namesRunning', { done: naming.done, total: naming.total })}</p>}
            {naming.state === 'done' && <p>{t('timeline.namesDone', { done: naming.done, total: naming.total, files: naming.filesChanged })}</p>}
            {naming.state === 'error' && naming.error && <p className="st-message st-message--error">{t('timeline.namesStopped', { reason: naming.error })}</p>}
            {naming.failed > 0 && naming.state !== 'running' && <p>{t('timeline.namesFailed', { n: naming.failed })}</p>}
          </div>
        )}
      </SettingSection>

      <SettingSection title={t('timeline.importTitle')} description={t('timeline.importDesc')}>
        <SettingRow label={t('timeline.fileLabel')} htmlFor="timeline-file">
          <input
            id="timeline-file"
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setImportError(null) }}
            disabled={!ready || importing}
          />
        </SettingRow>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleImport()} disabled={!ready || file === null || importing}>
            {importing ? t('timeline.importing') : t('timeline.importButton')}
          </Button>
        </div>
        {importing && <p role="status" aria-live="polite">{t('timeline.importing')}</p>}
        {importError && <p className="st-message st-message--error" role="alert">{importError}</p>}
        {result && <ImportResult result={result} />}
      </SettingSection>
    </div>
  )
}

function ImportResult({ result }: { result: TimelineImportResultInfo }) {
  const { t } = useTranslation()
  return (
    <div role="status" aria-live="polite" className="st-form">
      <p className="st-field__label">{t('timeline.resultTitle')}</p>
      <p>{t('timeline.resultDays', { created: result.daysCreated, updated: result.daysUpdated, unchanged: result.daysUnchanged })}</p>
      <p>{t('timeline.resultEntries', { added: result.entriesAdded, skipped: result.entriesSkipped })}</p>
      {result.rowsIgnored > 0 && <p>{t('timeline.resultIgnored', { n: result.rowsIgnored })}</p>}
      {result.rowsInvalidTotal > 0 && (
        <>
          <p>{t('timeline.resultInvalid', { n: result.rowsInvalidTotal })}</p>
          <ul>
            {result.rowsInvalid.map((r) => <li key={r.row}>{t('timeline.resultInvalidRow', { row: r.row, reason: r.reason })}</li>)}
          </ul>
        </>
      )}
      {result.daysSkipped.length > 0 && (
        <>
          <p>{t('timeline.resultSkippedDays')}</p>
          <ul>
            {result.daysSkipped.map((d) => <li key={d.date}>{t('timeline.resultSkippedDay', { date: d.date, reason: d.reason })}</li>)}
          </ul>
        </>
      )}
      {result.routesSkipped && result.routesSkipped.length > 0 && (
        <>
          <p>{t('timeline.resultRoutesSkipped')}</p>
          <ul>
            {result.routesSkipped.map((d) => <li key={d.date}>{t('timeline.resultSkippedDay', { date: d.date, reason: d.reason })}</li>)}
          </ul>
        </>
      )}
      {result.overviewSkipped && <p>{t('timeline.resultOverviewSkipped', { reason: result.overviewSkipped })}</p>}
    </div>
  )
}
