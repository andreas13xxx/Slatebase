/**
 * WhatsAppMediaThumb — a small preview of one image or video of a chat, for the media panel. It is
 * fetched with the session like the full medium and shown through an object URL.
 *
 * @module components/whatsapp/WhatsAppMediaThumb
 */
import { useEffect, useState } from 'react'
import { translateNow } from '../../i18n'
import { useAppContext } from '../../state'
import { extractErrorMessage } from '../../utils/error'

interface Props {
  chatId: string
  messageId: string
  mime: string
  name: string
  onOpen: () => void
}

export function WhatsAppMediaThumb({ chatId, messageId, mime, name, onOpen }: Props) {
  const { apiClient } = useAppContext()
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    let objectUrl: string | null = null
    apiClient.fetchWhatsAppMedia(chatId, messageId)
      .then((blob) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(blob)
        setUrl(objectUrl)
      })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.mediaFailed'))) })
    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [apiClient, chatId, messageId])

  return (
    <button type="button" className="whatsapp-thumb" onClick={onOpen} aria-label={translateNow('whatsapp.showInChat', { name })} title={error ?? name}>
      {url !== null && mime.startsWith('image/') && <img className="whatsapp-thumb__media" src={url} alt="" />}
      {url !== null && mime.startsWith('video/') && <video className="whatsapp-thumb__media" src={`${url}#t=0.1`} preload="metadata" muted aria-hidden="true" />}
      {url === null && <span className="whatsapp-thumb__wait" aria-hidden="true">{error !== null ? '!' : '…'}</span>}
    </button>
  )
}
