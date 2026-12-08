/**
 * CalendarOAuthCallbackPage — where the browser lands after a Google calendar sign-in.
 * Hands code + state to the server once, shows the outcome, and returns to the app.
 */

import { useEffect, useState } from 'react'
import { useTranslation } from '../../i18n'
import type { TranslationKey } from '../../i18n'
import type { IApiClient } from '../../api'
import { SlatebaseLogo } from '../SlatebaseLogo'
import { clearPendingCalendarOAuth, type PendingCalendarOAuth } from '../../oauth/pendingCalendarOAuth'
import '../../account/account.css'

export interface CalendarOAuthCallbackPageProps {
  apiClient: Pick<IApiClient, 'completeCalendarOAuth'>
  pending: PendingCalendarOAuth
  /** Leaves the page (back to the app). */
  onDone: () => void
}

type Phase =
  | { kind: 'working' }
  | { kind: 'done'; name: string }
  | { kind: 'failed'; messageKey: TranslationKey }

/** One completion per `state`: a repeated effect run (StrictMode) must reuse the call, the server accepts a state once. */
const inFlight = new Map<string, ReturnType<IApiClient['completeCalendarOAuth']>>()

const ERROR_KEYS: Record<string, TranslationKey> = {
  CALENDAR_OAUTH_STATE_INVALID: 'calendar.stateInvalid',
  CALENDAR_OAUTH_DUPLICATE: 'calendar.duplicate',
  CALENDAR_OAUTH_ACCOUNT_MISMATCH: 'calendar.mismatch',
  CALENDAR_OAUTH_NOT_CONFIGURED: 'calendar.notConfigured',
}

export function CalendarOAuthCallbackPage({ apiClient, pending, onDone }: CalendarOAuthCallbackPageProps) {
  const { t } = useTranslation()
  const failure: Phase | null = pending.error !== null
    ? { kind: 'failed', messageKey: 'calendar.denied' }
    : pending.code === null || pending.state === null
      ? { kind: 'failed', messageKey: 'calendar.failed' }
      : null
  const [result, setResult] = useState<Phase>({ kind: 'working' })
  const phase = failure ?? result

  useEffect(() => {
    if (failure !== null || pending.code === null || pending.state === null) return
    let cancelled = false
    // The code is spent now; a reload must not offer it again.
    clearPendingCalendarOAuth()
    let call = inFlight.get(pending.state)
    if (!call) {
      call = apiClient.completeCalendarOAuth(pending.state, pending.code)
      inFlight.set(pending.state, call)
    }
    call
      .then(({ account }) => { if (!cancelled) setResult({ kind: 'done', name: account.name }) })
      .catch((err: unknown) => {
        if (cancelled) return
        const code = (err as { code?: unknown }).code
        setResult({ kind: 'failed', messageKey: (typeof code === 'string' && ERROR_KEYS[code]) || 'calendar.failed' })
      })
    return () => { cancelled = true }
    // `failure` is derived from `pending`, which is fixed for the page's lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient, pending])

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo">
          <SlatebaseLogo size={36} className="login-logo-icon" />
          <span className="login-logo-text">Slatebase</span>
        </div>
        <h1 className="login-title">{t('calendar.pageTitle')}</h1>
        {phase.kind === 'working' && <p className="login-info" role="status">{t('calendar.working')}</p>}
        {phase.kind === 'done' && <p className="login-success" role="status">{t('calendar.done', { name: phase.name })}</p>}
        {phase.kind === 'failed' && <p className="login-error" role="alert">{t(phase.messageKey)}</p>}
        {phase.kind !== 'working' && (
          <p className="login-links">
            <button type="button" className="login-link-button" onClick={onDone}>{t('calendar.continue')}</button>
          </p>
        )}
      </div>
    </div>
  )
}
