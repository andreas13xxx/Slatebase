/**
 * GitSyncSection — Settings section for per-vault git-sync configuration.
 * Lets the vault owner configure the shared local branch and manage one or
 * more git remotes (native `git`-based sync, run server-side).
 *
 * @module components/settings/GitSyncSection
 */
import { useTranslation, translateNow } from '../../i18n'
import { useState, useEffect, useCallback, type FormEvent } from 'react'
import { RefreshCw, Pencil, Trash2, Plus, KeyRound, Copy } from 'lucide-react'
import { useAppContext } from '../../state'
import type { GitSyncRemoteInfo, GitSyncRemoteStatusInfo, GitAuthMethod } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { ConfirmModal } from '../ConfirmModal'
import { PasswordInput } from '../PasswordInput'
import { SettingSection, SettingRow, Button } from './ui'
import { formatLastRun, resultLabel, resultBadgeClass } from './syncStatusFormat'
import './SyncSection.css'
import { clipboardFailure } from '../../utils/reportFailure'

interface RemoteFormState {
  name: string
  remoteUrl: string
  authMethod: GitAuthMethod
  credential: string
  intervalMinutes: string
  enabled: boolean
}

const EMPTY_FORM: RemoteFormState = {
  name: '',
  remoteUrl: '',
  authMethod: 'https-token',
  credential: '',
  intervalMinutes: '15',
  enabled: true,
}

// Mirrors the backend check in `backend/src/git-sync/validation.ts`: a key
// with only its base64 body pasted (no framing) fails server-side with an
// opaque "error in libcrypto: unsupported" — catch it here for immediate feedback.
function looksLikeFramedPrivateKey(value: string): boolean {
  return /-----BEGIN [A-Z0-9 ]+PRIVATE KEY-----/.test(value) && /-----END [A-Z0-9 ]+PRIVATE KEY-----/.test(value)
}

export function GitSyncSection() {
  const { t } = useTranslation()
  const { state, apiClient } = useAppContext()
  const vaultId = state.selectedVaultId

  const [branch, setBranch] = useState('main')
  const [branchInput, setBranchInput] = useState('main')
  const [remotes, setRemotes] = useState<GitSyncRemoteInfo[]>([])
  const [statuses, setStatuses] = useState<Record<string, GitSyncRemoteStatusInfo>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [savingBranch, setSavingBranch] = useState(false)
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<GitSyncRemoteInfo | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<RemoteFormState>(EMPTY_FORM)
  const [formError, setFormError] = useState<string | null>(null)
  const [formSaving, setFormSaving] = useState(false)
  const [generatingKey, setGeneratingKey] = useState(false)
  // The public key belonging to whatever is currently in `form.credential` — either
  // the remote's already-stored key (shown while the field is left empty during
  // edit) or a freshly generated one. Cleared whenever the credential is hand-edited,
  // since it would otherwise show a public key that doesn't match what gets saved.
  const [displayedPublicKey, setDisplayedPublicKey] = useState<string | null>(null)
  const [publicKeyCopied, setPublicKeyCopied] = useState(false)

  // Pure fetch (no state writes) so it can be called both from the mount
  // effect (via a cancellable .then/.catch/.finally chain, since setting
  // state directly and synchronously inside an effect body triggers
  // cascading renders) and from event handlers that want a fresh reload.
  const fetchData = useCallback(async () => {
    if (!vaultId || !apiClient) throw new Error('No vault selected')
    const data = await apiClient.getGitSyncData(vaultId)
    const statusEntries = await Promise.all(
      data.remotes.map((remote) => apiClient.getGitSyncStatus(vaultId, remote.id)),
    )
    return { data, statuses: Object.fromEntries(statusEntries.map((s) => [s.remoteId, s])) }
  }, [vaultId, apiClient])

  const applyLoaded = useCallback((result: Awaited<ReturnType<typeof fetchData>>) => {
    setBranch(result.data.branch)
    setBranchInput(result.data.branch)
    setRemotes(result.data.remotes)
    setStatuses(result.statuses)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      applyLoaded(await fetchData())
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.gitLoadFailed')))
    } finally {
      setLoading(false)
    }
  }, [fetchData, applyLoaded])

  useEffect(() => {
    if (!vaultId || !apiClient) return
    let cancelled = false
    fetchData()
      .then((result) => { if (!cancelled) { applyLoaded(result); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('settingsUi.gitLoadFailed'))) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [vaultId, apiClient, fetchData, applyLoaded])

  const handleSaveBranch = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setSavingBranch(true)
    setError(null)
    try {
      const result = await apiClient.setGitSyncBranch(vaultId, branchInput.trim())
      setBranch(result.branch)
      setBranchInput(result.branch)
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.branchSaveFailed')))
    } finally {
      setSavingBranch(false)
    }
  }, [vaultId, apiClient, branchInput])

  const handleToggleEnabled = useCallback(async (remote: GitSyncRemoteInfo) => {
    if (!vaultId || !apiClient) return
    const nextEnabled = !remote.enabled
    setRemotes((prev) => prev.map((r) => (r.id === remote.id ? { ...r, enabled: nextEnabled } : r)))
    try {
      await apiClient.updateGitSyncRemote(vaultId, remote.id, { enabled: nextEnabled })
    } catch (err) {
      setRemotes((prev) => prev.map((r) => (r.id === remote.id ? { ...r, enabled: remote.enabled } : r)))
      setError(extractErrorMessage(err, translateNow('settingsUi.remoteUpdateFailed')))
    }
  }, [vaultId, apiClient])

  const handleSyncNow = useCallback(async (remote: GitSyncRemoteInfo) => {
    if (!vaultId || !apiClient) return
    setSyncingId(remote.id)
    setError(null)
    try {
      const outcome = await apiClient.triggerGitSyncNow(vaultId, remote.id)
      const status = await apiClient.getGitSyncStatus(vaultId, remote.id)
      setStatuses((prev) => ({ ...prev, [remote.id]: status }))
      if (outcome.result === 'error') {
        setError(outcome.error ?? translateNow('settingsUi.syncFailed'))
      }
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.syncFailed')))
    } finally {
      setSyncingId(null)
    }
  }, [vaultId, apiClient])

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleting || !vaultId || !apiClient) return
    const target = deleting
    setDeleting(null)
    try {
      await apiClient.deleteGitSyncRemote(vaultId, target.id)
      await load()
    } catch (err) {
      setError(extractErrorMessage(err, translateNow('settingsUi.remoteRemoveFailed')))
    }
  }, [deleting, vaultId, apiClient, load])

  const openCreateForm = useCallback(() => {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setFormError(null)
    setDisplayedPublicKey(null)
    setFormOpen(true)
  }, [])

  const openEditForm = useCallback((remote: GitSyncRemoteInfo) => {
    setEditingId(remote.id)
    setForm({
      name: remote.name,
      remoteUrl: remote.remoteUrl,
      authMethod: remote.authMethod,
      credential: '',
      intervalMinutes: String(remote.intervalMinutes),
      enabled: remote.enabled,
    })
    setFormError(null)
    setDisplayedPublicKey(remote.authMethod === 'ssh-key' ? (remote.publicKey ?? null) : null)
    setFormOpen(true)
  }, [])

  const closeForm = useCallback(() => {
    setFormOpen(false)
    setEditingId(null)
  }, [])

  const handleCredentialChange = useCallback((value: string) => {
    setForm((f) => ({ ...f, credential: value }))
    setDisplayedPublicKey(null) // the shown key no longer matches the hand-edited credential
  }, [])

  const handleGenerateKey = useCallback(async () => {
    if (!vaultId || !apiClient) return
    setGeneratingKey(true)
    setFormError(null)
    try {
      const { privateKey, publicKey } = await apiClient.generateGitSyncSshKey(vaultId)
      setForm((f) => ({ ...f, credential: privateKey }))
      setDisplayedPublicKey(publicKey)
    } catch (err) {
      setFormError(extractErrorMessage(err, translateNow('settingsUi.keygenFailed')))
    } finally {
      setGeneratingKey(false)
    }
  }, [vaultId, apiClient])

  const handleCopyPublicKey = useCallback(async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setPublicKeyCopied(true)
      setTimeout(() => setPublicKeyCopied(false), 2000)
    } catch (err) {
      // The value stays visible in the box, so it can still be selected by hand.
      clipboardFailure(err)
    }
  }, [])

  const handleFormSubmit = useCallback(async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!vaultId || !apiClient) return

    const intervalMinutes = Number.parseInt(form.intervalMinutes, 10)
    if (!form.name.trim() || !form.remoteUrl.trim()) {
      setFormError(translateNow('settingsUi.nameUrlRequired'))
      return
    }
    if (!Number.isFinite(intervalMinutes) || intervalMinutes < 1) {
      setFormError(translateNow('settingsUi.intervalMin1'))
      return
    }
    if (editingId === null && form.credential.trim() === '') {
      setFormError(form.authMethod === 'https-token' ? 'Personal Access Token ist erforderlich' : 'Privater SSH-Schlüssel ist erforderlich')
      return
    }
    // The server refuses to keep the stored credential for another auth method
    // or another URL (it would otherwise be used there).
    const stored = editingId === null ? undefined : remotes.find((r) => r.id === editingId)
    if (stored && form.credential.trim() === ''
      && (form.authMethod !== stored.authMethod || form.remoteUrl.trim() !== stored.remoteUrl)) {
      setFormError(translateNow('settingsUi.credReenter'))
      return
    }
    if (form.authMethod === 'ssh-key' && form.credential.trim() !== '' && !looksLikeFramedPrivateKey(form.credential)) {
      setFormError(translateNow('settingsUi.sshKeyFormat'))
      return
    }

    setFormSaving(true)
    setFormError(null)
    try {
      if (editingId === null) {
        await apiClient.createGitSyncRemote(vaultId, {
          name: form.name.trim(),
          remoteUrl: form.remoteUrl.trim(),
          authMethod: form.authMethod,
          credential: form.credential,
          intervalMinutes,
          enabled: form.enabled,
        })
      } else {
        await apiClient.updateGitSyncRemote(vaultId, editingId, {
          name: form.name.trim(),
          remoteUrl: form.remoteUrl.trim(),
          authMethod: form.authMethod,
          ...(form.credential.trim() !== '' && { credential: form.credential }),
          intervalMinutes,
          enabled: form.enabled,
        })
      }
      setFormOpen(false)
      setEditingId(null)
      await load()
    } catch (err) {
      setFormError(extractErrorMessage(err, translateNow('settingsUi.remoteSaveFailed')))
    } finally {
      setFormSaving(false)
    }
  }, [vaultId, apiClient, form, editingId, remotes, load])

  if (!vaultId) return null

  return (
    <div className="appearance-section">
      {error && <p className="st-message st-message--error" role="alert">{error}</p>}

      <SettingSection
        title={t('settingsUi.branch')}
        description={t('settingsUi.branchDesc')}
      >
        <div className="st-field">
          <label htmlFor="git-sync-branch" className="st-field__label">{t('settingsUi.branch')}</label>
          <input
            id="git-sync-branch"
            type="text"
            className="st-input"
            value={branchInput}
            onChange={(e) => setBranchInput(e.target.value)}
            disabled={loading || savingBranch}
          />
        </div>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleSaveBranch()} disabled={savingBranch || branchInput.trim() === branch || branchInput.trim() === ''}>
            {savingBranch ? t('settingsUi.saving') : t('settingsUi.save')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('settingsUi.remotes')} description={t('settingsUi.remotesDesc')}>
        {loading && <p className="st-field__hint">{t('settingsUi.loadingShort')}</p>}

        {!loading && remotes.length === 0 && (
          <p className="st-field__hint">{t('settingsUi.noRemotes')}</p>
        )}

        {!formOpen && (
          <div className="st-actions">
            <Button variant="secondary" onClick={openCreateForm}>
              <Plus size={14} aria-hidden="true" /> {t('settingsUi.addRemote')}
            </Button>
          </div>
        )}
      </SettingSection>

      {!loading && remotes.map((remote) => {
        const status = statuses[remote.id]
        return (
          <SettingSection key={remote.id} title={remote.name}>
            <SettingRow label={t('settingsUi.enableNamed', { name: remote.name })} htmlFor={`git-sync-enabled-${remote.id}`}>
              <input
                id={`git-sync-enabled-${remote.id}`}
                type="checkbox"
                checked={remote.enabled}
                onChange={() => void handleToggleEnabled(remote)}
              />
            </SettingRow>

            <span className="sync-section__detail">{remote.remoteUrl}</span>

            <div className="sync-section__meta">
              <span>{remote.authMethod === 'https-token' ? t('settingsUi.httpsToken') : t('settingsUi.sshKey')}</span>
              <span>{t('settingsUi.everyMin', { n: remote.intervalMinutes })}</span>
            </div>

            {remote.authMethod === 'ssh-key' && remote.publicKey && (() => {
              const publicKey = remote.publicKey
              return (
                <div className="sync-section__publickey">
                  <code>{publicKey}</code>
                  <Button type="button" variant="ghost" size="sm" onClick={() => void handleCopyPublicKey(publicKey)}>
                    <Copy size={12} aria-hidden="true" /> {t('settingsUi.copy')}
                  </Button>
                </div>
              )
            })()}

            <div className="sync-section__status">
              <span className={`sync-status-badge ${resultBadgeClass(status?.lastResult ?? null)}`}>
                {resultLabel(status?.lastResult ?? null)}
              </span>
              <span>{formatLastRun(status?.lastRunAt ?? null)}</span>
              {status?.lastResult === 'success' && (status.lastPulledFiles !== null || status.lastPushedFiles !== null) && (
                <span>{t('settingsUi.filesPulledPushed', { pulled: status.lastPulledFiles ?? 0, pushed: status.lastPushedFiles ?? 0 })}</span>
              )}
            </div>

            {status?.lastResult === 'conflict' && status.conflictFiles.length > 0 && (
              <p className="st-message st-message--error">
                {t('settingsUi.conflictIn', { files: status.conflictFiles.join(', ') })}
              </p>
            )}
            {status?.lastResult === 'error' && status.lastError && (
              <p className="st-message st-message--error">{status.lastError}</p>
            )}

            <div className="st-actions">
              <Button size="sm" onClick={() => void handleSyncNow(remote)} disabled={syncingId === remote.id}>
                <RefreshCw size={14} aria-hidden="true" /> {syncingId === remote.id ? t('settingsUi.syncing') : t('settingsUi.syncNow')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => openEditForm(remote)}>
                <Pencil size={14} aria-hidden="true" /> {t('settingsUi.edit')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleting(remote)}>
                <Trash2 size={14} aria-hidden="true" /> {t('settingsUi.remove')}
              </Button>
            </div>
          </SettingSection>
        )
      })}

      {formOpen && (
        <form className="appearance-section" onSubmit={(e) => void handleFormSubmit(e)}>
          {formError && <p className="st-message st-message--error" role="alert">{formError}</p>}

          <SettingSection title={editingId === null ? t('settingsUi.addRemote') : t('settingsUi.edit')}>
            <div className="st-form">
              <div className="st-field">
                <label htmlFor="git-sync-form-name" className="st-field__label">{t('settingsUi.name')}</label>
                <input
                  id="git-sync-form-name"
                  type="text"
                  className="st-input"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder={t('settingsUi.namePhGit')}
                  disabled={formSaving}
                />
              </div>

              <div className="st-field">
                <label htmlFor="git-sync-form-url" className="st-field__label">{t('settingsUi.remoteUrl')}</label>
                <input
                  id="git-sync-form-url"
                  type="text"
                  className="st-input"
                  value={form.remoteUrl}
                  onChange={(e) => setForm((f) => ({ ...f, remoteUrl: e.target.value }))}
                  placeholder="https://github.com/user/repo.git"
                  disabled={formSaving}
                />
              </div>

              <div className="st-field">
                <label htmlFor="git-sync-form-auth" className="st-field__label">{t('settingsUi.authMethod')}</label>
                <select
                  id="git-sync-form-auth"
                  className="st-select"
                  value={form.authMethod}
                  onChange={(e) => {
                    setForm((f) => ({ ...f, authMethod: e.target.value as GitAuthMethod, credential: '' }))
                    setDisplayedPublicKey(null)
                  }}
                  disabled={formSaving}
                >
                  <option value="https-token">{t('settingsUi.httpsToken')}</option>
                  <option value="ssh-key">{t('settingsUi.sshKey')}</option>
                </select>
              </div>

              <div className="st-field">
                <label htmlFor="git-sync-form-credential" className="st-field__label">
                  {form.authMethod === 'https-token' ? t('settingsUi.personalToken') : t('settingsUi.privateSshKey')}
                </label>
                <p className="st-field__hint">
                  {editingId !== null
                    ? t('settingsUi.credKeep')
                    : form.authMethod === 'https-token'
                      ? t('settingsUi.credEncrypted')
                      : t('settingsUi.credSshHint')}
                </p>
                {form.authMethod === 'https-token' ? (
                  <PasswordInput
                    id="git-sync-form-credential"
                    className="st-input"
                    value={form.credential}
                    onChange={(e) => setForm((f) => ({ ...f, credential: e.target.value }))}
                    disabled={formSaving}
                    autoComplete="off"
                  />
                ) : (
                  <>
                    <textarea
                      id="git-sync-form-credential"
                      className="st-textarea st-textarea--mono"
                      rows={6}
                      value={form.credential}
                      onChange={(e) => handleCredentialChange(e.target.value)}
                      disabled={formSaving || generatingKey}
                      placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                    />
                    <div className="st-actions">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleGenerateKey()}
                        disabled={formSaving || generatingKey}
                      >
                        <KeyRound size={14} aria-hidden="true" /> {generatingKey ? t('settingsUi.generating') : t('settingsUi.generateKey')}
                      </Button>
                    </div>
                    {displayedPublicKey && (
                      <div className="ssh-public-key-box">
                        <code className="ssh-public-key-box__value">{displayedPublicKey}</code>
                        <Button type="button" variant="ghost" size="sm" onClick={() => void handleCopyPublicKey(displayedPublicKey)}>
                          <Copy size={14} aria-hidden="true" /> {publicKeyCopied ? t('settingsUi.copied') : t('settingsUi.copy')}
                        </Button>
                      </div>
                    )}
                    <p className="st-field__hint">
                      {t('settingsUi.deployKeyHint')}
                    </p>
                  </>
                )}
              </div>
            </div>
          </SettingSection>

          <SettingSection title={t('settingsUi.advancedOptions')} collapsible defaultOpen={false}>
            <div className="st-form">
              <div className="st-field">
                <label htmlFor="git-sync-form-interval" className="st-field__label">{t('settingsUi.intervalMinutes')}</label>
                <input
                  id="git-sync-form-interval"
                  type="number"
                  min={1}
                  max={1440}
                  className="st-input st-input--short"
                  value={form.intervalMinutes}
                  onChange={(e) => setForm((f) => ({ ...f, intervalMinutes: e.target.value }))}
                  disabled={formSaving}
                />
              </div>

              <SettingRow label={t('settingsUi.enabled')} htmlFor="git-sync-form-enabled">
                <input
                  id="git-sync-form-enabled"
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


      <ConfirmModal
        open={deleting !== null}
        title={t('settingsUi.removeRemoteTitle')}
        message={deleting ? t('settingsUi.removeRemoteMessage', { name: deleting.name }) : ''}
        confirmLabel={t('settingsUi.remove')}
        variant="danger"
        onConfirm={() => void handleDeleteConfirm()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
