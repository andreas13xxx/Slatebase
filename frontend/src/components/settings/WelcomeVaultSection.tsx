import { useState } from 'react'
import { useTranslation } from '../../i18n'
import { useAppContext, loadVaults } from '../../state'
import { showToast } from '../ToastNotification'
import { extractErrorMessage } from '../../utils/error'
import { notifyWelcomeVaultCreated } from '../../utils/welcomeVaultNotice'
import type { IApiClient } from '../../api'
import { SettingSection, Button } from './ui'

/** Props for the WelcomeVaultSection component. */
export interface WelcomeVaultSectionProps {
  /** API client instance for making welcome vault requests. */
  apiClient: IApiClient
}

/**
 * Section in the account settings that allows the user to create a welcome/tutorial vault.
 * Calls POST /api/v1/welcome-vault and shows success/error toast.
 * On success, refreshes the vault list so the new vault appears in the explorer.
 */
export function WelcomeVaultSection({ apiClient }: WelcomeVaultSectionProps) {
  const { t } = useTranslation()
  const { dispatch } = useAppContext()
  const [loading, setLoading] = useState(false)

  /** Handles the create welcome vault button click. */
  async function handleCreateWelcomeVault(): Promise<void> {
    setLoading(true)
    try {
      const result = await apiClient.createWelcomeVault()
      notifyWelcomeVaultCreated(result, t)
      // Refresh the vault list so the new vault appears in the explorer
      await loadVaults(dispatch, apiClient)
    } catch (err: unknown) {
      showToast('error', extractErrorMessage(err, t('profile.welcomeVaultError')))
    } finally {
      setLoading(false)
    }
  }

  return (
    <SettingSection title={t('profile.createWelcomeVault')} description={t('profile.createWelcomeVaultDescription')}>
      <div className="st-actions">
        <Button variant="primary" onClick={handleCreateWelcomeVault} disabled={loading}>
          {loading ? t('profile.creatingWelcomeVault') : t('profile.createWelcomeVault')}
        </Button>
      </div>
    </SettingSection>
  )
}
