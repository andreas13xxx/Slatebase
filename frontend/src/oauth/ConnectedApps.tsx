import { useCallback, useEffect, useState } from 'react'
import { Link2Off } from 'lucide-react'
import { useTranslation } from '../i18n'
import { ConfirmModal } from '../components/ConfirmModal'
import { Button } from '../components/settings/ui'
import { extractErrorMessage } from '../utils/error'
import { createOAuthApi } from './oauthApi'
import type { OAuthGrantInfo } from './oauthApi'
import './connect.css'

export interface ConnectedAppsProps {
  /** Source of the CSRF token for the disconnect request. */
  getCsrfToken: () => string | null
}

/**
 * "Connected apps": the MCP clients (Claude, …) the user approved through OAuth, each with its
 * rights and last use, and a button to disconnect. Renders nothing while OAuth is unavailable and
 * nothing is left to disconnect, so a server without an issuer URL shows no dead section.
 */
export function ConnectedApps({ getCsrfToken }: ConnectedAppsProps) {
  const { t } = useTranslation()
  const [api] = useState(() => createOAuthApi(getCsrfToken))
  const [grants, setGrants] = useState<OAuthGrantInfo[]>([])
  const [available, setAvailable] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [target, setTarget] = useState<OAuthGrantInfo | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const result = await api.listGrants()
      setGrants(result.grants)
      setAvailable(result.available)
      setError(null)
    } catch (err) {
      setError(extractErrorMessage(err, t('oauth.apps.loadError')))
    } finally {
      setLoaded(true)
    }
  }, [api, t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch on mount
    void load()
  }, [load])

  async function disconnect(): Promise<void> {
    if (target === null) return
    setBusy(true)
    try {
      await api.revokeGrant(target.grantId)
      setTarget(null)
      await load()
    } catch (err) {
      setError(extractErrorMessage(err, t('oauth.apps.revokeError')))
      setTarget(null)
    } finally {
      setBusy(false)
    }
  }

  if (!loaded || (!available && grants.length === 0 && error === null)) return null

  return (
    <div className="admin-config-card">
      <h3 className="admin-config-card-title">{t('oauth.apps.title')}</h3>
      <p className="account-field-hint">{t('oauth.apps.description')}</p>
      {error !== null && <p className="mcp-tokens-error" role="alert">{error}</p>}
      {grants.length === 0 && error === null && <p className="mcp-tokens-empty">{t('oauth.apps.empty')}</p>}
      {grants.length > 0 && (
        <ul className="connected-apps-list">
          {grants.map((grant) => (
            <li key={grant.grantId} className="connected-apps-item">
              <div className="connected-apps-meta">
                <span className="connected-apps-name">{grant.clientName}</span>
                <span className="connected-apps-detail">
                  {grant.redirectHost} · {grant.scope.includes('mcp:write') ? t('oauth.apps.readWrite') : t('oauth.apps.readOnly')}
                </span>
                <span className="connected-apps-detail">
                  {t('oauth.apps.connectedAt', { date: new Date(grant.createdAt).toLocaleDateString() })}
                  {' · '}
                  {grant.lastUsedAt === null ? t('oauth.apps.neverUsed') : t('oauth.apps.lastUsed', { date: new Date(grant.lastUsedAt).toLocaleString() })}
                </span>
              </div>
              <Button variant="danger" size="sm" onClick={() => setTarget(grant)}>
                <Link2Off size={12} />
                {t('oauth.apps.disconnect')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {target !== null && (
        <ConfirmModal
          open={true}
          title={t('oauth.apps.confirmTitle')}
          message={t('oauth.apps.confirmMessage', { name: target.clientName })}
          confirmLabel={busy ? t('oauth.apps.disconnecting') : t('oauth.apps.disconnect')}
          cancelLabel={t('common.cancel')}
          variant="danger"
          onConfirm={() => { void disconnect() }}
          onCancel={() => setTarget(null)}
        />
      )}
    </div>
  )
}
