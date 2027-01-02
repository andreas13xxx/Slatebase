/**
 * WhatsAppMessageMenu — the "..." button of one message and the dropdown it opens (the shared
 * ContextMenu, so Esc, arrow keys and Enter work). All actions of a message live here.
 *
 * @module components/whatsapp/WhatsAppMessageMenu
 */
import { useEffect, useRef, useState } from 'react'
import { CornerUpLeft, Download, EllipsisVertical, ImageDown, Trash2 } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { WhatsAppReactionBar } from './WhatsAppReactionBar'
import { messageMenuItems, type MessageMenuAction, type MessageMenuState } from './message-menu'

interface Props extends MessageMenuState {
  /** The emoji the user reacted to this message with. */
  ownReaction?: string | undefined
  /** Called with the chosen emoji; the empty text takes the reaction back. */
  onReact?: ((emoji: string) => void) | undefined
  onAction: (action: MessageMenuAction) => void
}

const ICONS: Record<MessageMenuAction, React.ReactNode> = {
  reply: <CornerUpLeft size={14} aria-hidden="true" />,
  import: <Download size={14} aria-hidden="true" />,
  loadMedia: <ImageDown size={14} aria-hidden="true" />,
  deleteMe: <Trash2 size={14} aria-hidden="true" />,
  deleteAll: <Trash2 size={14} aria-hidden="true" />,
}

export function WhatsAppMessageMenu({ onAction, ownReaction, onReact, ...state }: Props) {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement | null>(null)
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)

  const labels: Record<MessageMenuAction, string> = {
    reply: t('whatsapp.reply'),
    import: t('whatsapp.importMessage'),
    loadMedia: t('whatsapp.loadMedia'),
    deleteMe: t('whatsapp.deleteForMe'),
    deleteAll: t('whatsapp.deleteForAll'),
  }
  const items: ContextMenuItem[] = messageMenuItems(state, (a) => labels[a]).map((i) => ({ ...i, icon: ICONS[i.id as MessageMenuAction] }))

  /** The last close came from the pointer or a scroll: the focus stays where the user put it. */
  const pointerClose = useRef(false)
  /** The outside click that closed the menu hit this button: its click must not open the menu again. */
  const swallowClick = useRef(false)

  const open = (x: number, y: number) => {
    pointerClose.current = false
    setAt({ x, y })
  }
  const close = () => {
    setAt(null)
    if (!pointerClose.current) button.current?.focus()
  }

  // While open: remember pointer closes (the menu's own handler runs after this one) and close on scroll,
  // because the menu is fixed to the screen and would stay behind when the list moves.
  useEffect(() => {
    if (!at) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null
      if (target?.closest('.sb-context-menu')) return
      pointerClose.current = true
      swallowClick.current = button.current?.contains(target) ?? false
    }
    const onScroll = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.sb-context-menu')) return
      pointerClose.current = true
      setAt(null)
    }
    document.addEventListener('mousedown', onDown, true)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDown, true)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [at])

  // Right click on the message opens the same menu at the pointer; links and a text selection keep the browser menu.
  useEffect(() => {
    const bubble = button.current?.closest('.whatsapp-message')
    if (!bubble) return
    const onContext = (e: Event) => {
      const ev = e as MouseEvent
      if ((ev.target as Element | null)?.closest('a')) return
      if ((window.getSelection()?.toString() ?? '') !== '') return
      ev.preventDefault()
      open(ev.clientX, ev.clientY)
    }
    bubble.addEventListener('contextmenu', onContext)
    return () => bubble.removeEventListener('contextmenu', onContext)
  }, [])

  const onButtonClick = () => {
    if (swallowClick.current) {
      swallowClick.current = false
      return
    }
    const rect = button.current?.getBoundingClientRect()
    open(rect?.left ?? 0, rect?.bottom ?? 0)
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
        onClick={onButtonClick}
      >
        <EllipsisVertical size={14} aria-hidden="true" />
      </button>
      {at && <ContextMenu x={at.x} y={at.y} items={items} onClose={close} header={onReact && <WhatsAppReactionBar own={ownReaction} canSend={state.canSend} onReact={(emoji) => { onReact(emoji); close() }} />} onSelect={(id) => onAction(id as MessageMenuAction)} />}
    </>
  )
}
