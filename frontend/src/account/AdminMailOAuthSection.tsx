import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from '../i18n'
import type { IApiClient, MailOAuthProviderAdminInfo, MailOAuthProviderId } from '../api'
import { extractErrorMessage } from '../utils/error'
import { SettingSection, Button } from '../components/settings/ui'
import { PasswordInput } from '../components/PasswordInput'
import './account.css'

export interface AdminMailOAuthSectionProps {
  apiClient: Pick<IApiClient, 'getAdminMailOAuthProviders' | 'setAdminMailOAuthProvider'>
}

interface Draft {
  clientId: string
  clientSecret: string
}

/**
 * Admin: the Google / Microsoft app credentials behind "sign in with ..." for mail accounts.
 * The secret is write-only; an empty secret field keeps the stored one.
 */
export function AdminMailOAuthSection({ apiClient }: AdminMailOAuthSectionProps) {
  const { t } = useTranslation()
  const [providers, setProviders] = useState<MailOAuthProviderAdminInfo[] | null>(null)
  const [redirectUri, setRedirectUri] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Partial<Record<MailOAuthProviderId, Draft>>>({})
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [saving, setSaving] = useState<MailOAuthProviderId | null>(null)

  useEffect(() => {
    let cancelled = false
    apiClient.getAdminMailOAuthProviders()
      .then((result) => {
        if (cancelled) return
        setProviders(result.providers)
        setRedirectUri(result.redirectUri)
      })
      .catch((err: unknown) => { if (!cancelled) setMessage({ kind: 'error', text: extractErrorMessage(err, t('mailOAuth.saveFailed')) }) })
    return () => { cancelled = true }
  }, [apiClient, t])

  const save = useCallback(async (provider: MailOAuthProviderId, current: MailOAuthProviderAdminInfo) => {
    const draft = drafts[provider]
    const clientId = (draft?.clientId ?? current.clientId).trim()
    const secret = draft?.clientSecret ?? ''
    setSaving(provider)
    setMessage(null)
    try {
      const updated = await apiClient.setAdminMailOAuthProvider(provider, clientId, secret === '' ? undefined : secret)
      setProviders((prev) => (prev ?? []).map((p) => (p.provider === provider ? updated : p)))
      setDrafts((prev) => ({ ...prev, [provider]: undefined }))
      setMessage({ kind: 'ok', text: t('mailOAuth.saved') })
    } catch (err) {
      setMessage({ kind: 'error', text: extractErrorMessage(err, t('mailOAuth.saveFailed')) })
    } finally {
      setSaving(null)
    }
  }, [apiClient, drafts, t])

  return (
    <SettingSection title={t('mailOAuth.adminTitle')} description={t('mailOAuth.adminIntro')}>
      {redirectUri === null && providers !== null && <p className="settings-error" role="status">{t('mailOAuth.noRedirect')}</p>}
      {redirectUri !== null && (
        <div className="account-field">
          <label htmlFor="mail-oauth-redirect">{t('mailOAuth.redirectUri')}</label>
          <input id="mail-oauth-redirect" type="text" readOnly value={redirectUri} onFocus={(e) => e.currentTarget.select()} />
        </div>
      )}
      {message && <p className={message.kind === 'ok' ? 'settings-success' : 'settings-error'} role={message.kind === 'ok' ? 'status' : 'alert'}>{message.text}</p>}
      {(providers ?? []).map((p) => {
        const draft = drafts[p.provider]
        const label = t(p.provider === 'google' ? 'mailOAuth.providerGoogle' : 'mailOAuth.providerMicrosoft')
        return (
          <form
            key={p.provider}
            className="account-form"
            aria-label={label}
            onSubmit={(e) => { e.preventDefault(); void save(p.provider, p) }}
          >
            <h4>{label}</h4>
            <div className="account-field">
              <label htmlFor={`mail-oauth-${p.provider}-id`}>{t('mailOAuth.clientId')}</label>
              <input
                id={`mail-oauth-${p.provider}-id`}
                type="text"
                autoComplete="off"
                value={draft?.clientId ?? p.clientId}
                onChange={(e) => setDrafts((prev) => ({ ...prev, [p.provider]: { clientId: e.target.value, clientSecret: draft?.clientSecret ?? '' } }))}
              />
            </div>
            <div className="account-field">
              <label htmlFor={`mail-oauth-${p.provider}-secret`}>{t('mailOAuth.clientSecret')}</label>
              <PasswordInput
                id={`mail-oauth-${p.provider}-secret`}
                autoComplete="off"
                value={draft?.clientSecret ?? ''}
                onChange={(e) => setDrafts((prev) => ({ ...prev, [p.provider]: { clientId: draft?.clientId ?? p.clientId, clientSecret: e.target.value } }))}
              />
              {p.secretSet && <span className="settings-field-hint">{t('mailOAuth.secretStored')}</span>}
            </div>
            <div className="account-form-actions">
              <Button type="submit" variant="primary" disabled={saving !== null}>{t('mailOAuth.save')}</Button>
            </div>
          </form>
        )
      })}
    </SettingSection>
  )
}
