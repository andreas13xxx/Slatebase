/**
 * MailImportSection — Settings section for the user's IMAP mail-import
 * accounts. Accounts belong to the user; each one writes into one of the
 * user's own vaults (the target vault). Mailboxes are polled server-side and
 * imported as Markdown notes with attachments.
 *
 * @module components/settings/MailImportSection
 */
import { useTranslation, translateNow } from '../../i18n'
import { useState, useEffect, useCallback, useMemo, type FormEvent } from 'react'
import { RefreshCw, Pencil, Trash2, Plus, FolderTree, Folder } from 'lucide-react'
import { useAppContext } from '../../state'
import type { MailImportConfigInfo, MailImportRunStatusInfo, MailOAuthProviderId, MailboxTreeNode, OAuthAppsInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { isHttpUrl } from '../../oauth/safeRedirect'
import { ConfirmModal } from '../ConfirmModal'
import { PasswordInput } from '../PasswordInput'
import { SettingSection, SettingRow, Button } from './ui'
import { OAuthAppSettings } from './OAuthAppSettings'
import { formatLastRun, resultLabel, resultBadgeClass } from './syncStatusFormat'
import './SyncSection.css'

/** Recursively renders an IMAP mailbox tree; clicking a selectable folder reports its exact path. */
function MailboxTreeList({ nodes, onSelect, depth = 0 }: { nodes: MailboxTreeNode[]; onSelect: (path: string) => void; depth?: number }) {
  if (nodes.length === 0) return null
  return (
    <ul className={depth === 0 ? 'mailbox-tree__list' : 'mailbox-tree__list mailbox-tree__list--nested'} role="list">
      {nodes.map((node) => (
        <li key={node.path} className="mailbox-tree__item">
          {node.selectable ? (
            <button type="button" className="mailbox-tree__node-btn" onClick={() => onSelect(node.path)} title={node.path}>
              <Folder size={13} aria-hidden="true" /> {node.name}
            </button>
          ) : (
            <span className="mailbox-tree__node-label">
              <Folder size={13} aria-hidden="true" /> {node.name}
            </span>
          )}
          <MailboxTreeList nodes={node.children} onSelect={onSelect} depth={depth + 1} />
        </li>
      ))}
    </ul>
  )
}

interface ConfigFormState {
  vaultId: string
  name: string
  host: string
  port: string
  secure: boolean
  username: string
  password: string
  mailbox: string
  targetFolder: string
  intervalMinutes: string
  enabled: boolean
}

const EMPTY_FORM: ConfigFormState = {
  vaultId: '',
  name: '',
  host: '',
  port: '993',
  secure: true,
  username: '',
  password: '',
  mailbox: 'INBOX',
  targetFolder: '',
  intervalMinutes: '15',
  enabled: true,
}

export function MailImportSection() {
  const { t } = useTranslation()
  const { state, apiClient } = useAppContext()
  // Only vaults the user owns can receive mails.
  const ownVaults = useMemo(() => state.vaults.filter((v) => v.permission === 'owner'), [state.vaults])
  const defaultVaultId = ownVaults.find((v) => v.id === state.selectedVaultId)?.id ?? ownVaults[0]?.id ?? ''
  const vaultName = useCallback((id: string) => state.vaults.find((v) => v.id === id)?.name ?? translateNow('settingsUi.mailVaultUnknown'), [state.vaults])

  const [configs, setConfigs] = useState<MailImportConfigInfo[]>([])
  const [statuses, setStatuses] = useState<Record<string, MailImportRunStatusInfo>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [importingId, setImportingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<MailImportConfigInfo | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<ConfigFormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSaving, setFormSaving] = useState(false)
  const [mailboxTreeOpen, setMailboxTreeOpen] = useState(false)
  const [mailboxTree, setMailboxTree] = useState<MailboxTreeNode[] | null>(null)
  const [mailboxTreeLoading, setMailboxTreeLoading] = useState(false)
  const [mailboxTreeError, setMailboxTreeError] = useState<string | null>(null)
  const [apps, setApps] = useState<OAuthAppsInfo<MailOAuthProviderId> | null>(null)
  const [appsError, setAppsError] = useState<string | null>(null)
  const [signInVaultChoice, setSignInVaultChoice] = useState('')
  const [signingIn, setSigningIn] = useState(false)

  // Pure fetch (no state writes) so it can be called both from the mount
  // effect (via a cancellable .then/.catch/.finally chain, since setting
  // state directly and synchronously inside an effect body triggers
  // cascading renders) and from event handlers that want a fresh reload.
  const fetchData = useCallback(async () => {
    if (!apiClient) throw new Error('No API client')
    const { configs: loaded } = await apiClient.listMailImportConfigs()
    const statusEntries = await Promise.all(
      loaded.map((config) => apiClient.getMailImportStatus(config.id)),
    )
    return { configs: loaded, statuses: Object.fromEntries(statusEntries.map((s) => [s.configId, s])) }
  }, [apiClient])

  const applyLoaded = useCallback((result: Awaited<ReturnType<typeof fetchData>>) => {
    setConfigs(result.configs)
    setStatuses(result.statuses)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      applyLoaded(await fetchData())
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.mailLoadFailed')))
    } finally {
      setLoading(false)
    }
  }, [fetchData, applyLoaded])

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    fetchData()
      .then((result) => { if (!cancelled) { applyLoaded(result); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('settingsUi.mailLoadFailed'))) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [apiClient, fetchData, applyLoaded])

  // The user's own OAuth apps decide which "sign in with ..." buttons work. If the lookup fails the sign-in
  // and app settings stay hidden (the password setup is unaffected) and the reason is shown.
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getMailOAuthApps()
      .then((loaded) => { if (!cancelled) { setApps(loaded); setAppsError(null) } })
      .catch((err: unknown) => { if (!cancelled) { setApps(null); setAppsError(extractErrorMessage(err, translateNow('oauthApp.loadFailed'))) } })
    return () => { cancelled = true }
  }, [apiClient])

  const saveOAuthApp = useCallback(async (provider: MailOAuthProviderId, clientId: string, clientSecret: string | undefined) => {
    if (!apiClient) return
    setApps(await apiClient.setMailOAuthApp(provider, clientId, clientSecret))
  }, [apiClient])

  // A new account signs in into the chosen own vault; a re-sign-in keeps the account's vault.
  const signInVaultId = ownVaults.some((v) => v.id === signInVaultChoice) ? signInVaultChoice : defaultVaultId

  const handleOAuthSignIn = useCallback(async (provider: MailOAuthProviderId, targetVaultId: string, reauthConfigId?: string) => {
    if (!targetVaultId || !apiClient) return
    setSigningIn(true)
    setError(null)
    try {
      const { authUrl } = await apiClient.startMailOAuth(provider, targetVaultId, reauthConfigId)
      if (!isHttpUrl(authUrl)) throw new Error('Invalid sign-in address')
      window.location.assign(authUrl)
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('mailOAuth.startFailed')))
      setSigningIn(false)
    }
  }, [apiClient])

  const handleToggleEnabled = useCallback(async (config: MailImportConfigInfo) => {
    if (!apiClient) return
    const nextEnabled = !config.enabled
    setConfigs((prev) => prev.map((c) => (c.id === config.id ? { ...c, enabled: nextEnabled } : c)))
    try {
      await apiClient.updateMailImportConfig(config.id, { enabled: nextEnabled })
    } catch (err) {
      setConfigs((prev) => prev.map((c) => (c.id === config.id ? { ...c, enabled: config.enabled } : c)))
      setError(extractErrorMessage(err, translateNow('settingsUi.accountUpdateFailed')))
    }
  }, [apiClient])

  const handleImportNow = useCallback(async (config: MailImportConfigInfo) => {
    if (!apiClient) return
    setImportingId(config.id)
    setError(null)
    try {
      const outcome = await apiClient.triggerMailImportNow(config.id)
      const status = await apiClient.getMailImportStatus(config.id)
      setStatuses((prev) => ({ ...prev, [config.id]: status }))
      if (outcome.result === 'error') {
        setError(outcome.error ?? translateNow('settingsUi.importFailedMail'))
      }
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.importFailedMail')))
    } finally {
      setImportingId(null)
    }
  }, [apiClient])

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleting || !apiClient) return
    const target = deleting
    setDeleting(null)
    try {
      await apiClient.deleteMailImportConfig(target.id)
      await load()
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.accountRemoveFailed')))
    }
  }, [deleting, apiClient, load])

  const openCreateForm = useCallback(() => {
    setEditingId(null)
    setForm({ ...EMPTY_FORM, vaultId: defaultVaultId })
    setFormError(null)
    setMailboxTreeOpen(false)
    setMailboxTree(null)
    setFormOpen(true)
  }, [defaultVaultId])

  const openEditForm = useCallback((config: MailImportConfigInfo) => {
    setEditingId(config.id)
    setForm({
      vaultId: config.vaultId,
      name: config.name,
      host: config.host,
      port: String(config.port),
      secure: config.secure,
      username: config.username,
      password: '',
      mailbox: config.mailbox,
      targetFolder: config.targetFolder,
      intervalMinutes: String(config.intervalMinutes),
      enabled: config.enabled,
    })
    setFormError(null)
    setMailboxTreeOpen(false)
    setMailboxTree(null)
    setFormOpen(true)
  }, [])

  const closeForm = useCallback(() => {
    setFormOpen(false)
    setEditingId(null)
    setMailboxTreeOpen(false)
  }, [])

  // Only available while editing an already-saved config: browsing the
  // folder tree needs a stored password, which a not-yet-created config
  // doesn't have yet.
  const handleBrowseMailboxes = useCallback(async () => {
    if (!apiClient || editingId === null) return
    setMailboxTreeOpen((open) => !open)
    if (mailboxTree !== null) return // already loaded — just toggle visibility
    setMailboxTreeLoading(true)
    setMailboxTreeError(null)
    try {
      const { tree } = await apiClient.getMailImportMailboxTree(editingId)
      setMailboxTree(tree)
    } catch (err) {
      setMailboxTreeError(extractErrorMessage(err, translateNow('settingsUi.foldersLoadFailed')))
    } finally {
      setMailboxTreeLoading(false)
    }
  }, [apiClient, editingId, mailboxTree])

  const handleSelectMailbox = useCallback((path: string) => {
    setForm((f) => ({ ...f, mailbox: path }))
    setMailboxTreeOpen(false)
  }, [])

  const handleFormSubmit = useCallback(async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!apiClient) return
    if (!form.vaultId) {
      setFormError(translateNow('settingsUi.mailNeedsOwnVault'))
      return
    }

    const port = Number.parseInt(form.port, 10)
    const intervalMinutes = Number.parseInt(form.intervalMinutes, 10)
    if (!form.name.trim() || !form.host.trim() || !form.username.trim()) {
      setFormError(translateNow('settingsUi.nameHostUserRequired'))
      return
    }
    if (!Number.isFinite(port) || port < 1 || port > 65535) {
      setFormError(translateNow('settingsUi.portRange'))
      return
    }
    if (!Number.isFinite(intervalMinutes) || intervalMinutes < 1) {
      setFormError(translateNow('settingsUi.intervalMin1'))
      return
    }
    if (editingId === null && form.password.trim() === '') {
      setFormError(translateNow('settingsUi.passwordRequired'))
      return
    }
    // The server refuses to keep the stored password for a different server or
    // sign-in (it would otherwise be sent there), so ask for it up front.
    const stored = editingId === null ? undefined : configs.find((c) => c.id === editingId)
    if (stored && stored.authKind !== 'oauth' && form.password.trim() === ''
      && (form.host.trim() !== stored.host || port !== stored.port || form.secure !== stored.secure || form.username.trim() !== stored.username)) {
      setFormError(translateNow('settingsUi.passwordReenter'))
      return
    }

    setFormSaving(true)
    setFormError(null)
    try {
      if (editingId === null) {
        await apiClient.createMailImportConfig({
          vaultId: form.vaultId,
          name: form.name.trim(),
          host: form.host.trim(),
          port,
          secure: form.secure,
          username: form.username.trim(),
          password: form.password,
          mailbox: form.mailbox.trim() || 'INBOX',
          targetFolder: form.targetFolder.trim(),
          intervalMinutes,
          enabled: form.enabled,
        })
      } else {
        const isOAuth = configs.find((c) => c.id === editingId)?.authKind === 'oauth'
        await apiClient.updateMailImportConfig(editingId, {
          vaultId: form.vaultId,
          name: form.name.trim(),
          ...(!isOAuth && {
            host: form.host.trim(),
            port,
            secure: form.secure,
            username: form.username.trim(),
            ...(form.password.trim() !== '' && { password: form.password }),
          }),
          mailbox: form.mailbox.trim() || 'INBOX',
          targetFolder: form.targetFolder.trim(),
          intervalMinutes,
          enabled: form.enabled,
        })
      }
      setFormOpen(false)
      setEditingId(null)
      await load()
    } catch (err) {
      setFormError(extractErrorMessage(err, translateNow('settingsUi.accountSaveFailed')))
    } finally {
      setFormSaving(false)
    }
  }, [apiClient, form, editingId, configs, load])

  const editingOAuth = editingId !== null && configs.find((c) => c.id === editingId)?.authKind === 'oauth'

  return (
    <div className="appearance-section">
      {error && <p className="st-message st-message--error" role="alert">{error}</p>}
      {appsError && <p className="st-message st-message--error" role="alert">{appsError}</p>}

      <SettingSection title={t('settingsUi.mailboxes')} description={t('settingsUi.mailboxesDesc')}>
        <div className="st-actions">
          <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent('slatebase:open-mail'))}>
            {t('mailView.openFromSettings')}
          </Button>
        </div>

        {loading && <p className="st-field__hint">{t('settingsUi.loadingShort')}</p>}

        {!loading && configs.length === 0 && (
          <p className="st-field__hint">{t('settingsUi.noMailboxes')}</p>
        )}

        {ownVaults.length === 0 && <p className="st-field__hint">{t('settingsUi.mailNeedsOwnVault')}</p>}

        {!formOpen && apps !== null && ownVaults.length > 0 && (
          <div className="st-field">
            <label htmlFor="mail-oauth-target-vault" className="st-field__label">{t('settingsUi.mailTargetVaultLabel')}</label>
            <select id="mail-oauth-target-vault" className="st-input" value={signInVaultId} onChange={(e) => setSignInVaultChoice(e.target.value)} disabled={signingIn}>
              {ownVaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
        )}

        {!formOpen && apps !== null && (
          <div className="st-actions" role="group" aria-label={t('mailOAuth.signInHint')}>
            <span className="st-field__hint">{t('mailOAuth.signInHint')}</span>
            {apps.providers.map((app) => (
              <Button
                key={app.provider}
                variant="secondary"
                disabled={signingIn || !app.configured || !signInVaultId}
                aria-describedby={app.configured ? undefined : 'mail-oauth-signin-hint'}
                onClick={() => void handleOAuthSignIn(app.provider, signInVaultId)}
              >
                {signingIn ? t('mailOAuth.redirecting') : t(app.provider === 'google' ? 'mailOAuth.signInGoogle' : 'mailOAuth.signInMicrosoft')}
              </Button>
            ))}
            {apps.providers.some((app) => !app.configured) && <span id="mail-oauth-signin-hint" className="st-field__hint">{t('oauthApp.signInNeedsApp')}</span>}
          </div>
        )}

        {!formOpen && (
          <div className="st-actions">
            {apps !== null && <span className="st-field__hint">{t('mailOAuth.orPassword')}</span>}
            <Button variant="secondary" onClick={openCreateForm} disabled={ownVaults.length === 0}>
              <Plus size={14} aria-hidden="true" /> {t('settingsUi.addMailbox')}
            </Button>
          </div>
        )}
      </SettingSection>

      {!loading && configs.map((config) => {
        const status = statuses[config.id]
        return (
          <SettingSection key={config.id} title={config.name}>
            <SettingRow label={t('settingsUi.enableNamed', { name: config.name })} htmlFor={`mail-import-enabled-${config.id}`}>
              <input
                id={`mail-import-enabled-${config.id}`}
                type="checkbox"
                checked={config.enabled}
                onChange={() => void handleToggleEnabled(config)}
              />
            </SettingRow>

            <span className="sync-section__detail">
              {config.authKind === 'oauth'
                ? `${config.username} (${config.mailbox})`
                : `${config.username}@${config.host}:${config.port} (${config.mailbox})`}
            </span>
            {config.authKind === 'oauth' && config.provider && (
              <span className="sync-section__detail">
                {t('mailOAuth.oauthAccount', { provider: t(config.provider === 'google' ? 'mailOAuth.providerGoogle' : 'mailOAuth.providerMicrosoft') })}
              </span>
            )}
            {config.needsReauth && config.provider && (
              <p className="st-message st-message--error" role="alert">
                {t('mailOAuth.reauthHint')}{' '}
                <Button size="sm" onClick={() => void handleOAuthSignIn(config.provider!, config.vaultId, config.id)} disabled={signingIn}>
                  {t('mailOAuth.reauth')}
                </Button>
              </p>
            )}

            <div className="sync-section__meta">
              <span>{config.secure ? t('settingsUi.tls') : t('settingsUi.noTls')}</span>
              <span>{t('settingsUi.mailTargetVault', { vault: vaultName(config.vaultId) })}</span>
              <span>{t('settingsUi.target', { folder: config.targetFolder || t('settingsUi.vaultRoot') })}</span>
              <span>{t('settingsUi.everyMin', { n: config.intervalMinutes })}</span>
            </div>

            <div className="sync-section__status">
              <span className={`sync-status-badge ${resultBadgeClass(status?.lastResult ?? null)}`}>
                {resultLabel(status?.lastResult ?? null)}
              </span>
              <span>{formatLastRun(status?.lastRunAt ?? null)}</span>
              {status && status.lastRunAt && (
                status.lastFoundCount === 0
                  ? <span>{t('settingsUi.noNewMails')}</span>
                  : <span>{t('settingsUi.mailsImported', { imported: status.lastImportedCount, found: status.lastFoundCount })}</span>
              )}
            </div>

            {status?.lastResult === 'error' && status.lastError && (
              <p className="st-message st-message--error">{status.lastError}</p>
            )}

            <div className="st-actions">
              <Button size="sm" onClick={() => void handleImportNow(config)} disabled={importingId === config.id}>
                <RefreshCw size={14} aria-hidden="true" /> {importingId === config.id ? t('settingsUi.importing') : t('settingsUi.importNow')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => openEditForm(config)}>
                <Pencil size={14} aria-hidden="true" /> {t('settingsUi.edit')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(config)}>
                <Trash2 size={14} aria-hidden="true" /> {t('settingsUi.remove')}
              </Button>
            </div>
          </SettingSection>
        )
      })}

      {formOpen && (
        <form className="appearance-section" onSubmit={(e) => void handleFormSubmit(e)}>
          {formError && <p className="st-message st-message--error" role="alert">{formError}</p>}

          <SettingSection title={editingId === null ? t('settingsUi.addMailbox') : t('settingsUi.edit')}>
            <div className="st-form">
              <div className="st-field">
                <label htmlFor="mail-import-form-name" className="st-field__label">{t('settingsUi.name')}</label>
                <input
                  id="mail-import-form-name"
                  type="text"
                  className="st-input"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('settingsUi.namePhMail')}
                  disabled={formSaving}
                />
              </div>

              <div className="st-field">
                <label htmlFor="mail-import-form-vault" className="st-field__label">{t('settingsUi.mailTargetVaultLabel')}</label>
                <select
                  id="mail-import-form-vault"
                  className="st-input"
                  value={form.vaultId}
                  onChange={(e) => setForm((f) => ({ ...f, vaultId: e.target.value }))}
                  disabled={formSaving}
                >
                  {!ownVaults.some((v) => v.id === form.vaultId) && form.vaultId !== '' && (
                    <option value={form.vaultId}>{vaultName(form.vaultId)}</option>
                  )}
                  {ownVaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
                <p className="st-field__hint">{t('settingsUi.mailTargetVaultHint')}</p>
              </div>

              {editingOAuth ? (
                <p className="st-field__hint">{t('mailOAuth.serverFixed')}</p>
              ) : (
                <>
                  <div className="st-field">
                    <label htmlFor="mail-import-form-host" className="st-field__label">{t('settingsUi.host')}</label>
                    <input
                      id="mail-import-form-host"
                      type="text"
                      className="st-input"
                      value={form.host}
                      onChange={(e) => setForm((f) => ({ ...f, host: e.target.value }))}
                      placeholder="imap.example.com"
                      disabled={formSaving}
                    />
                  </div>

                  <div className="st-field">
                    <label htmlFor="mail-import-form-username" className="st-field__label">{t('settingsUi.username')}</label>
                    <input
                      id="mail-import-form-username"
                      type="text"
                      className="st-input"
                      value={form.username}
                      onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                      autoComplete="off"
                      disabled={formSaving}
                    />
                  </div>

                  <div className="st-field">
                    <label htmlFor="mail-import-form-password" className="st-field__label">{t('settingsUi.password')}</label>
                    <PasswordInput
                      id="mail-import-form-password"
                      className="st-input"
                      value={form.password}
                      onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                      autoComplete="off"
                      disabled={formSaving}
                    />
                    <p className="st-field__hint">
                      {editingId !== null
                        ? t('settingsUi.passwordKeep')
                        : t('settingsUi.credEncrypted')}
                    </p>
                  </div>
                </>
              )}
            </div>
          </SettingSection>

          <SettingSection title={t('settingsUi.advancedOptions')} collapsible defaultOpen={false}>
            <div className="st-form">
              {!editingOAuth && (
                <>
                  <div className="st-field">
                    <label htmlFor="mail-import-form-port" className="st-field__label">{t('settingsUi.port')}</label>
                    <input
                      id="mail-import-form-port"
                      type="number"
                      min={1}
                      max={65535}
                      className="st-input st-input--short"
                      value={form.port}
                      onChange={(e) => setForm((f) => ({ ...f, port: e.target.value }))}
                      disabled={formSaving}
                    />
                  </div>

                  <SettingRow label={t('settingsUi.useTls')} htmlFor="mail-import-form-secure">
                    <input
                      id="mail-import-form-secure"
                      type="checkbox"
                      checked={form.secure}
                      onChange={(e) => setForm((f) => ({ ...f, secure: e.target.checked }))}
                      disabled={formSaving}
                    />
                  </SettingRow>
                </>
              )}

              <div className="st-field">
                <label htmlFor="mail-import-form-mailbox" className="st-field__label">{t('settingsUi.imapFolder')}</label>
                <div className="st-actions">
                  <input
                    id="mail-import-form-mailbox"
                    type="text"
                    className="st-input"
                    value={form.mailbox}
                    onChange={(e) => setForm((f) => ({ ...f, mailbox: e.target.value }))}
                    placeholder="INBOX"
                    disabled={formSaving}
                  />
                  {editingId !== null && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => void handleBrowseMailboxes()} disabled={formSaving}>
                      <FolderTree size={14} aria-hidden="true" /> {t('settingsUi.browse')}
                    </Button>
                  )}
                </div>
                {editingId === null && (
                  <p className="st-field__hint">{t('settingsUi.browseAfterSave')}</p>
                )}
              </div>

              {mailboxTreeOpen && (
                <div className="mailbox-tree">
                  {mailboxTreeLoading && <p className="st-field__hint">{t('settingsUi.foldersLoading')}</p>}
                  {mailboxTreeError && <p className="st-message st-message--error" role="alert">{mailboxTreeError}</p>}
                  {!mailboxTreeLoading && !mailboxTreeError && mailboxTree && (
                    mailboxTree.length === 0
                      ? <p className="st-field__hint">{t('settingsUi.noFolders')}</p>
                      : <MailboxTreeList nodes={mailboxTree} onSelect={handleSelectMailbox} />
                  )}
                </div>
              )}

              <div className="st-field">
                <label htmlFor="mail-import-form-target" className="st-field__label">{t('settingsUi.targetFolder')}</label>
                <p className="st-field__hint">{t('settingsUi.targetHint1')} <code>attachments</code>{' '}{t('settingsUi.targetHint2')}</p>
                <input
                  id="mail-import-form-target"
                  type="text"
                  className="st-input"
                  value={form.targetFolder}
                  onChange={(e) => setForm((f) => ({ ...f, targetFolder: e.target.value }))}
                  placeholder="Mail"
                  disabled={formSaving}
                />
              </div>

              <div className="st-field">
                <label htmlFor="mail-import-form-interval" className="st-field__label">{t('settingsUi.intervalMinutes')}</label>
                <input
                  id="mail-import-form-interval"
                  type="number"
                  min={1}
                  max={1440}
                  className="st-input st-input--short"
                  value={form.intervalMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, intervalMinutes: e.target.value }))}
                  disabled={formSaving}
                />
              </div>

              <SettingRow label={t('settingsUi.enabled')} htmlFor="mail-import-form-enabled">
                <input
                  id="mail-import-form-enabled"
                  type="checkbox"
                  checked={form.enabled}
                  onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                  disabled={formSaving}
                />
              </SettingRow>
            </div>
          </SettingSection>

          <div className="st-actions">
            <Button type="submit" variant="primary" disabled={formSaving}>
              {formSaving ? t('settingsUi.saving') : t('settingsUi.save')}
            </Button>
            <Button type="button" variant="ghost" onClick={closeForm} disabled={formSaving}>
              {t('settingsUi.cancel')}
            </Button>
          </div>
        </form>
      )}


      {apps !== null && (
        <SettingSection title={t('oauthApp.sectionTitle')}>
          <OAuthAppSettings
            idPrefix="mail-oauth"
            providerLabels={{ google: t('mailOAuth.providerGoogle'), microsoft: t('mailOAuth.providerMicrosoft') }}
            apps={apps.providers}
            redirectUri={apps.redirectUri}
            onSave={saveOAuthApp}
          />
        </SettingSection>
      )}

      <ConfirmModal
        open={deleting !== null}
        title={t('settingsUi.removeMailboxTitle')}
        message={deleting ? t('settingsUi.removeMailboxMessage', { name: deleting.name }) : ''}
        confirmLabel={t('settingsUi.remove')}
        variant="danger"
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
