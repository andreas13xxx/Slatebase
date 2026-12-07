/**
 * TimelineSection — Settings section for the Google Maps timeline import: where the day files go,
 * whether route files are written, and the upload of a `Timeline.json`. Settings are the vault
 * owner's; anyone with write access may import.
 *
 * @module components/settings/TimelineSection
 */
import { useTranslation, translateNow } from '../../i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAppContext, reloadVaultTree } from '../../state'
import type { TimelineConfigInfo, TimelineImportResultInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { SettingSection, SettingRow, Button } from './ui'

export function TimelineSection() {
  const { t } = useTranslation()
  const { state, dispatch, apiClient } = useAppContext()
  const vaultId = state.selectedVaultId
  const permission = state.vaults.find((vault) => vault.id === vaultId)?.permission
  const isOwner = permission === 'owner'
  const canWrite = permission !== 'read'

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

  useEffect(() => {
    if (!vaultId || !apiClient) return
    let cancelled = false
    apiClient.getTimelineConfig(vaultId)
      .then((loaded) => {
        if (cancelled) return
        setConfig(loaded)
        setFolder(loaded.targetFolder)
        setRoutes(loaded.routes)
        setError(null)
      })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('timeline.loadFailed'))) })
    return () => { cancelled = true }
  }, [vaultId, apiClient])

  const dirty = config !== null && (folder.trim() !== config.targetFolder || routes !== config.routes)

  const handleSave = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setSaving(true)
    setError(null)
    try {
      const saved = await apiClient.saveTimelineConfig(vaultId, { targetFolder: folder.trim(), routes })
      setConfig(saved)
      setFolder(saved.targetFolder)
      setRoutes(saved.routes)
      showToast('success', translateNow('timeline.saved'))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('timeline.saveFailed')))
    } finally {
      setSaving(false)
    }
  }, [vaultId, apiClient, folder, routes])

  const handleImport = useCallback(async () => {
    if (!vaultId || !apiClient || file === null) return
    setImporting(true)
    setImportError(null)
    setResult(null)
    try {
      setResult(await apiClient.importTimeline(vaultId, file))
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      // `vault:change` skips the writer, so the new files are fetched here.
      await reloadVaultTree(dispatch, apiClient, vaultId)
    } catch (err: unknown) {
      setImportError(extractErrorMessage(err, translateNow('timeline.importFailed')))
    } finally {
      setImporting(false)
    }
  }, [vaultId, apiClient, file, dispatch])

  if (!vaultId) return null

  return (
    <div className="timeline-section">
      <SettingSection title={t('timeline.folderTitle')} description={t('timeline.folderDesc')}>
        {error && <p className="settings-error" role="alert">{error}</p>}
        <SettingRow label={t('timeline.folderLabel')} htmlFor="timeline-folder">
          <input
            id="timeline-folder"
            type="text"
            className="settings-field-input"
            value={folder}
            maxLength={200}
            onChange={(e) => setFolder(e.target.value)}
            disabled={!isOwner || config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('timeline.routesLabel')} htmlFor="timeline-routes" hint={t('timeline.routesHint')}>
          <input
            id="timeline-routes"
            type="checkbox"
            checked={routes}
            onChange={(e) => setRoutes(e.target.checked)}
            disabled={!isOwner || config === null || saving}
          />
        </SettingRow>
        {!isOwner && <p className="setting-row__hint">{t('timeline.ownerOnly')}</p>}
        <div className="settings-actions">
          <Button variant="primary" onClick={() => void handleSave()} disabled={!isOwner || !dirty || saving || folder.trim() === ''}>
            {saving ? t('timeline.saving') : t('timeline.save')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('timeline.importTitle')} description={t('timeline.importDesc')}>
        {!canWrite && <p className="setting-row__hint">{t('timeline.needsWrite')}</p>}
        <SettingRow label={t('timeline.fileLabel')} htmlFor="timeline-file">
          <input
            id="timeline-file"
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(null); setImportError(null) }}
            disabled={!canWrite || importing}
          />
        </SettingRow>
        <div className="settings-actions">
          <Button variant="primary" onClick={() => void handleImport()} disabled={!canWrite || file === null || importing}>
            {importing ? t('timeline.importing') : t('timeline.importButton')}
          </Button>
        </div>
        {importing && <p role="status" aria-live="polite">{t('timeline.importing')}</p>}
        {importError && <p className="settings-error" role="alert">{importError}</p>}
        {result && <ImportResult result={result} />}
      </SettingSection>
    </div>
  )
}

function ImportResult({ result }: { result: TimelineImportResultInfo }) {
  const { t } = useTranslation()
  return (
    <div className="timeline-result" role="status" aria-live="polite">
      <h4>{t('timeline.resultTitle')}</h4>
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
    </div>
  )
}
