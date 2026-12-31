/**
 * usePreviewReload — the "reload previews" run of the open chat: starts it, follows it while it runs, and turns
 * its end into a text that names the concrete reason (WhatsApp only holds a limited history, the phone may be off).
 * `onProgress` is called when previews were filled, so the caller can read the messages again.
 *
 * @module components/whatsapp/usePreviewReload
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { translateNow } from '../../i18n'
import { useAppContext } from '../../state'
import type { WhatsAppPreviewReloadInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'

const POLL_MS = 3_000

/** The text for a run: its progress while it runs, the reason when it ended. */
export function previewReloadText(run: WhatsAppPreviewReloadInfo): string {
  const params = { filled: run.filled, missing: run.missing, detail: run.detail ?? '' }
  if (run.state === 'running') return translateNow('whatsapp.reloadRunning', params)
  switch (run.reason) {
    case 'none_missing': return translateNow('whatsapp.reloadNoneMissing')
    case 'all_filled': return translateNow('whatsapp.reloadAllFilled', params)
    case 'no_more_history': return translateNow('whatsapp.reloadNoMoreHistory', params)
    case 'phone_silent': return translateNow('whatsapp.reloadPhoneSilent')
    case 'not_connected': return translateNow('whatsapp.reloadNotConnected')
    case 'request_failed': return translateNow('whatsapp.reloadRequestFailed', params)
    case 'busy': return translateNow('whatsapp.reloadBusy')
    case 'cooldown': return translateNow('whatsapp.reloadCooldown', params)
    default: return ''
  }
}

export function usePreviewReload(chatId: string | null, onProgress: (chatId: string) => void): {
  run: WhatsAppPreviewReloadInfo | null
  error: string | null
  start: () => void
} {
  const { apiClient } = useAppContext()
  // The state belongs to the chat it was made for: another chat shows nothing of it.
  const [state, setState] = useState<{ chat: string; run: WhatsAppPreviewReloadInfo | null; error: string | null } | null>(null)
  const chatNow = useRef<string | null>(chatId)
  const lastFilled = useRef(0)
  const progress = useRef(onProgress)
  useEffect(() => { chatNow.current = chatId; progress.current = onProgress })
  const mine = state !== null && state.chat === chatId ? state : null
  const run = mine?.run ?? null
  const error = mine?.error ?? null

  const apply = useCallback((chat: string, next: WhatsAppPreviewReloadInfo) => {
    if (chatNow.current !== chat) return
    setState({ chat, run: next, error: null })
    if (next.filled !== lastFilled.current || next.state === 'done') progress.current(chat)
    lastFilled.current = next.filled
  }, [])

  const fail = useCallback((chat: string, err: unknown) => {
    if (chatNow.current === chat) setState((current) => ({ chat, run: current?.chat === chat ? current.run : null, error: extractErrorMessage(err, translateNow('whatsapp.reloadFailed')) }))
  }, [])

  const start = useCallback(() => {
    if (!apiClient || chatId === null) return
    const chat = chatId
    lastFilled.current = 0
    apiClient.reloadWhatsAppPreviews(chat)
      .then((next) => apply(chat, next))
      .catch((err: unknown) => fail(chat, err))
  }, [apiClient, chatId, apply, fail])

  // A run goes on in the backend while another chat is open or the page was reloaded: ask once when the chat opens.
  useEffect(() => {
    if (!apiClient || chatId === null) return
    const chat = chatId
    lastFilled.current = 0
    apiClient.getWhatsAppPreviewReload(chat)
      .then((next) => { if (next.state !== 'idle') apply(chat, next) })
      .catch((err: unknown) => fail(chat, err))
  }, [apiClient, chatId, apply, fail])

  const running = run?.state === 'running'
  useEffect(() => {
    if (!apiClient || chatId === null || !running) return
    const chat = chatId
    const timer = setInterval(() => {
      apiClient.getWhatsAppPreviewReload(chat)
        .then((next) => apply(chat, next))
        .catch((err: unknown) => fail(chat, err))
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [apiClient, chatId, running, apply, fail])

  return { run, error, start }
}
