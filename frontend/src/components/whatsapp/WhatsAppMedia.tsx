/**
 * WhatsAppMedia — the stored medium of one message. The file is fetched with the session (a plain
 * `<img src>` cannot send it) and shown through an object URL: images, audio and video inline, anything
 * else as a download. Which types are shown inline is decided by the server's allowlist, not here.
 *
 * @module components/whatsapp/WhatsAppMedia
 */
import { useEffect, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import { extractErrorMessage } from '../../utils/error'

interface Props {
  chatId: string
  messageId: string
  mime: string
  /** Name offered for a download. */
  name: string
}

export function WhatsAppMedia({ chatId, messageId, mime, name }: Props) {
  const { t } = useTranslation()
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

  if (error) return <div className="whatsapp-message__media" role="alert">{error}</div>
  if (url === null) return <div className="whatsapp-message__media" role="status">{t('whatsapp.mediaLoading')}</div>
  if (mime.startsWith('image/')) return <img className="whatsapp-media whatsapp-media--image" src={url} alt={name} />
  // Voice messages and clips of other people have no caption track to offer.
  // eslint-disable-next-line jsx-a11y-x/media-has-caption
  if (mime.startsWith('audio/')) return <audio className="whatsapp-media" src={url} controls preload="none" aria-label={name} />
  // eslint-disable-next-line jsx-a11y-x/media-has-caption
  if (mime.startsWith('video/')) return <video className="whatsapp-media whatsapp-media--video" src={url} controls preload="none" aria-label={name} />
  return <a className="whatsapp-media whatsapp-media--file" href={url} download={name}>{t('whatsapp.download')}: {name}</a>
}
