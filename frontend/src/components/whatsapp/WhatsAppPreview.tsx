/**
 * WhatsAppPreview — the small preview picture of a video (with a play symbol) or an image, shown
 * before the medium itself is fetched. With `onClick` it is a button that starts the medium; without,
 * it is only a picture (the medium is not on the server yet).
 *
 * @module components/whatsapp/WhatsAppPreview
 */
import { Play } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useWhatsAppThumb } from './useWhatsAppThumb'

interface Props {
  chatId: string
  messageId: string
  name: string
  video: boolean
  /** Starts the medium. */
  onClick?: () => void
}

export function WhatsAppPreview({ chatId, messageId, name, video, onClick }: Props) {
  const { t } = useTranslation()
  const { url, failed } = useWhatsAppThumb(chatId, messageId, true)
  const body = (
    <>
      {url !== null && <img className="whatsapp-preview__img" src={url} alt={onClick ? '' : video ? t('whatsapp.videoPreview') : t('whatsapp.imagePreview', { name })} />}
      {failed && <span className="whatsapp-preview__failed">[{video ? t('whatsapp.media.video') : t('whatsapp.media.image')}]</span>}
      {video && <span className="whatsapp-preview__play" aria-hidden="true"><Play size={22} /></span>}
    </>
  )
  if (!onClick) return <div className="whatsapp-preview">{body}</div>
  return <button type="button" className="whatsapp-preview" onClick={onClick} aria-label={t('whatsapp.playVideo', { name })}>{body}</button>
}
