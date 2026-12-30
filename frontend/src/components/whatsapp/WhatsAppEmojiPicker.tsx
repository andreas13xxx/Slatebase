/**
 * WhatsAppEmojiPicker — a small panel of emojis for the message box. A pick is handed to `onPick`
 * (the box inserts it at the cursor); Escape or a click outside closes the panel.
 *
 * @module components/whatsapp/WhatsAppEmojiPicker
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from '../../i18n'
import { WHATSAPP_EMOJIS } from './emoji-data'

interface Props {
  onPick: (emoji: string) => void
  onClose: () => void
}

export function WhatsAppEmojiPicker({ onPick, onClose }: Props) {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    const onDown = (e: MouseEvent) => {
      const target = e.target
      if (target instanceof Node && root.current && !root.current.contains(target) && !(target instanceof Element && target.closest('[data-whatsapp-emoji-toggle]'))) onClose()
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [onClose])

  return (
    <div ref={root} className="whatsapp-emoji" role="group" aria-label={t('whatsapp.emojiPanel')}>
      {WHATSAPP_EMOJIS.map((group) => (
        <div key={group.key} className="whatsapp-emoji__group" role="group" aria-label={t(`whatsapp.emojiGroup.${group.key}`)}>
          {group.items.map((emoji) => (
            <button key={emoji} type="button" className="whatsapp-emoji__item" onClick={() => onPick(emoji)} aria-label={emoji}>
              {emoji}
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
