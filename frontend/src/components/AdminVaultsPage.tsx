/* eslint-disable jsx-a11y-x/no-interactive-element-to-noninteractive-role -- the card layout (display: block) drops native table semantics, so the cells carry explicit roles; a <td> is not interactive here */
import { useState, useCallback } from 'react'
import type { IApiClient } from '../api'
import type { VaultInfo } from '../types'
import { useTranslation } from '../i18n'
import { RefreshCw, Users, FileText, HardDrive, Trash2 } from 'lucide-react'
import { ConfirmModal } from './ConfirmModal'
import { usePaginatedResource, type PaginatedResult } from '../hooks/usePaginatedResource'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
import { warnFailure } from '../utils/reportFailure'

interface VaultAdminEntry extends VaultInfo {
  fileCount?: number
  sizeBytes?: number
  shareCount?: number
}

interface AdminVaultsPageProps {
  apiClient: IApiClient
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Admin page showing a table of ALL vaults (across all users) with owner, file count, size.
 * Admins can delete vaults from here.
 */
export function AdminVaultsPage({ apiClient }: AdminVaultsPageProps) {
  const { t } = useTranslation()

  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; vaultId: string; vaultName: string }>({
    open: false, vaultId: '', vaultName: '',
  })

  // Not server-paginated — fetches and enriches every vault, always "page 1 of 1".
  const fetchAllVaultsEnriched = useCallback(async (): Promise<PaginatedResult<VaultAdminEntry>> => {
    const data = await apiClient.fetchAllVaults()

    // Enrich with tree info for file count
    const enriched: VaultAdminEntry[] = await Promise.all(
      data.map(async (v) => {
        let fileCount = 0
        let sizeBytes = 0
        let shareCount = 0
        try {
          const tree = await apiClient.fetchVaultTree(v.id)
          function countFiles(node: { type: string; size?: number; children?: typeof node[] }): void {
            if (node.type === 'file') { fileCount++; sizeBytes += node.size ?? 0 }
            node.children?.forEach(countFiles)
          }
          countFiles(tree)
        } catch (err) { warnFailure('admin-vaults', err, `no file count for "${v.name}"`) }
        try {
          const res = await fetch(`/api/v1/vaults/${v.id}/shares`)
          if (res.ok) {
            const shares: unknown[] = await res.json()
            shareCount = shares.length
          } else {
            warnFailure('admin-vaults', new Error(`HTTP ${res.status}`), `no share count for "${v.name}"`)
          }
        } catch (err) { warnFailure('admin-vaults', err, `no share count for "${v.name}"`) }
        return { ...v, fileCount, sizeBytes, shareCount }
      }),
    )
    return { items: enriched, page: 1, totalPages: 1, total: enriched.length }
  }, [apiClient])

  const {
    items: vaults,
    loading,
    error,
    reload: loadVaults,
  } = usePaginatedResource(fetchAllVaultsEnriched, t('admin.vaults.loadError'))

  async function handleDelete(vaultId: string, vaultName: string): Promise<void> {
    setDeleteConfirm({ open: true, vaultId, vaultName })
  }

  async function handleDeleteConfirmed(): Promise<void> {
    const { vaultId, vaultName } = deleteConfirm
    setDeleteConfirm({ open: false, vaultId: '', vaultName: '' })
    try {
      await apiClient.deleteVault(vaultId)
      setMessage({ type: 'success', text: t('admin.vaults.deleteSuccess', { name: vaultName }) })
      void loadVaults()
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err)
      setMessage({ type: 'error', text: t('admin.vaults.deleteError', { message: msg }) })
    }
  }

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('admin.vaults.title')}</SettingsPageHeading>

      {message && (
        <div className={`st-message st-message--${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>
          {message.text}
          <Button variant="ghost" size="sm" onClick={() => setMessage(null)} aria-label={t('common.close')}>×</Button>
        </div>
      )}

      {error && <div className="st-message st-message--error" role="alert">{error}</div>}

      <SettingSection title={t('admin.vaults.title')}>
        <div className="st-actions">
          <Button variant="secondary" size="sm" onClick={() => void loadVaults()}>
            <RefreshCw size={13} aria-hidden="true" /> {t('admin.vaults.refresh')}
          </Button>
        </div>

        {loading ? (
          <p className="st-message">{t('admin.vaults.loading')}</p>
        ) : vaults.length === 0 ? (
          <p className="setting-row__hint">{t('admin.vaults.empty')}</p>
        ) : (
          <div className="admin-users-table-wrapper">
            <table className="st-table admin-users-table data-table data-table--cards" role="table">
              <thead>
                <tr role="row">
                  <th role="columnheader">{t('admin.vaults.tableName')}</th>
                  <th role="columnheader">{t('admin.vaults.tableOwner')}</th>
                  <th role="columnheader"><FileText size={12} aria-hidden="true" /> {t('admin.vaults.tableFiles')}</th>
                  <th role="columnheader"><HardDrive size={12} aria-hidden="true" /> {t('admin.vaults.tableSize')}</th>
                  <th role="columnheader"><Users size={12} aria-hidden="true" /> {t('admin.vaults.tableShares')}</th>
                  <th role="columnheader">{t('admin.vaults.tableActions')}</th>
                </tr>
              </thead>
              <tbody>
                {vaults.map((vault) => (
                  <tr role="row" key={vault.id}>
                    <td role="cell" data-label={t('admin.vaults.tableName')}><strong>{vault.name}</strong></td>
                    <td role="cell" data-label={t('admin.vaults.tableOwner')}>
                      {vault.ownerName ?? vault.ownerId ?? '—'}
                    </td>
                    <td role="cell" data-label={t('admin.vaults.tableFiles')}>{vault.fileCount ?? '—'}</td>
                    <td role="cell" data-label={t('admin.vaults.tableSize')}>{vault.sizeBytes !== undefined ? formatBytes(vault.sizeBytes) : '—'}</td>
                    <td role="cell" data-label={t('admin.vaults.tableShares')}>
                      {vault.shareCount !== undefined && vault.shareCount > 0 ? vault.shareCount : '—'}
                    </td>
                    <td role="cell">
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void handleDelete(vault.id, vault.name)}
                        title={t('admin.vaults.deleteTitle', { name: vault.name })}
                      >
                        <Trash2 size={12} aria-hidden="true" /> {t('admin.vaults.delete')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingSection>

      {/* Delete Confirmation Modal */}
      <ConfirmModal
        open={deleteConfirm.open}
        title={t('admin.vaults.deleteTitle', { name: deleteConfirm.vaultName })}
        message={t('admin.vaults.deleteConfirm', { name: deleteConfirm.vaultName })}
        confirmLabel={t('common.delete')}
        variant="danger"
        onConfirm={handleDeleteConfirmed}
        onCancel={() => setDeleteConfirm({ open: false, vaultId: '', vaultName: '' })}
      />
    </div>
  )
}
