/**
 * WhatsAppContactModal — what is known of a chat's contact: picture, name (and where it came from),
 * phone number and the person's "about" text. Opened by a click on the name in the chat header.
 *
 * @module components/whatsapp/WhatsAppContactModal
 */
import { useEffect, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import type { WhatsAppContactInfoData } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { InfoModal } from '../InfoModal'
import { WhatsAppAvatar } from './WhatsAppAvatar'
import { formatPhone } from './chatTitle'

interface Props {
  chatId: string
  /** The title the chat list shows (name, number or placeholder). */
  title: string
  isGroup: boolean
  onClose: () => void
}

export function WhatsAppContactModal({ chatId, title, isGroup, onClose }: Props) {
  const { t } = useTranslation()
  const { apiClient } = useAppContext()
  const [contact, setContact] = useState<WhatsAppContactInfoData | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getWhatsAppContact(chatId)
      .then((loaded) => { if (!cancelled) setContact(loaded) })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.contact.loadFailed'))) })
    return () => { cancelled = true }
  }, [apiClient, chatId])

  const phone = contact?.phone ? (formatPhone(contact.phone) ?? `+${contact.phone}`) : null
  const nameNote = contact?.nameKind === 'book' ? t('whatsapp.contact.nameBook') : contact?.nameKind === 'push' ? t('whatsapp.contact.namePush') : null

  return (
    <InfoModal open title={t('whatsapp.contact.title')} closeLabel={t('whatsapp.contact.close')} onClose={onClose}>
      <div className="whatsapp-contact">
        <WhatsAppAvatar chatId={chatId} name={title} isGroup={isGroup} size={96} />
        <h3 className="whatsapp-contact__name">{title}</h3>
        {error !== null && <p className="whatsapp-pane__status" role="alert">{error}</p>}
        {error === null && contact === null && <p className="whatsapp-pane__status" role="status">…</p>}
        {contact !== null && (
          <dl className="whatsapp-contact__facts">
            {contact.isGroup && <><dt>{t('whatsapp.contact.name')}</dt><dd>{t('whatsapp.contact.group')}</dd></>}
            {!contact.isGroup && contact.name !== '' && (
              <>
                <dt>{t('whatsapp.contact.name')}</dt>
                <dd>{contact.name}{nameNote !== null && <span className="whatsapp-contact__note">{nameNote}</span>}</dd>
              </>
            )}
            {phone !== null && <><dt>{t('whatsapp.contact.phone')}</dt><dd>{phone}</dd></>}
            {!contact.isGroup && <><dt>{t('whatsapp.contact.about')}</dt><dd>{contact.about ?? t('whatsapp.contact.aboutNone')}</dd></>}
          </dl>
        )}
      </div>
    </InfoModal>
  )
}
