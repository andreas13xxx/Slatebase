/**
 * OwnTracksPlaces — the settings block for the known places: a button that opens the places tab, and the
 * action that writes every day again. Part of the OwnTracks settings; the vault owner's alone.
 *
 * @module components/settings/OwnTracksPlaces
 */
import { useCallback, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import type { IApiClient, OwnTracksStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { SettingSection, Button } from './ui'

interface Props {
  vaultId: string
  apiClient: IApiClient
  status: OwnTracksStatusInfo | null
  onRewriteStarted: () => void
}

export function OwnTracksPlaces({ vaultId, apiClient, status, onRewriteStarted }: Props) {
  const { t } = useTranslation()
  const [rewriteError, setRewriteError] = useState<string | null>(null)

  const handleRewrite = useCallback(async () => {
    setRewriteError(null)
    try {
      const { total } = await apiClient.rewriteOwnTracksDays(vaultId)
      showToast('success', translateNow('owntracks.rewriteStarted', { n: total }))
      onRewriteStarted()
    } catch (err: unknown) {
      setRewriteError(extractErrorMessage(err, translateNow('owntracks.rewriteFailed')))
    }
  }, [apiClient, vaultId, onRewriteStarted])

  const rewrite = status?.rewrite ?? null

  return (
    <>
      <SettingSection title={t('owntracks.placesTitle')} description={t('owntracks.placesDesc')}>
        <div className="st-actions">
          <Button variant="primary" onClick={() => window.dispatchEvent(new CustomEvent('slatebase:open-owntracks-places'))}>
            {t('owntracks.placesOpen')}
          </Button>
        </div>
      </SettingSection>

      <SettingSection title={t('owntracks.rewriteTitle')} description={t('owntracks.rewriteDesc')}>
        {rewriteError && <p className="st-message st-message--error" role="alert">{rewriteError}</p>}
        <div role="status" aria-live="polite">
          {rewrite?.running && <p>{t('owntracks.rewriteRunning', { done: rewrite.done, total: rewrite.total })}</p>}
          {rewrite && !rewrite.running && <p>{t('owntracks.rewriteDone', { total: rewrite.total })}</p>}
        </div>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleRewrite()} disabled={rewrite?.running === true}>{t('owntracks.rewriteStart')}</Button>
        </div>
      </SettingSection>
    </>
  )
}
