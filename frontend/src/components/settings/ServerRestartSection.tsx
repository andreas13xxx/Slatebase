/**
 * ServerRestartSection — Restart server section for the unified settings panel.
 * Shows a warning about server restart and a button to trigger it with confirmation.
 *
 * @module components/settings/ServerRestartSection
 */

import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { ConfirmModal } from '../ConfirmModal'
import type { IApiClient } from '../../api'
import { SettingSection, Button } from './ui'

/** Props for the ServerRestartSection component. */
export interface ServerRestartSectionProps {
  /** API client instance for making admin requests. */
  apiClient: IApiClient
}

/**
 * Builds auth headers for the restart request.
 */
function buildAuthHeaders(apiClient: IApiClient): Record<string, string> {
  const headers: Record<string, string> = {}
  const csrfToken = apiClient.getCsrfToken()
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken
  }
  return headers
}

/**
 * Server restart section component.
 * Displays a warning and a button to restart the server with confirmation modal.
 */
export function ServerRestartSection({ apiClient }: ServerRestartSectionProps) {
  const { t } = useTranslation()

  const [isRestarting, setIsRestarting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleRestartConfirmed(): Promise<void> {
    setConfirmOpen(false)
    setMessage(null)
    setError(null)
    setIsRestarting(true)

    try {
      const response = await fetch('/api/v1/admin/restart', {
        method: 'POST',
        headers: buildAuthHeaders(apiClient),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => ({ message: t('admin.config.restartError') }))
        throw new Error(body.message ?? `HTTP ${response.status}`)
      }
      setMessage(t('admin.config.restartSuccess'))
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : t('admin.config.unknownError'))
    } finally {
      setIsRestarting(false)
    }
  }

  return (
    <>
      <SettingSection variant="danger" title={t('admin.config.restart')} description={t('admin.config.dangerDesc')}>
        {message && <p className="st-message st-message--success" role="status">{message}</p>}
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}

        <div className="st-actions">
          <Button
            variant="danger"
            onClick={() => setConfirmOpen(true)}
            disabled={isRestarting}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {isRestarting ? t('admin.config.restarting') : t('admin.config.restart')}
          </Button>
        </div>
      </SettingSection>

      <ConfirmModal
        open={confirmOpen}
        title={t('admin.config.restart')}
        message={t('admin.config.restartConfirm')}
        confirmLabel={t('admin.config.restart')}
        variant="danger"
        onConfirm={handleRestartConfirmed}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  )
}
