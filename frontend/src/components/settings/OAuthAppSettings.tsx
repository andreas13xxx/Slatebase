/**
 * OAuthAppSettings — the vault owner's own OAuth app (client id + secret) for a "sign in with ..."
 * provider, plus the redirect address to register at the provider. The secret is write-only: it is
 * never shown again, and an empty field keeps the stored one. Used by the calendar and the mail import
 * settings.
 *
 * @module components/settings/OAuthAppSettings
 */
import { useCallback, useState, type FormEvent } from 'react'
import { useTranslation } from '../../i18n'
import type { OAuthAppInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { PasswordInput } from '../PasswordInput'
import { Button } from './ui'

export interface OAuthAppSettingsProps<P extends string> {
  /** Prefix of the element ids, unique per settings section. */
  idPrefix: string
  /** Translated provider name, e.g. "Google". */
  providerLabels: Record<P, string>
  /** Null while loading. */
  apps: OAuthAppInfo<P>[] | null
  /** The address to register at the provider; null when the admin has set no public address. */
  redirectUri: string | null
  /** Saves one provider's app; rejects on failure. An empty client id removes the app. */
  onSave: (provider: P, clientId: string, clientSecret: string | undefined) => Promise<void>
}

interface Draft {
  clientId?: string
  clientSecret: string
}

export function OAuthAppSettings<P extends string>({ idPrefix, providerLabels, apps, redirectUri, onSave }: OAuthAppSettingsProps<P>) {
  const { t } = useTranslation()
  const [drafts, setDrafts] = useState<Partial<Record<P, Draft>>>({})
  const [saving, setSaving] = useState<P | null>(null)
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  const setDraft = (provider: P, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [provider]: { clientSecret: '', ...prev[provider], ...patch } }))

  const copyRedirect = useCallback(async () => {
    if (redirectUri === null) return
    try {
      await navigator.clipboard.writeText(redirectUri)
      setMessage({ kind: 'ok', text: t('oauthApp.copied') })
    } catch {
      setMessage({ kind: 'error', text: t('oauthApp.copyFailed') })
    }
  }, [redirectUri, t])

  const save = async (event: FormEvent, app: OAuthAppInfo<P>) => {
    event.preventDefault()
    const draft = drafts[app.provider]
    const clientId = (draft?.clientId ?? app.clientId).trim()
    const secret = draft?.clientSecret ?? ''
    setSaving(app.provider)
    setMessage(null)
    try {
      await onSave(app.provider, clientId, secret === '' ? undefined : secret)
      setDrafts((prev) => ({ ...prev, [app.provider]: undefined }))
      setMessage({ kind: 'ok', text: t('oauthApp.saved') })
    } catch (err) {
      setMessage({ kind: 'error', text: extractErrorMessage(err, t('oauthApp.saveFailed')) })
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="st-form">
      <p className="st-field__hint">{t('oauthApp.intro')}</p>
      <p className="st-field__hint">{t('oauthApp.guideHint')}</p>

      {redirectUri === null && apps !== null && <p className="st-message st-message--error" role="status">{t('oauthApp.noRedirect')}</p>}
      {redirectUri !== null && (
        <div className="st-field">
          <label htmlFor={`${idPrefix}-redirect`} className="st-field__label">{t('oauthApp.redirectUri')}</label>
          <div className="st-actions">
            <input
              id={`${idPrefix}-redirect`}
              type="text"
              readOnly
              className="st-input"
              value={redirectUri}
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button size="sm" onClick={() => void copyRedirect()}>{t('oauthApp.copy')}</Button>
          </div>
          <p className="st-field__hint">{t('oauthApp.redirectHint')}</p>
        </div>
      )}

      {message && <p className={message.kind === 'ok' ? 'st-message st-message--success' : 'st-message st-message--error'} role={message.kind === 'ok' ? 'status' : 'alert'}>{message.text}</p>}

      {(apps ?? []).map((app) => {
        const draft = drafts[app.provider]
        const label = providerLabels[app.provider]
        return (
          <form key={app.provider} className="st-form" aria-label={t('oauthApp.formLabel', { provider: label })} onSubmit={(e) => void save(e, app)}>
            <p className="st-field__label">{t('oauthApp.title', { provider: label })}</p>
            <div className="st-field">
              <label htmlFor={`${idPrefix}-${app.provider}-id`} className="st-field__label">{t('oauthApp.clientId')}</label>
              <input
                id={`${idPrefix}-${app.provider}-id`}
                type="text"
                autoComplete="off"
                className="st-input"
                value={draft?.clientId ?? app.clientId}
                onChange={(e) => setDraft(app.provider, { clientId: e.target.value })}
              />
            </div>
            <div className="st-field">
              <label htmlFor={`${idPrefix}-${app.provider}-secret`} className="st-field__label">{t('oauthApp.clientSecret')}</label>
              <PasswordInput
                id={`${idPrefix}-${app.provider}-secret`}
                autoComplete="off"
                className="st-input"
                value={draft?.clientSecret ?? ''}
                onChange={(e) => setDraft(app.provider, { clientSecret: e.target.value })}
              />
              <p className="st-field__hint" role="status">{app.secretSet ? t('oauthApp.secretSet') : t('oauthApp.secretMissing')}</p>
            </div>
            <div className="st-actions">
              <Button type="submit" variant="primary" disabled={saving !== null}>{t('oauthApp.save')}</Button>
            </div>
          </form>
        )
      })}
    </div>
  )
}
