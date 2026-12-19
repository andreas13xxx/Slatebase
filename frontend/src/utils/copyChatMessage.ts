import { showToast } from '../components/ToastNotification'
import { translateNow } from '../i18n'

/**
 * Copies the text of one chat message to the clipboard and tells the user what happened:
 * a success toast, or an error toast that names the reason (no clipboard, or the browser refused).
 */
export async function copyChatMessage(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) {
    showToast('error', translateNow('chat.copyFailed', { reason: translateNow('chat.copyNoClipboard') }))
    return
  }
  try {
    await navigator.clipboard.writeText(text)
    showToast('success', translateNow('chat.copied'))
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : translateNow('chat.copyRefused')
    showToast('error', translateNow('chat.copyFailed', { reason: detail }))
  }
}
