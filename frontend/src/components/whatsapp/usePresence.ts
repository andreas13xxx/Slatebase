/**
 * Presence of the open chat's person. The first answer is usually empty (the server subscribes to the
 * person's presence on that call), so it is asked again soon, then at a slow pace while the chat stays open.
 */
import { useEffect, useState } from 'react'
import type { IApiClient, WhatsAppPresenceInfo } from '../../api'

const RETRY_MS = 3_000
const REFRESH_MS = 30_000

export function usePresence(apiClient: IApiClient | null, chatId: string | null, isGroup: boolean): WhatsAppPresenceInfo | null {
  const [state, setState] = useState<{ chatId: string; presence: WhatsAppPresenceInfo | null } | null>(null)

  useEffect(() => {
    if (!apiClient || chatId === null || isGroup) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      apiClient.getWhatsAppPresence(chatId)
        .then((presence) => {
          if (cancelled) return
          setState({ chatId, presence })
          timer = setTimeout(read, presence === null ? RETRY_MS : REFRESH_MS)
        })
        .catch((err: unknown) => {
          // The line under the name is a nicety: a failed read is logged and retried slowly, never shown as an error.
          console.warn('WhatsApp: the presence could not be read', err)
          if (!cancelled) timer = setTimeout(read, REFRESH_MS)
        })
    }
    read()
    return () => { cancelled = true; if (timer) clearTimeout(timer) }
  }, [apiClient, chatId, isGroup])

  return state !== null && state.chatId === chatId && !isGroup ? state.presence : null
}
