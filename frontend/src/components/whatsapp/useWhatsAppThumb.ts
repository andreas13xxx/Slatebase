/**
 * useWhatsAppThumb — the small preview picture of a message as an object URL (`null` while it loads or
 * when it cannot be fetched; the preview is a nicety, so a failure shows no error). Fetched with the session.
 *
 * @module components/whatsapp/useWhatsAppThumb
 */
import { useEffect, useState } from 'react'
import { useAppContext } from '../../state'

export function useWhatsAppThumb(chatId: string, messageId: string, enabled: boolean): string | null {
  const { apiClient } = useAppContext()
  const [url, setUrl] = useState<string | null>(null)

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
      .catch(() => undefined)
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
      setUrl(null)
    }
  }, [apiClient, chatId, messageId, enabled])

  return url
}
