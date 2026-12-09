import { useEffect, useState } from 'react'
import type { IApiClient, SessionInfo } from '../api'
import { useTranslation } from '../i18n'
import { Monitor, LogOut, RefreshCw } from 'lucide-react'
import { extractErrorMessage } from '../utils/error'
import { Button, SettingSection, SettingsPageHeading } from './settings/ui'
import './SessionsPage.css'

export interface SessionsPageProps {
  apiClient: IApiClient
}

function findCurrentSessionId(sessions: SessionInfo[]): string | null {
  if (sessions.length === 0) return null
  let mostRecent = sessions[0]!
  for (const session of sessions) {
    if (session.createdAt > mostRecent.createdAt) mostRecent = session
  }
  return mostRecent.sessionId
}

/**
 * Session management page — redesigned with modern card layout.
 */
export function SessionsPage({ apiClient }: SessionsPageProps) {
  const { t, locale } = useTranslation()
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pendingAction, setPendingAction] = useState<string | null>(null)

  function formatDateTime(isoString: string): string {
    return new Date(isoString).toLocaleString(locale === 'de' ? 'de-DE' : 'en-US', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    })
  }

  async function loadSessions(): Promise<void> {
    setIsLoading(true)
    setError(null)
    try {
      setSessions(await apiClient.getSessions())
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('sessions.loadError')))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => { void loadSessions() }, []) // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/set-state-in-effect

  async function handleInvalidate(sessionId: string): Promise<void> {
    setPendingAction(sessionId)
    setError(null)
    try {
      await apiClient.invalidateSession(sessionId)
      await loadSessions()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('sessions.invalidateError')))
    } finally { setPendingAction(null) }
  }

  async function handleInvalidateAll(): Promise<void> {
    setPendingAction('all-other')
    setError(null)
    try {
      await apiClient.invalidateAllOtherSessions()
      await loadSessions()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, t('sessions.invalidateAllError')))
    } finally { setPendingAction(null) }
  }

  const currentSessionId = findCurrentSessionId(sessions)
  const hasOtherSessions = sessions.filter((s) => s.sessionId !== currentSessionId).length > 0

  return (
    <div className="appearance-section">
      <SettingsPageHeading>{t('sessions.title')}</SettingsPageHeading>

      <SettingSection>
        <div className="st-actions">
          <Button
            size="sm"
            onClick={() => void loadSessions()}
            disabled={isLoading}
            title={t('sessions.refresh')}
            aria-label={t('sessions.refresh')}
          >
            <RefreshCw size={13} aria-hidden="true" />
          </Button>
        </div>

        {error && <p className="st-message st-message--error" role="alert">{error}</p>}

        {isLoading ? (
          <p className="st-field__hint">{t('sessions.loading')}</p>
        ) : sessions.length === 0 ? (
          <p className="st-field__hint">{t('sessions.empty')}</p>
        ) : (
          <>
            <ul className="sessions-list" aria-label={t('sessions.ariaLabel')}>
              {sessions.map((session) => {
                const isCurrent = session.sessionId === currentSessionId
                return (
                  <li key={session.sessionId} className={`sessions-item${isCurrent ? ' sessions-item--current' : ''}`}>
                    <Monitor size={18} className="sessions-item-icon" aria-hidden="true" />
                    <div className="sessions-item-info">
                      <div className="sessions-item-agent" title={session.userAgent}>
                        {session.userAgent.length > 60 ? session.userAgent.slice(0, 60) + '…' : session.userAgent}
                      </div>
                      <div className="sessions-item-meta">
                        IP: {session.ipAddress} · {t('sessions.created')}: {formatDateTime(session.createdAt)} · {t('sessions.active')}: {formatDateTime(session.lastActivity)}
                      </div>
                    </div>
                    {isCurrent ? (
                      <span className="sessions-current-badge">{t('sessions.currentSession')}</span>
                    ) : (
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void handleInvalidate(session.sessionId)}
                        disabled={pendingAction !== null}
                        aria-label={t('sessions.endSessionAriaLabel')}
                      >
                        {pendingAction === session.sessionId ? t('sessions.endingSession') : t('sessions.endSession')}
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>

            {hasOtherSessions && (
              <div className="st-actions">
                <Button
                  variant="danger"
                  onClick={() => void handleInvalidateAll()}
                  disabled={pendingAction !== null}
                >
                  <LogOut size={14} aria-hidden="true" />
                  {pendingAction === 'all-other' ? t('sessions.endingAllOther') : t('sessions.endAllOther')}
                </Button>
              </div>
            )}
          </>
        )}
      </SettingSection>
    </div>
  )
}
