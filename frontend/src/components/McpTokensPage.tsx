/* eslint-disable jsx-a11y-x/no-interactive-element-to-noninteractive-role -- the card layout (display: block) drops native table semantics, so the cells carry explicit roles; a <td> is not interactive here */
import { useState, useEffect, useCallback } from 'react'
import { useTranslation } from '../i18n'
import type { IApiClient, McpTokenInfo, McpTokenCreateResult } from '../api'
import { Key, Plus, Trash2, Copy, AlertTriangle } from 'lucide-react'
import { ConfirmModal } from './ConfirmModal'
import { extractErrorMessage } from '../utils/error'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
import { ConnectedApps } from '../oauth/ConnectedApps'
import './McpTokensPage.css'
import { clipboardFailure } from '../utils/reportFailure'

/** Props for the McpTokensPage component. */
export interface McpTokensPageProps {
  /** API client instance for making token requests. */
  apiClient: IApiClient
}

/**
 * MCP API Token management page.
 * Allows users to create, list, and revoke API tokens for MCP access.
 */
export function McpTokensPage({ apiClient }: McpTokensPageProps) {
  const { t } = useTranslation()

  // State
  const [tokens, setTokens] = useState<McpTokenInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Create form state
  const [name, setName] = useState('')
  const [expiryDays, setExpiryDays] = useState(90)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Newly created token (shown once)
  const [newToken, setNewToken] = useState<McpTokenCreateResult | null>(null)
  const [copied, setCopied] = useState(false)

  // Revoke confirmation
  const [revokeTarget, setRevokeTarget] = useState<McpTokenInfo | null>(null)
  const [revoking, setRevoking] = useState(false)

  // Purge-revoked confirmation
  const [purgeOpen, setPurgeOpen] = useState(false)
  const [purging, setPurging] = useState(false)

  // Load tokens
  const loadTokens = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await apiClient.listMcpTokens()
      setTokens(result)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('mcpTokens.loadError')))
    } finally {
      setLoading(false)
    }
  }, [apiClient, t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadTokens()
  }, [loadTokens])

  // Create token
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    setCreateError(null)

    // Validate
    const trimmedName = name.trim()
    if (!trimmedName) {
      setCreateError(t('mcpTokens.nameRequired'))
      return
    }
    if (trimmedName.length > 64) {
      setCreateError(t('mcpTokens.nameTooLong'))
      return
    }
    if (!Number.isInteger(expiryDays) || expiryDays < 7 || expiryDays > 365) {
      setCreateError(t('mcpTokens.expiryInvalid'))
      return
    }

    setCreating(true)
    try {
      const result = await apiClient.createMcpToken(trimmedName, expiryDays)
      setNewToken(result)
      setName('')
      setExpiryDays(90)
      await loadTokens()
    } catch (err: unknown) {
      setCreateError(extractErrorMessage(err, t('mcpTokens.createError')))
    } finally {
      setCreating(false)
    }
  }

  // Copy token to clipboard
  const handleCopy = async () => {
    if (!newToken) return
    try {
      await navigator.clipboard.writeText(newToken.token)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      // The token stays visible in the input, so it can still be selected by hand.
      clipboardFailure(err)
    }
  }

  // Close token dialog
  const handleCloseTokenDialog = () => {
    setNewToken(null)
    setCopied(false)
  }

  // Revoke token
  const handleRevoke = async () => {
    if (!revokeTarget) return
    setRevoking(true)
    try {
      await apiClient.revokeMcpToken(revokeTarget.tokenId)
      setRevokeTarget(null)
      await loadTokens()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('mcpTokens.revokeError')))
      setRevokeTarget(null)
    } finally {
      setRevoking(false)
    }
  }

  // Remove one revoked or expired token
  const handleRemove = async (tokenId: string) => {
    try {
      await apiClient.removeMcpToken(tokenId)
      await loadTokens()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('mcpTokens.removeError')))
    }
  }

  // Remove all revoked and expired tokens
  const handlePurge = async () => {
    setPurging(true)
    try {
      await apiClient.purgeInvalidMcpTokens()
      setPurgeOpen(false)
      await loadTokens()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('mcpTokens.purgeError')))
      setPurgeOpen(false)
    } finally {
      setPurging(false)
    }
  }

  // Format date for display
  const formatDate = (iso: string) => {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  const activeTokenCount = tokens.filter(t => t.status === 'active').length
  const invalidTokenCount = tokens.filter(t => t.status !== 'active').length
  const limitReached = activeTokenCount >= 10

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('mcpTokens.title')}</SettingsPageHeading>

      {/* Create Token Form */}
      <SettingSection title={t('mcpTokens.createTitle')} description={t('mcpTokens.description')}>
        {limitReached && (
          <p className="st-message mcp-tokens-notice">
            <AlertTriangle size={14} aria-hidden="true" /> {t('mcpTokens.limitReached')}
          </p>
        )}
        <form onSubmit={handleCreate} className="st-form">
          <div className="st-field">
            <label className="st-field__label" htmlFor="token-name">{t('mcpTokens.nameLabel')}</label>
            <input
              id="token-name"
              className="st-input"
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              placeholder={t('mcpTokens.namePlaceholder')}
              maxLength={64}
              disabled={creating || limitReached}
            />
          </div>
          <div className="st-field">
            <label className="st-field__label" htmlFor="token-expiry">{t('mcpTokens.expiryLabel')}</label>
            <input
              id="token-expiry"
              className="st-input st-input--short"
              type="number"
              value={expiryDays}
              onChange={e => setExpiryDays(Number(e.target.value))}
              min={7}
              max={365}
              disabled={creating || limitReached}
            />
            <span className="st-field__hint">{t('mcpTokens.expiryHint')}</span>
          </div>
          {createError && <p className="st-message st-message--error" role="alert">{createError}</p>}
          <div className="st-actions">
            <Button type="submit" variant="primary" disabled={creating || limitReached}>
              <Plus size={14} aria-hidden="true" />
              {creating ? t('mcpTokens.creating') : t('mcpTokens.create')}
            </Button>
          </div>
        </form>
      </SettingSection>

      {/* New Token Display (shown once after creation) */}
      {newToken && (
        <SettingSection title={t('mcpTokens.createSuccess')}>
          <p className="st-message mcp-tokens-notice">
            <AlertTriangle size={14} aria-hidden="true" /> {t('mcpTokens.tokenWarning')}
          </p>
          <div className="mcp-tokens-token-display">
            <code className="mcp-tokens-token-value">{newToken.token}</code>
            <Button variant="secondary" onClick={handleCopy} title={t('mcpTokens.copyToken')}>
              <Copy size={14} aria-hidden="true" />
              {copied ? t('mcpTokens.tokenCopied') : t('mcpTokens.copyToken')}
            </Button>
          </div>
          <div className="st-actions">
            <Button variant="secondary" onClick={handleCloseTokenDialog}>
              {t('mcpTokens.closeTokenDialog')}
            </Button>
          </div>
        </SettingSection>
      )}

      {/* Token List */}
      <SettingSection title={t('mcpTokens.title')}>
        {invalidTokenCount > 0 && (
          <div className="st-actions">
            <Button variant="secondary" size="sm" onClick={() => setPurgeOpen(true)}>
              <Trash2 size={12} aria-hidden="true" />
              {t('mcpTokens.purgeRevoked')}
            </Button>
          </div>
        )}
        {loading && <p className="st-field__hint">{t('mcpTokens.loading')}</p>}
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        {!loading && !error && tokens.length === 0 && (
          <p className="st-field__hint">{t('mcpTokens.empty')}</p>
        )}
        {!loading && tokens.length > 0 && (
          <div className="mcp-tokens-table-wrapper">
            <table className="mcp-tokens-table st-table data-table data-table--cards" role="table">
              <thead>
                <tr role="row">
                  <th role="columnheader">{t('mcpTokens.tableNameHeader')}</th>
                  <th role="columnheader">{t('mcpTokens.tableStatusHeader')}</th>
                  <th role="columnheader">{t('mcpTokens.tableCreatedHeader')}</th>
                  <th role="columnheader">{t('mcpTokens.tableExpiresHeader')}</th>
                  <th role="columnheader">{t('mcpTokens.tableLastUsedHeader')}</th>
                  <th role="columnheader">{t('mcpTokens.tableActionsHeader')}</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map(token => (
                  <tr role="row" key={token.tokenId} className={token.status !== 'active' ? 'mcp-tokens-inactive' : ''}>
                    <td role="cell" className="mcp-tokens-name-cell">
                      <div className="mcp-tokens-name">
                        <Key size={12} aria-hidden="true" />
                        <span>{token.name}</span>
                        <code className="mcp-tokens-masked">{token.maskedToken}</code>
                      </div>
                    </td>
                    <td role="cell" data-label={t('mcpTokens.tableStatusHeader')}>
                      <span className={`mcp-tokens-status mcp-tokens-status-${token.status}`}>
                        {t(`mcpTokens.status${token.status.charAt(0).toUpperCase() + token.status.slice(1)}` as 'mcpTokens.statusActive')}
                      </span>
                    </td>
                    <td role="cell" data-label={t('mcpTokens.tableCreatedHeader')}>{formatDate(token.createdAt)}</td>
                    <td role="cell" data-label={t('mcpTokens.tableExpiresHeader')}>{formatDate(token.expiresAt)}</td>
                    <td role="cell" data-label={t('mcpTokens.tableLastUsedHeader')}>{token.lastUsedAt ? formatDate(token.lastUsedAt) : t('mcpTokens.neverUsed')}</td>
                    <td role="cell">
                      {token.status === 'active' ? (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => setRevokeTarget(token)}
                          title={t('mcpTokens.revoke')}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          {t('mcpTokens.revoke')}
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleRemove(token.tokenId)}
                          title={t('mcpTokens.remove')}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          {t('mcpTokens.remove')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingSection>

      {/* Apps connected through OAuth (hidden while OAuth is unavailable and nothing is connected) */}
      <ConnectedApps getCsrfToken={() => apiClient.getCsrfToken()} />

      {/* Purge Revoked Confirmation Modal */}
      {purgeOpen && (
        <ConfirmModal
          open={true}
          title={t('mcpTokens.purgeConfirmTitle')}
          message={t('mcpTokens.purgeConfirmMessage', { count: String(invalidTokenCount) })}
          confirmLabel={purging ? t('mcpTokens.purging') : t('mcpTokens.purgeRevoked')}
          cancelLabel={t('common.cancel')}
          variant="danger"
          onConfirm={handlePurge}
          onCancel={() => setPurgeOpen(false)}
        />
      )}

      {/* Revoke Confirmation Modal */}
      {revokeTarget && (
        <ConfirmModal
          open={true}
          title={t('mcpTokens.revokeConfirmTitle')}
          message={t('mcpTokens.revokeConfirmMessage', { name: revokeTarget.name })}
          confirmLabel={revoking ? t('mcpTokens.revoking') : t('mcpTokens.revoke')}
          cancelLabel={t('common.cancel')}
          variant="danger"
          onConfirm={handleRevoke}
          onCancel={() => setRevokeTarget(null)}
        />
      )}
    </div>
  )
}
