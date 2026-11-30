import { useEffect, useState } from 'react'
import { useAuthContext } from '../state/authContext'
import { useTranslation } from '../i18n'
import { SlatebaseLogo } from '../components/SlatebaseLogo'
import { extractErrorMessage } from '../utils/error'
import { createOAuthApi } from './oauthApi'
import type { AuthorizeParams, AuthorizationView, OAuthApiError, OAuthScope } from './oauthApi'
import { clearPendingConnect } from './pendingConnect'
import { isHttpUrl } from './safeRedirect'
import '../account/account.css'
import './connect.css'

export interface ConnectPageProps {
  /** Source of the CSRF token for the decision request. */
  getCsrfToken: () => string | null
  /** The request the MCP client started; validated again by the server at decision time. */
  params: AuthorizeParams
  /** Leaves the page without answering the client (back to the app). */
  onClose: () => void
}

type Phase =
  | { kind: 'loading' }
  | { kind: 'ready'; view: AuthorizationView }
  | { kind: 'failed'; message: string; redirectTo: string | null }

/**
 * Consent page of the MCP OAuth flow (`/connect`). Shows which app wants access and for what,
 * lets the signed-in user pick the rights (never more than requested, write never preselected)
 * and sends the browser back to the client with the server's answer.
 *
 * The client name is the app's own claim; the host of its redirect address is shown next to it so
 * the user can judge it.
 */
export function ConnectPage({ getCsrfToken, params, onClose }: ConnectPageProps) {
  const { t } = useTranslation()
  const { authState } = useAuthContext()
  const [api] = useState(() => createOAuthApi(getCsrfToken))
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' })
  const [allowWrite, setAllowWrite] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    api.getAuthorizationView(params)
      .then((view) => { if (!cancelled) setPhase({ kind: 'ready', view }) })
      .catch((err: unknown) => {
        if (cancelled) return
        const e = err as Partial<OAuthApiError>
        setPhase({
          kind: 'failed',
          message: typeof e.message === 'string' && e.message !== '' ? e.message : t('oauth.connect.invalid'),
          redirectTo: typeof e.redirectTo === 'string' ? e.redirectTo : null,
        })
      })
    return () => { cancelled = true }
  }, [api, params, t])

  /** Sends the browser to the client; only http(s) addresses are followed. */
  function leaveTo(redirectTo: string): void {
    if (!isHttpUrl(redirectTo)) {
      setError(t('oauth.connect.invalid'))
      return
    }
    clearPendingConnect()
    window.location.assign(redirectTo)
  }

  async function decide(approve: boolean): Promise<void> {
    if (phase.kind !== 'ready') return
    setBusy(true)
    setError(null)
    const scope: OAuthScope[] = allowWrite && phase.view.requestedScope.includes('mcp:write') ? ['mcp:read', 'mcp:write'] : ['mcp:read']
    try {
      const { redirectTo } = await api.decide(params, approve, scope)
      leaveTo(redirectTo)
    } catch (err) {
      setError(extractErrorMessage(err, t('oauth.connect.decideError')))
      setBusy(false)
    }
  }

  function close(): void {
    clearPendingConnect()
    onClose()
  }

  return (
    <div className="login-page">
      <div className="login-card connect-card">
        <div className="login-logo">
          <SlatebaseLogo size={36} className="login-logo-icon" />
          <span className="login-logo-text">Slatebase</span>
        </div>
        <h1 className="login-title">{t('oauth.connect.title')}</h1>

        {phase.kind === 'loading' && <p className="login-info" role="status">{t('oauth.connect.loading')}</p>}

        {phase.kind === 'failed' && (
          <>
            <p className="login-error" role="alert">{phase.message}</p>
            <p className="login-links">
              {phase.redirectTo !== null && (
                <button type="button" className="connect-link" onClick={() => leaveTo(phase.redirectTo!)}>
                  {t('oauth.connect.backToApp')}
                </button>
              )}
              <button type="button" className="connect-link" onClick={close}>{t('oauth.connect.toSlatebase')}</button>
            </p>
          </>
        )}

        {phase.kind === 'ready' && (
          <>
            <p className="connect-lead">
              {t('oauth.connect.lead', { name: phase.view.clientName, user: authState.user?.username ?? '' })}
            </p>
            <p className="account-field-hint connect-host">{t('oauth.connect.host', { host: phase.view.redirectHost })}</p>
            <p className="account-field-hint">{t('oauth.connect.unverified')}</p>

            <fieldset className="connect-rights">
              <legend>{t('oauth.connect.rights')}</legend>
              <label className="connect-right">
                <input type="checkbox" checked disabled />
                <span>{t('oauth.connect.read')}</span>
              </label>
              {phase.view.requestedScope.includes('mcp:write') && (
                <label className="connect-right">
                  <input
                    type="checkbox"
                    checked={allowWrite}
                    disabled={busy}
                    onChange={(e) => setAllowWrite(e.target.checked)}
                  />
                  <span>{t('oauth.connect.write')}</span>
                </label>
              )}
            </fieldset>
            <p className="account-field-hint">{t('oauth.connect.scopeHint')}</p>

            {error !== null && <p className="login-error" role="alert">{error}</p>}
            <div className="account-form-actions">
              <button type="button" className="login-submit" disabled={busy} onClick={() => { void decide(true) }}>
                {t('oauth.connect.allow')}
              </button>
              <button type="button" className="connect-deny" disabled={busy} onClick={() => { void decide(false) }}>
                {t('oauth.connect.deny')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
