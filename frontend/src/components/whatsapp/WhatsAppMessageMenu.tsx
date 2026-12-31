/**
 * WhatsAppMessageMenu — the "..." button of one message and the dropdown it opens (the shared
 * ContextMenu, so Esc, arrow keys and Enter work). All actions of a message live here.
 *
 * @module components/whatsapp/WhatsAppMessageMenu
 */
import { useRef, useState } from 'react'
import { CornerUpLeft, Download, EllipsisVertical, ImageDown } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { messageMenuItems, type MessageMenuAction, type MessageMenuState } from './message-menu'

interface Props extends MessageMenuState {
  onAction: (action: MessageMenuAction) => void
}

const ICONS: Record<MessageMenuAction, React.ReactNode> = {
  reply: <CornerUpLeft size={14} aria-hidden="true" />,
  import: <Download size={14} aria-hidden="true" />,
  loadMedia: <ImageDown size={14} aria-hidden="true" />,
}

export function WhatsAppMessageMenu({ onAction, ...state }: Props) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement | null>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)

  const labels: Record<MessageMenuAction, string> = {
    reply: t('whatsapp.reply'),
    import: t('whatsapp.importMessage'),
    loadMedia: t('whatsapp.loadMedia'),
  }
  const items: ContextMenuItem[] = messageMenuItems(state, (a) => labels[a]).map((i) => ({ ...i, icon: ICONS[i.id as MessageMenuAction] }))

  const open = () => {
    const rect = button.current?.getBoundingClientRect()
    setAt({ x: rect?.left ?? 0, y: rect?.bottom ?? 0 })
  }
  const close = () => {
    setAt(null)
    button.current?.focus()
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className="whatsapp-message__menu"
        aria-label={t('whatsapp.messageMenu')}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={open}
      >
        <EllipsisVertical size={14} aria-hidden="true" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} onSelect={(id) => onAction(id as MessageMenuAction)} />}
    </>
  )
}
