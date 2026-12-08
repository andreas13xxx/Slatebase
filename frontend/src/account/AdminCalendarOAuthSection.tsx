import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from '../i18n'
import type { IApiClient, CalendarOAuthProviderAdminInfo } from '../api'
import { extractErrorMessage } from '../utils/error'
import { SettingSection, Button } from '../components/settings/ui'
import { PasswordInput } from '../components/PasswordInput'
import './account.css'

export interface AdminCalendarOAuthSectionProps {
  apiClient: Pick<IApiClient, 'getAdminCalendarOAuthProviders' | 'setAdminCalendarOAuthProvider'>
}

/**
 * Admin: the Google app credentials behind "connect Google account" for calendars.
 * The secret is write-only; an empty secret field keeps the stored one.
 */
export function AdminCalendarOAuthSection({ apiClient }: AdminCalendarOAuthSectionProps) {
  const { t } = useTranslation()
  const [provider, setProvider] = useState<CalendarOAuthProviderAdminInfo | null>(null)
  const [redirectUri, setRedirectUri] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [clientId, setClientId] = useState<string | null>(null)
  const [clientSecret, setClientSecret] = useState('')
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    apiClient.getAdminCalendarOAuthProviders()
      .then((result) => {
        if (cancelled) return
        setProvider(result.providers.find((p) => p.provider === 'google') ?? null)
        setRedirectUri(result.redirectUri)
        setLoaded(true)
      })
      .catch((err: unknown) => { if (!cancelled) setMessage({ kind: 'error', text: extractErrorMessage(err, t('calendar.adminLoadFailed')) }) })
    return () => { cancelled = true }
  }, [apiClient, t])

  const save = useCallback(async () => {
    if (!provider) return
    setSaving(true)
    setMessage(null)
    try {
      const updated = await apiClient.setAdminCalendarOAuthProvider('google', (clientId ?? provider.clientId).trim(), clientSecret === '' ? undefined : clientSecret)
      setProvider(updated)
      setClientId(null)
      setClientSecret('')
      setMessage({ kind: 'ok', text: t('calendar.adminSaved') })
    } catch (err) {
      setMessage({ kind: 'error', text: extractErrorMessage(err, t('calendar.adminSaveFailed')) })
    } finally {
      setSaving(false)
    }
  }, [apiClient, provider, clientId, clientSecret, t])

  return (
    <SettingSection title={t('calendar.adminTitle')} description={t('calendar.adminHint')}>
      {redirectUri === null && loaded && <p className="settings-error" role="status">{t('calendar.adminNoRedirect')}</p>}
      {redirectUri !== null && (
        <div className="account-field">
          <label htmlFor="calendar-oauth-redirect">{t('calendar.adminRedirect')}</label>
          <input id="calendar-oauth-redirect" type="text" readOnly value={redirectUri} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      {message && <p className={message.kind === 'ok' ? 'settings-success' : 'settings-error'} role={message.kind === 'ok' ? 'status' : 'alert'}>{message.text}</p>}
      {provider && (
        <form className="account-form" aria-label="Google" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <div className="account-field">
            <label htmlFor="calendar-oauth-google-id">{t('calendar.adminClientId')}</label>
            <input id="calendar-oauth-google-id" type="text" autoComplete="off" value={clientId ?? provider.clientId} onChange={(e) => setClientId(e.target.value)} />
          </div>
          <div className="account-field">
            <label htmlFor="calendar-oauth-google-secret">{t('calendar.adminClientSecret')}</label>
            <PasswordInput id="calendar-oauth-google-secret" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
            {provider.secretSet && <span className="settings-field-hint">{t('calendar.adminSecretSet')}</span>}
          </div>
          <div className="account-form-actions">
            <Button type="submit" variant="primary" disabled={saving}>{t('calendar.adminSave')}</Button>
          </div>
        </form>
      )}
    </SettingSection>
  )
}
