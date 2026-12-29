/**
 * CalendarSection — Settings section for the user's own calendar accounts. The user connects
 * a Google account (read-only sign-in), signs in again when it expired, or disconnects it.
 *
 * @module components/settings/CalendarSection
 */
import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, Trash2 } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import type { CalendarAccountInfo, CalendarProviderId, OAuthAppsInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { isHttpUrl } from '../../oauth/safeRedirect'
import { ConfirmModal } from '../ConfirmModal'
import { SettingSection, Button } from './ui'
import { OAuthAppSettings } from './OAuthAppSettings'

export function CalendarSection() {
  const { t } = useTranslation()
  const { apiClient } = useAppContext()

  const [accounts, setAccounts] = useState<CalendarAccountInfo[] | null>(null)
  const [oauthApps, setOauthApps] = useState<OAuthAppsInfo<CalendarProviderId> | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<CalendarAccountInfo | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.listCalendarAccounts()
      .then(({ accounts: list }) => { if (!cancelled) { setAccounts(list); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, t('calendar.unknownReason'))) })
    return () => { cancelled = true }
  }, [apiClient, reload, t])

  // The user's own OAuth app: decides whether the sign-in button works. A failed lookup is shown, not hidden.
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getCalendarOAuthApps()
      .then((apps) => { if (!cancelled) setOauthApps(apps) })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, t('oauthApp.loadFailed'))) })
    return () => { cancelled = true }
  }, [apiClient, t])

  const saveOAuthApp = useCallback(async (provider: CalendarProviderId, clientId: string, clientSecret: string | undefined) => {
    if (!apiClient) return
    setOauthApps(await apiClient.setCalendarOAuthApp(provider, clientId, clientSecret))
  }, [apiClient])

  const signIn = useCallback(async (provider: CalendarProviderId, reauthAccountId?: string) => {
    if (!apiClient) return
    setBusy(true)
    setError(null)
    try {
      const { authUrl } = await apiClient.startCalendarOAuth(provider, reauthAccountId)
      if (!isHttpUrl(authUrl)) throw new Error('Invalid sign-in address')
      window.location.assign(authUrl)
    } catch (err) {
      setError(extractErrorMessage(err, t('calendar.startFailed')))
      setBusy(false)
    }
  }, [apiClient, t])

  const confirmRemove = useCallback(async () => {
    const account = removing
    setRemoving(null)
    if (!account || !apiClient) return
    try {
      await apiClient.deleteCalendarAccount(account.id)
      setReload((n) => n + 1)
    } catch (err) {
      setError(extractErrorMessage(err, t('calendar.removeFailed')))
    }
  }, [apiClient, removing, t])

  const list = accounts
  const apps = oauthApps
  const googleReady = apps?.providers.some((p) => p.provider === 'google' && p.configured) ?? false

  return (
    <div className="appearance-section">
      <SettingSection title={t('calendar.sectionTitle')} description={t('calendar.sectionDesc')}>
        <p className="st-field__hint">{t('calendar.ownerOnly')}</p>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}

        {list !== null && list.length === 0 && <p className="st-field__hint">{t('calendar.noAccountsYet')}</p>}
        {list !== null && list.length > 0 && (
          <ul className="st-form">
            {list.map((account) => (
              <li key={account.id} className="st-actions">
                <CalendarDays size={14} aria-hidden="true" /> <strong>{account.name}</strong>
                {account.needsReauth && (
                  <>
                    {' '}<span className="st-message st-message--error">{t('calendar.accountReauthHint')}</span>{' '}
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => void signIn(account.provider, account.id)}>{t('calendar.reauth')}</Button>
                  </>
                )}
                {' '}
                <Button variant="ghost" size="sm" aria-label={t('calendar.removeAccount', { name: account.name })} onClick={() => setRemoving(account)}>
                  <Trash2 size={14} aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <div className="st-actions">
          <Button variant="primary" disabled={busy || !googleReady} aria-describedby={googleReady ? undefined : 'calendar-signin-hint'} onClick={() => void signIn('google')}>
            {busy ? t('calendar.redirecting') : t('calendar.connectGoogle')}
          </Button>
          <Button size="sm" onClick={() => window.dispatchEvent(new CustomEvent('slatebase:open-calendar'))}>
            {t('calendar.openFromSettings')}
          </Button>
        </div>
        {apps !== null && !googleReady && <p id="calendar-signin-hint" className="st-field__hint">{t('oauthApp.signInNeedsApp')}</p>}
      </SettingSection>

      <SettingSection title={t('oauthApp.sectionTitle')}>
        <OAuthAppSettings
          idPrefix="calendar-oauth"
          providerLabels={{ google: t('mailOAuth.providerGoogle') }}
          apps={apps?.providers ?? null}
          redirectUri={apps?.redirectUri ?? null}
          onSave={saveOAuthApp}
        />
      </SettingSection>

      <ConfirmModal
        open={removing !== null}
        title={removing ? t('calendar.removeAccount', { name: removing.name }) : ''}
        message={removing ? t('calendar.removeConfirm', { name: removing.name }) : ''}
        variant="danger"
        onConfirm={() => void confirmRemove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  )
}
