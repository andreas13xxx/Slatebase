import type { TranslateFn } from '../i18n'
import { showToast } from '../components/ToastNotification'
import type { WelcomeVaultResult } from '../types'

/**
 * Text for the warning shown when a welcome vault was created but its template copy is incomplete
 * (the server keeps the vault and says why). Null when the copy was complete.
 */
export function welcomeVaultIncompleteMessage(result: WelcomeVaultResult, t: TranslateFn): string | null {
  const incomplete = result.incomplete
  if (incomplete === undefined) return null
  const params = { name: result.vaultName, reason: incomplete.reason }
  if (incomplete.missingFiles === null) return t('profile.welcomeVaultIncompleteUnknown', params)
  if (incomplete.missingFiles === 1) return t('profile.welcomeVaultIncompleteOne', params)
  return t('profile.welcomeVaultIncomplete', { ...params, count: incomplete.missingFiles })
}

/** An incomplete vault is a warning the user must be able to read to the end. */
const INCOMPLETE_TOAST_MS = 20_000

/** Success toast after a welcome vault was created; a warning with the concrete reason when its template copy is incomplete. */
export function notifyWelcomeVaultCreated(result: WelcomeVaultResult, t: TranslateFn): void {
  const incomplete = welcomeVaultIncompleteMessage(result, t)
  if (incomplete === null) showToast('success', t('profile.welcomeVaultCreated', { name: result.vaultName }))
  else showToast('warning', incomplete, INCOMPLETE_TOAST_MS)
}
