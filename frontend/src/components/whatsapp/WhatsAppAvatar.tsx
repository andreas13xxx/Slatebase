/**
 * WhatsAppAvatar — the profile picture of a chat, or its initial in a circle when it has none. The
 * picture comes from the shared avatar cache (see `avatar-cache.ts`).
 *
 * @module components/whatsapp/WhatsAppAvatar
 */
import { useEffect, useState } from 'react'
import { useAppContext } from '../../state'
import { loadAvatar, settled } from './avatar-cache'
import { senderHue } from './message-layout'

interface Props {
  chatId: string
  name: string
  isGroup: boolean
  size?: number
  /** False when no picture can be asked for (a group member that has no chat): the initial is shown. */
  picture?: boolean
}

export function WhatsAppAvatar({ chatId, name, isGroup, size = 40, picture = true }: Props) {
  const { apiClient } = useAppContext()
  const [url, setUrl] = useState<string | null>(settled.get(chatId) ?? null)

  useEffect(() => {
    if (!apiClient || !picture) return
    // A picture that is already known was taken as the initial state; the component is keyed by chat.
    if (settled.has(chatId)) return
    let cancelled = false
    loadAvatar(apiClient, chatId)
      .then((loaded) => { if (!cancelled) setUrl(loaded) })
      .catch((err: unknown) => {
        // A missing picture is normal and shows the initial; a real failure is worth a console line.
        console.warn('WhatsApp: the profile picture could not be loaded', err)
      })
    return () => { cancelled = true }
  }, [apiClient, chatId, picture])

  const initial = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? (isGroup ? 'G' : '#')).toUpperCase()
  return (
    <span className="whatsapp-avatar" style={{ width: size, height: size, fontSize: Math.round(size * 0.42), ...(url || picture ? {} : { background: `hsl(${senderHue(chatId)} 45% 40%)`, color: '#fff' }) }} aria-hidden="true">
      {url ? <img className="whatsapp-avatar__img" src={url} alt="" /> : initial}
    </span>
  )
}
