/**
 * One place for "an action failed and the user should know". Nothing in Slatebase fails silently:
 * every failure leaves a console line, and an action the user triggered also shows a toast.
 */

import { translateNow } from '../i18n'
import { showToast } from '../components/ToastNotification'
import { extractErrorMessage } from './error'

/**
 * Logs a failure that no user action caused (a background refresh, a cache write).
 *
 * @param context - Where it happened, e.g. `'activity'`; shown in brackets
 * @param err - The caught value
 * @param consequence - What the user will notice, e.g. `'the heatmap stays empty'`
 */
export function warnFailure(context: string, err: unknown, consequence?: string): void {
  const tail = consequence ? ` (${consequence})` : ''
  console.warn(`[${context}] ${extractErrorMessage(err, String(err))}${tail}`)
}

/**
 * Logs a failure of something the user just did and tells them with an error toast.
 *
 * @param context - Where it happened, e.g. `'shares'`
 * @param err - The caught value
 */
export function toastFailure(context: string, err: unknown): void {
  warnFailure(context, err)
  showToast('error', translateNow('common.actionFailed', { message: extractErrorMessage(err, String(err)) }))
}

/**
 * Reports a refused clipboard access (permission denied, insecure page): console line plus an error toast.
 *
 * @param err - The rejection of `navigator.clipboard`
 */
export function clipboardFailure(err: unknown): void {
  warnFailure('clipboard', err)
  showToast('error', translateNow('common.clipboardDenied'))
}
