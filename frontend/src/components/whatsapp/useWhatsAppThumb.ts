/**
 * useWhatsAppThumb — the small preview picture of a message as an object URL (`url` is `null` while it loads or
 * when it cannot be fetched; then `failed` is true and the caller shows its fallback). Fetched with the session.
 *
 * @module components/whatsapp/useWhatsAppThumb
 */
import { useEffect, useState } from 'react'
import { useAppContext } from '../../state'

export function useWhatsAppThumb(chatId: string, messageId: string, enabled: boolean): { url: string | null; failed: boolean } {
  const { apiClient } = useAppContext()
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!apiClient || !enabled) return
    let cancelled = false
    let objectUrl: string | null = null
    apiClient.fetchWhatsAppThumb(chatId, messageId)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch(() => { if (!cancelled) setFailed(true) })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      setUrl(null)
      setFailed(false)
    }
  }, [apiClient, chatId, messageId, enabled])

  return { url, failed }
}
