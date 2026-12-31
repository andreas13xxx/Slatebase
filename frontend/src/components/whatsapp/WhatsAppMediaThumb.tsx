/**
 * WhatsAppMediaThumb — a small preview of one image or video of a chat, for the media panel. It is
 * fetched with the session like the full medium and shown through an object URL.
 *
 * @module components/whatsapp/WhatsAppMediaThumb
 */
import { Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { translateNow } from '../../i18n'
import { useAppContext } from '../../state'
import { extractErrorMessage } from '../../utils/error'
import { useWhatsAppThumb } from './useWhatsAppThumb'

interface Props {
  chatId: string
  messageId: string
  mime: string
  name: string
  onOpen: () => void
  /** A preview picture is stored: it is shown instead of fetching the whole medium. */
  thumb?: boolean
  video?: boolean
}

export function WhatsAppMediaThumb({ chatId, messageId, mime, name, onOpen, thumb = false, video = false }: Props) {
  const { apiClient } = useAppContext()
  const { url: previewUrl, failed: previewFailed } = useWhatsAppThumb(chatId, messageId, thumb)
  // The stored preview is the way in; when it cannot be loaded, the medium itself is the fallback (if there is one).
  const fetchMedium = !thumb || (previewFailed && mime !== '')
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!apiClient || !fetchMedium) return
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
  }, [apiClient, chatId, messageId, fetchMedium])

  return (
    <button type="button" className="whatsapp-thumb" onClick={onOpen} aria-label={translateNow(video ? 'whatsapp.showVideoInChat' : 'whatsapp.showInChat', { name })} title={error ?? name}>
      {thumb && previewUrl !== null && <img className="whatsapp-thumb__media" src={previewUrl} alt="" />}
      {thumb && video && <span className="whatsapp-thumb__play" aria-hidden="true"><Play size={16} /></span>}
      {url !== null && mime.startsWith('image/') && <img className="whatsapp-thumb__media" src={url} alt="" />}
      {url !== null && mime.startsWith('video/') && <video className="whatsapp-thumb__media" src={`${url}#t=0.1`} preload="metadata" muted aria-hidden="true" />}
      {url === null && !(thumb && previewUrl !== null) && <span className="whatsapp-thumb__wait" aria-hidden="true">{error !== null || (previewFailed && mime === '') ? '!' : '…'}</span>}
    </button>
  )
}
