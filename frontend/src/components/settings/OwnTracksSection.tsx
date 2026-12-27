/**
 * OwnTracksSection — Settings section for the OwnTracks feed: where the day files go, the daily-note
 * block, the limits, the token the phone uses, and what the feed did lately. All of it is the vault
 * owner's.
 *
 * @module components/settings/OwnTracksSection
 */
import { useTranslation, translateNow } from '../../i18n'
import { useCallback, useEffect, useState } from 'react'
import { useAppContext } from '../../state'
import type { OwnTracksConfigInfo, OwnTracksRecentInfo, OwnTracksStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { SettingSection, SettingRow, Button } from './ui'
import { OwnTracksPlaces } from './OwnTracksPlaces'
import './OwnTracksSection.css'

/** Address the phone app posts to. */
function receiveUrl(vaultId: string): string {
  return `${window.location.origin}/api/v1/owntracks/${vaultId}`
}

export function OwnTracksSection() {
  const { t } = useTranslation()
  const { state, apiClient } = useAppContext()
  const vaultId = state.selectedVaultId
  const isOwner = state.vaults.find((vault) => vault.id === vaultId)?.permission === 'owner'

  const [config, setConfig] = useState<OwnTracksConfigInfo | null>(null)
  const [folder, setFolder] = useState('')
  const [dailyNote, setDailyNote] = useState(true)
  const [minStay, setMinStay] = useState('')
  const [accuracy, setAccuracy] = useState('')
  const [timezone, setTimezone] = useState('')
  const [placeNames, setPlaceNames] = useState(false)
  const [routes, setRoutes] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [tokenBusy, setTokenBusy] = useState(false)
  const [tokenError, setTokenError] = useState<string | null>(null)
  const [status, setStatus] = useState<OwnTracksStatusInfo | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [recent, setRecent] = useState<OwnTracksRecentInfo[] | null>(null)
  const [recentError, setRecentError] = useState<string | null>(null)

  const apply = useCallback((loaded: OwnTracksConfigInfo) => {
    setConfig(loaded)
    setFolder(loaded.folder)
    setDailyNote(loaded.dailyNote)
    setMinStay(String(loaded.minStayMinutes))
    setAccuracy(String(loaded.maxAccuracyM))
    setTimezone(loaded.timezone)
    setPlaceNames(loaded.placeNames)
    setRoutes(loaded.routes)
  }, [])

  useEffect(() => {
    if (!vaultId || !apiClient || !isOwner) return
    let cancelled = false
    apiClient.getOwnTracksConfig(vaultId)
      .then((loaded) => { if (!cancelled) { apply(loaded); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('owntracks.loadFailed'))) })
    return () => { cancelled = true }
  }, [vaultId, apiClient, isOwner, apply])

  const loadStatus = useCallback(() => {
    if (!vaultId || !apiClient || !isOwner) return () => {}
    let cancelled = false
    apiClient.getOwnTracksStatus(vaultId)
      .then((loaded) => { if (!cancelled) { setStatus(loaded); setStatusError(null) } })
      .catch((err: unknown) => { if (!cancelled) setStatusError(extractErrorMessage(err, translateNow('owntracks.statusFailed'))) })
    apiClient.getOwnTracksRecent(vaultId)
      .then((loaded) => { if (!cancelled) { setRecent(loaded); setRecentError(null) } })
      .catch((err: unknown) => { if (!cancelled) setRecentError(extractErrorMessage(err, translateNow('owntracks.recentFailed'))) })
    return () => { cancelled = true }
  }, [vaultId, apiClient, isOwner])

  useEffect(() => loadStatus(), [loadStatus])

  /** After a rewrite started, the status is read every few seconds until it is over. */
  const pollRewrite = useCallback(() => {
    if (!vaultId || !apiClient) return
    const tick = () => {
      apiClient.getOwnTracksStatus(vaultId)
        .then((loaded) => {
          setStatus(loaded)
          if (loaded.rewrite?.running) window.setTimeout(tick, 2000)
        })
        .catch((err: unknown) => setStatusError(extractErrorMessage(err, translateNow('owntracks.statusFailed'))))
    }
    tick()
  }, [vaultId, apiClient])

  const minStayNumber = Number(minStay)
  const accuracyNumber = Number(accuracy)
  const valid = folder.trim() !== '' && timezone.trim() !== '' && Number.isInteger(minStayNumber) && Number.isInteger(accuracyNumber)
  const dirty = config !== null && (
    folder.trim() !== config.folder ||
    dailyNote !== config.dailyNote ||
    minStayNumber !== config.minStayMinutes ||
    accuracyNumber !== config.maxAccuracyM ||
    timezone.trim() !== config.timezone ||
    placeNames !== config.placeNames ||
    routes !== config.routes
  )

  const handleSave = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setSaving(true)
    setError(null)
    try {
      apply(await apiClient.saveOwnTracksConfig(vaultId, {
        folder: folder.trim(),
        dailyNote,
        minStayMinutes: minStayNumber,
        maxAccuracyM: accuracyNumber,
        timezone: timezone.trim(),
        placeNames,
        routes,
      }))
      showToast('success', translateNow('owntracks.saved'))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('owntracks.saveFailed')))
    } finally {
      setSaving(false)
    }
  }, [vaultId, apiClient, apply, folder, dailyNote, minStayNumber, accuracyNumber, timezone, placeNames, routes])

  const handleCreateToken = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setTokenBusy(true)
    setTokenError(null)
    try {
      setToken(await apiClient.createOwnTracksToken(vaultId))
      setConfig((current) => (current ? { ...current, tokenSet: true } : current))
    } catch (err: unknown) {
      setTokenError(extractErrorMessage(err, translateNow('owntracks.tokenFailed')))
    } finally {
      setTokenBusy(false)
    }
  }, [vaultId, apiClient])

  const handleRemoveToken = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setTokenBusy(true)
    setTokenError(null)
    try {
      await apiClient.removeOwnTracksToken(vaultId)
      setToken(null)
      setConfig((current) => (current ? { ...current, tokenSet: false } : current))
    } catch (err: unknown) {
      setTokenError(extractErrorMessage(err, translateNow('owntracks.tokenFailed')))
    } finally {
      setTokenBusy(false)
    }
  }, [vaultId, apiClient])

  const handleCopy = useCallback(async () => {
    if (token === null) return
    try {
      await navigator.clipboard.writeText(token)
      showToast('success', translateNow('owntracks.tokenCopied'))
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, translateNow('owntracks.tokenCopyFailed')))
    }
  }, [token])

  if (!vaultId) return null

  if (!isOwner) {
    return (
      <div className="appearance-section">
        <SettingSection title={t('owntracks.title')} description={t('owntracks.desc')}>
          <p className="setting-row__hint">{t('owntracks.ownerOnly')}</p>
        </SettingSection>
      </div>
    )
  }

  const rejectedTotal = status ? Object.values(status.rejected).reduce((sum, n) => sum + n, 0) : 0

  return (
    <div className="appearance-section">
      <SettingSection title={t('owntracks.title')} description={t('owntracks.desc')}>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        <SettingRow label={t('owntracks.folderLabel')} htmlFor="owntracks-folder">
          <input
            id="owntracks-folder"
            type="text"
            className="st-input"
            value={folder}
            maxLength={200}
            onChange={(e) => setFolder(e.target.value)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.dailyNoteLabel')} htmlFor="owntracks-daily" hint={t('owntracks.dailyNoteHint')}>
          <input
            id="owntracks-daily"
            type="checkbox"
            checked={dailyNote}
            onChange={(e) => setDailyNote(e.target.checked)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.routesLabel')} htmlFor="owntracks-routes" hint={t('owntracks.routesHint')}>
          <input
            id="owntracks-routes"
            type="checkbox"
            checked={routes}
            onChange={(e) => setRoutes(e.target.checked)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.placeNamesLabel')} htmlFor="owntracks-place-names" hint={t('owntracks.placeNamesHint')}>
          <input
            id="owntracks-place-names"
            type="checkbox"
            checked={placeNames}
            onChange={(e) => setPlaceNames(e.target.checked)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.minStayLabel')} htmlFor="owntracks-min-stay">
          <input
            id="owntracks-min-stay"
            type="number"
            className="st-input"
            min={5}
            max={120}
            value={minStay}
            onChange={(e) => setMinStay(e.target.value)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.accuracyLabel')} htmlFor="owntracks-accuracy">
          <input
            id="owntracks-accuracy"
            type="number"
            className="st-input"
            min={10}
            max={1000}
            value={accuracy}
            onChange={(e) => setAccuracy(e.target.value)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <SettingRow label={t('owntracks.timezoneLabel')} htmlFor="owntracks-timezone" hint={t('owntracks.timezoneHint')}>
          <input
            id="owntracks-timezone"
            type="text"
            className="st-input"
            value={timezone}
            maxLength={64}
            onChange={(e) => setTimezone(e.target.value)}
            disabled={config === null || saving}
          />
        </SettingRow>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleSave()} disabled={!dirty || !valid || saving}>
            {saving ? t('owntracks.saving') : t('owntracks.save')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('owntracks.tokenTitle')} description={t('owntracks.tokenDesc')}>
        <div className="setting-row">
          <label className="setting-row__label" htmlFor="owntracks-url">{t('owntracks.urlLabel')}</label>
          <input id="owntracks-url" type="text" className="st-input st-input--full" readOnly value={receiveUrl(vaultId)} onFocus={(e) => e.currentTarget.select()} />
        </div>
        {tokenError && <p className="st-message st-message--error" role="alert">{tokenError}</p>}
        {token !== null && (
          <div role="status" aria-live="polite">
            <p>{t('owntracks.tokenShown')}</p>
            <input aria-label={t('owntracks.tokenShown')} type="text" className="st-input st-input--full" readOnly value={token} onFocus={(e) => e.currentTarget.select()} />
            <p className="setting-row__hint">{t('owntracks.tokenOld')}</p>
            <div className="st-actions">
              <Button variant="secondary" onClick={() => void handleCopy()}>{t('owntracks.tokenCopy')}</Button>
            </div>
          </div>
        )}
        {token === null && config !== null && (
          <p className="setting-row__hint">{config.tokenSet ? t('owntracks.tokenSet') : t('owntracks.tokenNotSet')}</p>
        )}
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleCreateToken()} disabled={config === null || tokenBusy}>
            {config?.tokenSet ? t('owntracks.tokenRenew') : t('owntracks.tokenCreate')}
          </Button>
          {config?.tokenSet && (
            <Button variant="danger" onClick={() => void handleRemoveToken()} disabled={tokenBusy}>
              {t('owntracks.tokenRemove')}
            </Button>
          )}
        </div>
      </SettingSection>

      <SettingSection title={t('owntracks.statusTitle')}>
        {statusError && <p className="st-message st-message--error" role="alert">{statusError}</p>}
        <div role="status" aria-live="polite">
          {status !== null && status.lastPointAt === null && <p>{t('owntracks.statusNone')}</p>}
          {status !== null && status.lastPointAt !== null && (
            <p>{t('owntracks.statusLast', { time: new Date(status.lastPointAt).toLocaleString(), device: status.lastDevice ?? '—' })}</p>
          )}
          {status !== null && <p>{t('owntracks.statusToday', { n: status.pointsToday })}</p>}
          {status !== null && rejectedTotal > 0 && <p>{t('owntracks.statusRejected', { n: rejectedTotal })}</p>}
          {status?.lastError && <p className="st-message st-message--error">{t('owntracks.statusError', { reason: status.lastError })}</p>}
        </div>
        <div className="st-actions">
          <Button variant="secondary" onClick={() => { loadStatus() }}>{t('owntracks.statusRefresh')}</Button>
        </div>
      </SettingSection>

      {apiClient && <OwnTracksPlaces vaultId={vaultId} apiClient={apiClient} status={status} onRewriteStarted={pollRewrite} />}

      <SettingSection title={t('owntracks.recentTitle')} description={t('owntracks.recentDesc')}>
        {recentError && <p className="st-message st-message--error" role="alert">{recentError}</p>}
        {recent !== null && recent.length === 0 && <p className="setting-row__hint">{t('owntracks.recentNone')}</p>}
        {recent !== null && recent.map((message, index) => (
          <details key={`${message.receivedAt}-${index}`} className="owntracks-recent">
            <summary>
              <span>{new Date(message.receivedAt).toLocaleString()}</span>
              {' · '}
              <span className={message.result === 'stored' || message.result === 'ignored' ? '' : 'owntracks-recent__refused'}>
                {t(`owntracks.result.${message.result}`)}
              </span>
            </summary>
            {message.device !== null && <p className="setting-row__hint">{t('owntracks.recentDevice', { device: message.device })}</p>}
            <pre className="owntracks-recent__raw">{message.raw}{message.truncated ? ` ${t('owntracks.recentTruncated')}` : ''}</pre>
          </details>
        ))}
      </SettingSection>
    </div>
  )
}
