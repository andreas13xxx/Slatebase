/**
 * WhatsAppSection — Settings section for the WhatsApp link: which own vault and folder the notes go
 * to, linking the phone with a QR code, and importing the stored chats. The link belongs to the
 * signed-in user. WhatsApp has no official interface for private numbers: the link is unofficial and
 * WhatsApp can ban the number, which the section says before anything is linked.
 *
 * @module components/settings/WhatsAppSection
 */
import { useCallback, useEffect, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import { useAppContext, reloadVaultTree } from '../../state'
import type { IApiClient, WhatsAppConfigInfo, WhatsAppImportResultInfo, WhatsAppStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { onWhatsAppUpdate } from '../../state/whatsappBridge'
import { ConfirmModal } from '../ConfirmModal'
import { QrCode } from '../whatsapp/QrCode'
import { Button, SettingRow, SettingSection } from './ui'

/** How often the link state is read while the phone is being linked or a connection is coming up. */
const POLL_MS = 2_000

export function WhatsAppSection() {
  const { t } = useTranslation()
  const { state, dispatch, apiClient } = useAppContext()
  const ownVaults = state.vaults.filter((vault) => vault.permission === 'owner')

  const [config, setConfig] = useState<WhatsAppConfigInfo | null>(null)
  const [folder, setFolder] = useState('')
  const [timezone, setTimezone] = useState('')
  const [status, setStatus] = useState<WhatsAppStatusInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<WhatsAppImportResultInfo | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  const targetVaultId = config?.vaultId ?? null
  const vaultKnown = targetVaultId === null || ownVaults.some((v) => v.id === targetVaultId)
  const ready = config !== null && targetVaultId !== null

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getWhatsAppConfig()
      .then((loaded) => {
        if (cancelled) return
        setConfig(loaded)
        setFolder(loaded.folder)
        setTimezone(loaded.timezone)
      })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.loadFailed'))) })
    return () => { cancelled = true }
  }, [apiClient])

  // The link state changes by itself (QR scanned, connection lost): read it while it is in flux.
  const stateName = status?.state ?? null
  const inFlux = stateName === 'connecting' || stateName === 'qr' || stateName === 'closed' || (stateName === 'open' && status?.historyProgress != null && status.historyProgress < 100)
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    const read = () => {
      apiClient.getWhatsAppStatus()
        .then((loaded) => { if (!cancelled) setStatus(loaded) })
        .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))) })
    }
    read()
    if (!inFlux) return () => { cancelled = true }
    const timer = setInterval(read, POLL_MS)
    return () => { cancelled = true; clearInterval(timer) }
  }, [apiClient, inFlux])

  // The server tells when the link changes (scanned, connected, lost); no waiting for the next poll.
  useEffect(() => {
    if (!apiClient) return
    return onWhatsAppUpdate((update) => {
      if (update.kind !== 'status') return
      apiClient.getWhatsAppStatus()
        .then(setStatus)
        .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))))
    })
  }, [apiClient])

  const handleVault = useCallback(async (choice: string) => {
    if (!apiClient) return
    setError(null)
    try {
      setConfig(await apiClient.saveWhatsAppConfig({ vaultId: choice === '' ? null : choice }))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.saveFailed')))
    }
  }, [apiClient])

  const handleAutoImport = useCallback(async (value: boolean) => {
    if (!apiClient) return
    setError(null)
    try {
      setConfig(await apiClient.saveWhatsAppConfig({ autoImport: value }))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.saveFailed')))
    }
  }, [apiClient])

  const dirty = config !== null && (folder.trim() !== config.folder || timezone.trim() !== config.timezone)
  const handleSave = async () => {
    if (!apiClient) return
    setSaving(true)
    setError(null)
    try {
      const saved = await apiClient.saveWhatsAppConfig({ folder: folder.trim(), timezone: timezone.trim() })
      setConfig(saved)
      setFolder(saved.folder)
      setTimezone(saved.timezone)
      showToast('success', translateNow('whatsapp.saved'))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.saveFailed')))
    } finally {
      setSaving(false)
    }
  }

  /** Runs one of the link actions and shows the state it leaves. */
  const link = useCallback(async (action: (client: IApiClient) => Promise<WhatsAppStatusInfo>, failure: TranslationKey) => {
    if (!apiClient) return
    setBusy(true)
    setError(null)
    try {
      setStatus(await action(apiClient))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow(failure)))
    } finally {
      setBusy(false)
    }
  }, [apiClient])

  /** Unlinks, wipes everything stored and puts the settings back; the form is then filled from the server again. */
  const handleReset = async () => {
    if (!apiClient) return
    setConfirmReset(false)
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setStatus(await apiClient.resetWhatsApp())
      const loaded = await apiClient.getWhatsAppConfig()
      setConfig(loaded)
      setFolder(loaded.folder)
      setTimezone(loaded.timezone)
      showToast('success', translateNow('whatsapp.reset.done'))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.reset.failed')))
    } finally {
      setBusy(false)
    }
  }

  const handleImport = useCallback(async () => {
    if (!apiClient || targetVaultId === null) return
    setImporting(true)
    setError(null)
    setResult(null)
    try {
      setResult(await apiClient.importWhatsApp())
      // `vault:change` skips the writer, so the new notes are fetched here.
      await reloadVaultTree(dispatch, apiClient, targetVaultId)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.importFailed')))
    } finally {
      setImporting(false)
    }
  }, [apiClient, dispatch, targetVaultId])

  const linkedState = status?.state ?? 'off'
  const running = linkedState === 'connecting' || linkedState === 'qr' || linkedState === 'open' || linkedState === 'closed'

  return (
    <div className="appearance-section">
      <SettingSection title={t('whatsapp.title')} description={t('whatsapp.desc')}>
        <p className="st-message st-message--error" role="note">{t('whatsapp.risk')}</p>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        <SettingRow label={t('whatsapp.targetVaultLabel')} htmlFor="whatsapp-vault" hint={t('whatsapp.targetVaultHint')}>
          <select
            id="whatsapp-vault"
            className="st-select"
            value={targetVaultId ?? ''}
            onChange={(e) => void handleVault(e.target.value)}
            disabled={config === null || ownVaults.length === 0}
          >
            <option value="">{t('whatsapp.targetVaultNone')}</option>
            {!vaultKnown && targetVaultId !== null && <option value={targetVaultId}>{t('whatsapp.targetVaultUnknown')}</option>}
            {ownVaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </SettingRow>
        {ownVaults.length === 0 && <p className="setting-row__hint">{t('whatsapp.needsOwnVault')}</p>}
        {!vaultKnown && <p className="st-message st-message--error" role="alert">{t('whatsapp.targetVaultGone')}</p>}
        <SettingRow label={t('whatsapp.folderLabel')} htmlFor="whatsapp-folder" hint={t('whatsapp.folderHint')}>
          <input
            id="whatsapp-folder"
            type="text"
            className="st-input"
            value={folder}
            maxLength={200}
            onChange={(e) => setFolder(e.target.value)}
            disabled={!ready || saving}
          />
        </SettingRow>
        <SettingRow label={t('whatsapp.timezoneLabel')} htmlFor="whatsapp-timezone" hint={t('whatsapp.timezoneHint')}>
          <input
            id="whatsapp-timezone"
            type="text"
            className="st-input"
            value={timezone}
            maxLength={64}
            onChange={(e) => setTimezone(e.target.value)}
            disabled={!ready || saving}
          />
        </SettingRow>
        <SettingRow label={t('whatsapp.autoImportLabel')} htmlFor="whatsapp-auto-import" hint={t('whatsapp.autoImportHint')}>
          <input
            id="whatsapp-auto-import"
            type="checkbox"
            checked={config?.autoImport ?? false}
            onChange={(e) => void handleAutoImport(e.target.checked)}
            disabled={!ready}
          />
        </SettingRow>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleSave()} disabled={!ready || !dirty || saving || folder.trim() === '' || timezone.trim() === ''}>
            {saving ? t('whatsapp.saving') : t('whatsapp.save')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('whatsapp.linkTitle')} description={t('whatsapp.linkDesc')}>
        <div role="status" aria-live="polite">
          <p>{t(`whatsapp.state.${linkedState}`)}</p>
          {status?.account && <p className="setting-row__hint">{t('whatsapp.account', { account: status.account })}</p>}
          {status?.historyProgress != null && status.historyProgress < 100 && <p className="setting-row__hint">{t('whatsapp.history', { n: Math.round(status.historyProgress) })}</p>}
          {status !== null && <p className="setting-row__hint">{t('whatsapp.counts', { chats: status.chats, messages: status.messages })}</p>}
          {status?.lastError && <p className="st-message st-message--error">{status.lastError}</p>}
        </div>
        {status?.state === 'qr' && status.qr && (
          <div className="whatsapp-qr-box">
            <QrCode text={status.qr} label={t('whatsapp.qrLabel')} />
            <p className="setting-row__hint">{t('whatsapp.qrHint')}</p>
          </div>
        )}
        <div className="st-actions">
          {!running && (
            <Button variant="primary" onClick={() => void link((client) => client.connectWhatsApp(), 'whatsapp.connectFailed')} disabled={busy || !apiClient}>
              {status?.linked ? t('whatsapp.connect') : t('whatsapp.link')}
            </Button>
          )}
          {running && (
            <Button variant="secondary" onClick={() => void link((client) => client.disconnectWhatsApp(), 'whatsapp.disconnectFailed')} disabled={busy}>
              {t('whatsapp.disconnect')}
            </Button>
          )}
          {(status?.linked || running) && (
            <Button variant="danger" onClick={() => void link((client) => client.logoutWhatsApp(), 'whatsapp.logoutFailed')} disabled={busy}>
              {t('whatsapp.logout')}
            </Button>
          )}
        </div>
        <p className="setting-row__hint">{t('whatsapp.logoutHint')}</p>
        <div className="st-actions">
          <Button variant="danger" onClick={() => setConfirmReset(true)} disabled={busy || !apiClient}>
            {t('whatsapp.reset.label')}
          </Button>
        </div>
        <p className="setting-row__hint">{t('whatsapp.reset.hint')}</p>
        <ConfirmModal
          open={confirmReset}
          title={t('whatsapp.reset.confirmTitle')}
          message={t('whatsapp.reset.confirmMessage')}
          confirmLabel={t('whatsapp.reset.confirm')}
          onConfirm={() => void handleReset()}
          onCancel={() => setConfirmReset(false)}
        />
      </SettingSection>

      <SettingSection title={t('whatsapp.chatsTitle')} description={t('whatsapp.chatsDesc')}>
        {result && (
          <p role="status" aria-live="polite">
            {result.messages === 0 ? t('whatsapp.importNothing') : t('whatsapp.importDone', { messages: result.messages, chats: result.chats, files: result.files })}
          </p>
        )}
        <div className="st-actions">
          <Button variant="secondary" onClick={() => window.dispatchEvent(new CustomEvent('slatebase:open-whatsapp'))} disabled={!ready}>
            {t('whatsapp.openChats')}
          </Button>
          <Button variant="primary" onClick={() => void handleImport()} disabled={!ready || importing || (status?.messages ?? 0) === 0}>
            {importing ? t('whatsapp.importing') : t('whatsapp.import')}
          </Button>
        </div>
      </SettingSection>
    </div>
  )
}
