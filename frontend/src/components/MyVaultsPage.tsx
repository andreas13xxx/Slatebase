import { useState, useEffect, useCallback, useRef, lazy, Suspense, type FormEvent } from 'react'
import { useAppContext, loadVaults, deleteVault, exportVault } from '../state'
import { useTranslation } from '../i18n'
import type { IApiClient, UserSearchResult } from '../api'
import type { VaultInfo } from '../types'
import { Database, Eye, Pencil, Trash2, Users, RefreshCw, X, ArrowRightLeft, Download } from 'lucide-react'
import { ConfirmModal } from './ConfirmModal'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
import { PageLoadingFallback } from './PageLoadingFallback'
import { toastFailure, warnFailure } from '../utils/reportFailure'

// Only rendered inside a modal overlay when a vault delete hits active shares
// — code-split so the workflow's own bundle isn't paid for on every MyVaultsPage view.
const VaultDeletionWorkflow = lazy(() => import('./VaultDeletionWorkflow').then((m) => ({ default: m.VaultDeletionWorkflow })))

interface ShareInfo {
  userId: string
  username?: string
  displayName?: string
  permission: 'read' | 'write'
}

interface MyVaultsPageProps {
  apiClient: IApiClient
}

/** Debounce delay for user search. */
const SEARCH_DEBOUNCE_MS = 300

/**
 * Vault overview page for normal users.
 * Shows owned vaults with inline share management, transfer, delete,
 * and shared vaults with owner and permission info.
 */
export function MyVaultsPage({ apiClient }: MyVaultsPageProps) {
  const { state, dispatch } = useAppContext()
  const { t } = useTranslation()
  const [sharesMap, setSharesMap] = useState<Map<string, ShareInfo[]>>(new Map())
  const [expandedVault, setExpandedVault] = useState<string | null>(null)
  const [transferVault, setTransferVault] = useState<string | null>(null)
  const [vaultStats, setVaultStats] = useState<Map<string, { fileCount: number; sizeBytes: number }>>(new Map())
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; vault: VaultInfo | null }>({
    open: false, vault: null,
  })
  const [deletionWorkflow, setDeletionWorkflow] = useState<{ open: boolean; vaultId: string } | null>(null)

  const ownedVaults = state.vaults.filter((v) => v.permission === 'owner')
  const sharedVaults = state.vaults.filter((v) => v.permission === 'read' || v.permission === 'write')

  // Stable identity strings for dependency tracking (re-fire when vault list changes)
  const ownedVaultIds = ownedVaults.map((v) => v.id).join(',')
  const sharedVaultIds = sharedVaults.map((v) => v.id).join(',')

  /** Load shares for all owned vaults. */
  const loadAllShares = useCallback(async () => {
    if (ownedVaults.length === 0) { setSharesMap(new Map()); return }
    const map = new Map<string, ShareInfo[]>()

    await Promise.all(
      ownedVaults.map(async (vault) => {
        try {
          const res = await fetch(`/api/v1/vaults/${vault.id}/shares`)
          if (res.ok) {
            const data: ShareInfo[] = await res.json()
            map.set(vault.id, data)
          } else {
            warnFailure('shares', new Error(`HTTP ${res.status}`), `the shares of "${vault.name}" are not shown`)
          }
        } catch (err) { warnFailure('shares', err, `the shares of "${vault.name}" are not shown`) }
      }),
    )
    setSharesMap(map)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient, ownedVaultIds])

  /** Load file count and size for all vaults. */
  const loadStats = useCallback(async () => {
    const allVaults = [...ownedVaults, ...sharedVaults]
    if (allVaults.length === 0) { setVaultStats(new Map()); return }
    const stats = new Map<string, { fileCount: number; sizeBytes: number }>()

    await Promise.all(
      allVaults.map(async (vault) => {
        try {
          const tree = await apiClient.fetchVaultTree(vault.id)
          let fileCount = 0
          let sizeBytes = 0
          function countFiles(node: { type: string; size?: number; children?: typeof node[] }): void {
            if (node.type === 'file') { fileCount++; sizeBytes += node.size ?? 0 }
            node.children?.forEach(countFiles)
          }
          countFiles(tree)
          stats.set(vault.id, { fileCount, sizeBytes })
        } catch (err) { warnFailure('vault-stats', err, `no file count for "${vault.name}"`) }
      }),
    )
    setVaultStats(stats)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient, ownedVaultIds, sharedVaultIds])

  useEffect(() => { void loadAllShares() }, [loadAllShares]) // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => { void loadStats() }, [loadStats]) // eslint-disable-line react-hooks/set-state-in-effect

  async function handleDelete(vault: VaultInfo): Promise<void> {
    const shares = sharesMap.get(vault.id) ?? []
    if (shares.length > 0) {
      // Vault has shares — open the guided deletion workflow
      setDeletionWorkflow({ open: true, vaultId: vault.id })
    } else {
      // No shares — simple confirmation
      setDeleteConfirm({ open: true, vault })
    }
  }

  async function handleDeleteConfirmed(): Promise<void> {
    const vault = deleteConfirm.vault
    setDeleteConfirm({ open: false, vault: null })
    if (!vault) return
    await deleteVault(dispatch, apiClient, vault.id)
  }

  function handleDeletionWorkflowComplete(): void {
    setDeletionWorkflow(null)
    void loadVaults(dispatch, apiClient)
    void loadAllShares()
  }

  function handleRefresh(): void {
    void loadVaults(dispatch, apiClient)
  }

  async function handleRevokeShare(vaultId: string, userId: string): Promise<void> {
    const csrf = apiClient.getCsrfToken()
    const headers: Record<string, string> = {}
    if (csrf) headers['X-CSRF-Token'] = csrf
    try {
      const res = await fetch(`/api/v1/vaults/${vaultId}/shares/${userId}`, { method: 'DELETE', headers })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await loadAllShares()
    } catch (err) { toastFailure('shares', err) }
  }

  async function handleChangePermission(vaultId: string, userId: string, newPermission: 'read' | 'write'): Promise<void> {
    const csrf = apiClient.getCsrfToken()
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (csrf) headers['X-CSRF-Token'] = csrf
    try {
      const res = await fetch(`/api/v1/vaults/${vaultId}/shares/${userId}`, {
        method: 'PUT', headers, body: JSON.stringify({ permission: newPermission }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      await loadAllShares()
    } catch (err) { toastFailure('shares', err) }
  }

  async function handleTransfer(vaultId: string, newOwnerId: string): Promise<void> {
    const csrf = apiClient.getCsrfToken()
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (csrf) headers['X-CSRF-Token'] = csrf

    try {
      const res = await fetch(`/api/v1/vaults/${vaultId}/transfer`, {
        method: 'POST', headers, body: JSON.stringify({ newOwnerId }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({ message: t('myVaultsPage.genericError') }))
        throw new Error((body as { message?: string }).message ?? `HTTP ${res.status}`)
      }
      void loadVaults(dispatch, apiClient)
    } catch (err: unknown) {
      throw err instanceof Error ? err : new Error(String(err))
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('myVaultsPage.title')}</SettingsPageHeading>

      <div className="st-actions">
        <Button variant="secondary" size="sm" onClick={handleRefresh}>
          <RefreshCw size={13} aria-hidden="true" /> {t('myVaultsPage.refresh')}
        </Button>
      </div>

      {/* Owned vaults section */}
      <SettingSection title={t('myVaultsPage.owned', { count: ownedVaults.length })}>
        {ownedVaults.length === 0 ? (
          <p className="my-vaults-empty">{t('myVaultsPage.noOwned')}</p>
        ) : (
          <ul className="my-vaults-list">
            {ownedVaults.map((vault) => {
              const shares = sharesMap.get(vault.id) ?? []
              const stats = vaultStats.get(vault.id)
              const isExpanded = expandedVault === vault.id
              return (
                <li key={vault.id} className="my-vaults-item my-vaults-item--detailed">
                  <div className="my-vaults-item-main">
                    <Database size={14} className="my-vaults-item-icon" aria-hidden="true" />
                    <span className="my-vaults-item-name">{vault.name}</span>
                    {stats && (
                      <span className="my-vaults-item-stats">
                        {t('myVaultsPage.files', { count: stats.fileCount })} · {formatBytes(stats.sizeBytes)}
                      </span>
                    )}
                    <Button
                      size="sm"
                      onClick={() => setExpandedVault(isExpanded ? null : vault.id)}
                      title={t('myVaultsPage.manageShares')}
                      aria-label={t('myVaultsPage.manageSharesFor', { name: vault.name })}
                    >
                      <Users size={12} aria-hidden="true" />
                      {shares.length > 0 && <span className="my-vaults-share-count">{shares.length}</span>}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void exportVault(dispatch, apiClient, vault.id, vault.name)}
                      title={t('myVaultsPage.export')}
                      aria-label={t('myVaultsPage.exportFor', { name: vault.name })}
                    >
                      <Download size={12} aria-hidden="true" />
                    </Button>
                    <Button
                      size="sm"
                      variant={transferVault === vault.id ? 'primary' : 'secondary'}
                      onClick={() => setTransferVault(transferVault === vault.id ? null : vault.id)}
                      title={t('myVaultsPage.transferOwnership')}
                      aria-label={t('myVaultsPage.transferFor', { name: vault.name })}
                    >
                      <ArrowRightLeft size={12} aria-hidden="true" />
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => void handleDelete(vault)}
                      title={t('myVaultsPage.deleteNamed', { name: vault.name })}
                      aria-label={t('myVaultsPage.deleteFor', { name: vault.name })}
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </Button>
                  </div>

                  {/* Inline share management */}
                  {isExpanded && (
                    <div className="my-vaults-sharing-panel">
                      {shares.length > 0 && (
                        <div className="my-vaults-sharing-list">
                          {shares.map((s) => (
                            <div key={s.userId} className="my-vaults-sharing-entry">
                              <span className="my-vaults-sharing-user">{s.username ?? s.userId}</span>
                              <select
                                className="st-select my-vaults-perm-select"
                                value={s.permission}
                                onChange={(e) => void handleChangePermission(vault.id, s.userId, e.target.value as 'read' | 'write')}
                                aria-label={t('myVaultsPage.permissionFor', { user: s.username ?? s.userId })}
                              >
                                <option value="read">{t('myVaultsPage.read')}</option>
                                <option value="write">{t('myVaultsPage.write')}</option>
                              </select>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleRevokeShare(vault.id, s.userId)}
                                title={t('myVaultsPage.revokeShare')}
                                aria-label={t('myVaultsPage.revokeShareFor', { user: s.username ?? s.userId })}
                              >
                                <X size={12} aria-hidden="true" />
                              </Button>
                            </div>
                          ))}
                        </div>
                      )}
                      {shares.length === 0 && (
                        <p className="my-vaults-sharing-empty">{t('myVaultsPage.notShared')}</p>
                      )}
                      <AddShareForm
                        apiClient={apiClient}
                        vaultId={vault.id}
                        onShareAdded={loadAllShares}
                      />
                    </div>
                  )}

                  {/* Inline transfer form */}
                  {transferVault === vault.id && (
                    <TransferForm
                      apiClient={apiClient}
                      vaultId={vault.id}
                      vaultName={vault.name}
                      onTransferred={() => { setTransferVault(null); void loadVaults(dispatch, apiClient) }}
                      onCancel={() => setTransferVault(null)}
                      onTransfer={handleTransfer}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </SettingSection>

      {/* Shared vaults section */}
      <SettingSection title={t('myVaultsPage.sharedWithMe', { count: sharedVaults.length })}>
        {sharedVaults.length === 0 ? (
          <p className="my-vaults-empty">{t('myVaultsPage.noShared')}</p>
        ) : (
          <ul className="my-vaults-list">
            {sharedVaults.map((vault) => {
              const stats = vaultStats.get(vault.id)
              return (
                <li key={vault.id} className="my-vaults-item my-vaults-item--detailed">
                  <div className="my-vaults-item-main">
                    <Database size={14} className="my-vaults-item-icon" aria-hidden="true" />
                    <span className="my-vaults-item-name">{vault.name}</span>
                    {stats && (
                      <span className="my-vaults-item-stats">
                        {t('myVaultsPage.files', { count: stats.fileCount })} · {formatBytes(stats.sizeBytes)}
                      </span>
                    )}
                    {vault.permission === 'read' ? (
                      <span className="my-vaults-badge my-vaults-badge--read">
                        <Eye size={11} aria-hidden="true" /> {t('myVaultsPage.readOnly')}
                      </span>
                    ) : (
                      <span className="my-vaults-badge my-vaults-badge--write">
                        <Pencil size={11} aria-hidden="true" /> {t('myVaultsPage.editable')}
                      </span>
                    )}
                  </div>
                  <div className="my-vaults-item-owner">
                    {t('myVaultsPage.owner')} <strong>{vault.ownerName ?? vault.ownerId ?? '—'}</strong>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </SettingSection>

      {/* Delete Confirmation Modal (only for vaults without shares) */}
      <ConfirmModal
        open={deleteConfirm.open}
        title={t('vault.deleteVault')}
        message={deleteConfirm.vault ? t('vault.deleteConfirm', { name: deleteConfirm.vault.name }) : ''}
        confirmLabel={t('common.delete')}
        variant="danger"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteConfirm({ open: false, vault: null })}
      />

      {/* Vault Deletion Workflow (shown when vault has active shares) */}
      {deletionWorkflow?.open && (
        <div className="vault-deletion-workflow-overlay">
          <div className="vault-deletion-workflow-modal">
            <Suspense fallback={<PageLoadingFallback />}>
              <VaultDeletionWorkflow
                apiClient={apiClient}
                vaultId={deletionWorkflow.vaultId}
                onComplete={handleDeletionWorkflowComplete}
              />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Inline Add Share Form ───────────────────────────────────────────────────

interface AddShareFormProps {
  apiClient: IApiClient
  vaultId: string
  onShareAdded: () => Promise<void>
}

function AddShareForm({ apiClient, vaultId, onShareAdded }: AddShareFormProps) {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [permission, setPermission] = useState<'read' | 'write'>('read')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggestions, setSuggestions] = useState<UserSearchResult[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [])

  function handleUsernameChange(value: string): void {
    setUsername(value)
    setSelectedUserId(null)
    if (error) setError(null)

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      if (value.trim().length === 0) { setSuggestions([]); setShowSuggestions(false); return }
      void apiClient.searchUsers(value.trim()).then((results) => {
        setSuggestions(results)
        setShowSuggestions(results.length > 0)
      }).catch(() => { setSuggestions([]); setShowSuggestions(false) })
    }, SEARCH_DEBOUNCE_MS)
  }

  function selectSuggestion(user: UserSearchResult): void {
    setUsername(user.username)
    setSelectedUserId(user.userId)
    setSuggestions([])
    setShowSuggestions(false)
  }

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setShowSuggestions(false)

    const trimmed = username.trim()
    if (trimmed === '') { setError(t('myVaultsPage.enterUsername')); return }

    const targetId = selectedUserId ?? trimmed
    setLoading(true)

    try {
      const csrf = apiClient.getCsrfToken()
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (csrf) headers['X-CSRF-Token'] = csrf

      const res = await fetch(`/api/v1/vaults/${vaultId}/shares`, {
        method: 'POST', headers, body: JSON.stringify({ userId: targetId, permission }),
      })

      if (!res.ok) {
        const body = await res.json().catch(() => ({ message: t('myVaultsPage.genericError') }))
        throw new Error(body.message ?? `HTTP ${res.status}`)
      }

      setUsername('')
      setSelectedUserId(null)
      setPermission('read')
      await onShareAdded()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('myVaultsPage.addFailed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <form className="my-vaults-add-share" onSubmit={handleSubmit} noValidate>
      <div className="my-vaults-add-share-row">
        <div className="my-vaults-add-share-input-wrap">
          <input
            type="text"
            className="st-input"
            value={username}
            onChange={(e) => handleUsernameChange(e.target.value)}
            onFocus={() => { if (suggestions.length > 0 && !selectedUserId) setShowSuggestions(true) }}
            onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
            placeholder={t('myVaultsPage.addUser')}
            autoComplete="off"
            aria-label={t('myVaultsPage.usernameForShare')}
          />
          {showSuggestions && suggestions.length > 0 && (
            <ul className="my-vaults-add-share-suggestions">
              {suggestions.map((user) => (
                <li
                  key={user.userId}
                  className="my-vaults-add-share-suggestion"
                  onMouseDown={(e) => { e.preventDefault(); selectSuggestion(user) }}
                >
                  <span>{user.username}</span>
                  {user.displayName && user.displayName !== user.username && (
                    <span className="my-vaults-add-share-suggestion-name">{user.displayName}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <select
          className="st-select my-vaults-perm-select"
          value={permission}
          onChange={(e) => setPermission(e.target.value as 'read' | 'write')}
          aria-label={t('myVaultsPage.permission')}
        >
          <option value="read">{t('myVaultsPage.read')}</option>
          <option value="write">{t('myVaultsPage.write')}</option>
        </select>
        <Button type="submit" variant="primary" disabled={loading}>
          {loading ? '…' : '+'}
        </Button>
      </div>
      {error && <p className="st-message st-message--error" role="alert">{error}</p>}
    </form>
  )
}

// ─── Inline Transfer Form ────────────────────────────────────────────────────

interface TransferFormProps {
  apiClient: IApiClient
  vaultId: string
  vaultName: string
  onTransferred: () => void
  onCancel: () => void
  onTransfer: (vaultId: string, newOwnerId: string) => Promise<void>
}

/**
 * Inline form for transferring vault ownership with user autocomplete.
 * Shows a warning before executing the transfer.
 */
function TransferForm({ apiClient, vaultId, vaultName, onTransferred, onCancel, onTransfer }: TransferFormProps) {
  const { t } = useTranslation()
  const [username, setUsername] = useState('')
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmStep, setConfirmStep] = useState(false)
  const [suggestions, setSuggestions] = useState<UserSearchResult[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [])

  function handleUsernameChange(value: string): void {
    setUsername(value)
    setSelectedUserId(null)
    setConfirmStep(false)
    if (error) setError(null)

    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      if (value.trim().length === 0) { setSuggestions([]); setShowSuggestions(false); return }
      void apiClient.searchUsers(value.trim()).then((results) => {
        setSuggestions(results)
        setShowSuggestions(results.length > 0)
      }).catch(() => { setSuggestions([]); setShowSuggestions(false) })
    }, SEARCH_DEBOUNCE_MS)
  }

  function selectSuggestion(user: UserSearchResult): void {
    setUsername(user.username)
    setSelectedUserId(user.userId)
    setSuggestions([])
    setShowSuggestions(false)
  }

  function handleInitiate(e: FormEvent): void {
    e.preventDefault()
    setError(null)
    setShowSuggestions(false)

    const trimmed = username.trim()
    if (trimmed === '') { setError(t('myVaultsPage.enterUsername')); return }

    setConfirmStep(true)
  }

  async function handleConfirm(): Promise<void> {
    const targetId = selectedUserId ?? username.trim()
    setLoading(true)
    setError(null)

    try {
      await onTransfer(vaultId, targetId)
      onTransferred()
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('myVaultsPage.transferFailed'))
      setConfirmStep(false)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="my-vaults-transfer-panel">
      <div className="my-vaults-transfer-header">
        <ArrowRightLeft size={12} />
        <span>{t('myVaultsPage.transferOwnership')}</span>
      </div>

      {!confirmStep ? (
        <form onSubmit={handleInitiate} noValidate>
          <div className="my-vaults-add-share-row">
            <div className="my-vaults-add-share-input-wrap">
              <input
                type="text"
                className="st-input"
                value={username}
                onChange={(e) => handleUsernameChange(e.target.value)}
                onFocus={() => { if (suggestions.length > 0 && !selectedUserId) setShowSuggestions(true) }}
                onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
                placeholder={t('myVaultsPage.newOwner')}
                autoComplete="off"
                aria-label={t('myVaultsPage.usernameForTransfer')}
              />
              {showSuggestions && suggestions.length > 0 && (
                <ul className="my-vaults-add-share-suggestions">
                  {suggestions.map((user) => (
                    <li
                      key={user.userId}
                      className="my-vaults-add-share-suggestion"
                      onMouseDown={(e) => { e.preventDefault(); selectSuggestion(user) }}
                    >
                      <span>{user.username}</span>
                      {user.displayName && user.displayName !== user.username && (
                        <span className="my-vaults-add-share-suggestion-name">{user.displayName}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <Button type="submit" variant="primary" disabled={loading || username.trim() === ''}>
              Weiter
            </Button>
            <Button onClick={onCancel} aria-label={t('common.cancel')}>
              <X size={12} aria-hidden="true" />
            </Button>
          </div>
          {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        </form>
      ) : (
        <div className="my-vaults-transfer-confirm">
          <p className="my-vaults-transfer-warning">
            {t('myVaultsPage.warnBefore')} <strong>„{vaultName}"</strong> {t('myVaultsPage.warnMiddle')} <strong>{username}</strong>{t('myVaultsPage.warnAfter')}
          </p>
          <div className="st-actions">
            <Button
              variant="danger"
              onClick={() => void handleConfirm()}
              disabled={loading}
            >
              {loading ? t('myVaultsPage.transferring') : t('myVaultsPage.transfer')}
            </Button>
            <Button
              onClick={() => setConfirmStep(false)}
              disabled={loading}
            >
              {t('common.cancel')}
            </Button>
          </div>
          {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        </div>
      )}
    </div>
  )
}
