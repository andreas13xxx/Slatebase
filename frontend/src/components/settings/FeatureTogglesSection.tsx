import { useEffect } from 'react'
import { useTranslation, type TranslationKey } from '../../i18n'
import type { IApiClient } from '../../api'
import { useFeatureContext } from '../../state/featureContext'
import { loadFeatures, toggleFeature } from '../../state/featureActions'
import { AlertTriangle, AlertCircle } from 'lucide-react'
import { SettingSection, SettingRow, Button } from './ui'

/** Props for the FeatureTogglesSection component. */
export interface FeatureTogglesSectionProps {
  /** API client instance for making feature toggle requests. */
  apiClient: IApiClient
}

/**
 * Extra per-feature warnings shown beneath the description. Currently only the
 * voice-transcription feature, whose real cost (compute/GPU) and prerequisite
 * (a configured Whisper backend) an admin must understand before enabling it.
 */
const FEATURE_WARNINGS: Record<string, TranslationKey> = {
  'voice-transcription': 'settingsUi.voiceWarning',
}

/**
 * Self-contained feature toggles section for the unified Settings panel.
 * Renders the list of feature toggles with on/off switches, optimistic updates,
 * and rollback on failure. Reads/writes the global FeatureContext directly via
 * the shared loadFeatures()/toggleFeature() action creators — this is also
 * what App.tsx's isEnabled() gating reads from, so an admin toggling a
 * feature here takes effect app-wide immediately, without a page reload.
 *
 * Extracted from AdminConfigPage. No outer layout wrapper — intended to be
 * placed inside SettingsContent.
 */
export function FeatureTogglesSection({ apiClient }: FeatureTogglesSectionProps) {
  const { t } = useTranslation()
  const { state, dispatch: featureDispatch } = useFeatureContext()

  useEffect(() => {
    void loadFeatures(featureDispatch, apiClient)
  }, [featureDispatch, apiClient])

  // A load failure leaves `features` empty; a toggle failure happens after a
  // successful load, so `features` is non-empty. Both share `state.error`.
  const loadFailed = state.error !== null && state.features.length === 0
  const toggleFailed = state.error !== null && state.features.length > 0

  if (state.isLoading) {
    return (
      <SettingSection>
        <p className="st-message" role="status">{t('settingsUi.loading')}</p>
      </SettingSection>
    )
  }

  if (loadFailed) {
    return (
      <SettingSection>
        <p className="st-message st-message--error" role="alert">
          <AlertCircle size={14} aria-hidden="true" /> {state.error}
        </p>
        <div className="st-actions">
          <Button onClick={() => void loadFeatures(featureDispatch, apiClient)}>
            {t('settingsUi.retry')}
          </Button>
        </div>
      </SettingSection>
    )
  }

  return (
    <SettingSection>
      {toggleFailed && (
        <div className="st-message st-message--error st-actions">
          <AlertCircle size={14} aria-hidden="true" />
          <span>{state.error}</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => featureDispatch({ type: 'FEATURE_ERROR_CLEARED' })}
            aria-label={t('settingsUi.close')}
          >
            ×
          </Button>
        </div>
      )}
      {state.features.map(feature => {
        const inputId = `feature-toggle-${feature.name}`
        return (
          <div key={feature.name}>
            <SettingRow label={feature.name} htmlFor={inputId} hint={feature.description}>
              <input
                id={inputId}
                type="checkbox"
                checked={feature.enabled}
                onChange={() => void toggleFeature(featureDispatch, apiClient, feature.name, !feature.enabled, feature.enabled)}
                aria-label={`${feature.name} ${feature.enabled ? 'deaktivieren' : 'aktivieren'}`}
              />
            </SettingRow>
            {feature.type === 'cold' && (
              <p className="setting-row__hint">
                <AlertTriangle size={12} aria-hidden="true" /> {t('settingsUi.restartRequired')}
              </p>
            )}
            {FEATURE_WARNINGS[feature.name] && (
              <p className="setting-row__hint" role="note">
                <AlertTriangle size={12} aria-hidden="true" /> {t(FEATURE_WARNINGS[feature.name]!)}
              </p>
            )}
          </div>
        )
      })}
    </SettingSection>
  )
}
