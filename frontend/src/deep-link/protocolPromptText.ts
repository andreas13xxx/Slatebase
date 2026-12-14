/**
 * The wording of the confirmation dialog for a link waiting on the user's yes: a plugin handler or
 * one of the built-in write actions (`new`, `daily`, `unique`).
 *
 * @module deep-link/protocolPromptText
 */

import type { useTranslation } from '../i18n'
import { describeDailyRequest, describeUniqueRequest } from './uriActions'
import { describeNewRequest } from './uriNew'
import type { ProtocolActionPrompt } from './useProtocolAction'

/** Title, message and confirm label of the dialog for `prompt`. */
export function protocolPromptTexts(
  prompt: ProtocolActionPrompt,
  t: ReturnType<typeof useTranslation>['t'],
): { title: string; message: string; confirmLabel: string } {
  if (prompt.newRequest) {
    return { title: t('deepLink.newTitle'), message: describeNewRequest(prompt.newRequest, t), confirmLabel: t('deepLink.newRun') }
  }
  if (prompt.dailyRequest) {
    return { title: t('deepLink.dailyTitle'), message: describeDailyRequest(prompt.dailyRequest, t), confirmLabel: t('deepLink.dailyRun') }
  }
  if (prompt.uniqueRequest) {
    return { title: t('deepLink.uniqueTitle'), message: describeUniqueRequest(prompt.uniqueRequest, t), confirmLabel: t('deepLink.uniqueRun') }
  }
  return {
    title: t('deepLink.protocolTitle'),
    message: t('deepLink.protocolMessage', {
      plugin: prompt.pluginId ?? '',
      action: prompt.request.action,
      params: Object.entries(prompt.request.params).map(([k, v]) => `${k} = ${v.length > 200 ? `${v.slice(0, 200)}…` : v}`).join('\n') || '–',
    }),
    confirmLabel: t('deepLink.protocolRun'),
  }
}
