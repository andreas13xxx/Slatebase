/**
 * WhatsAppChatList — search, filter chips and the chats of the WhatsApp view. Every chat has a "…" menu
 * (also opened by right-click, the Menu key or Shift+F10) with the actions the server offers for a chat.
 */
import { useMemo, useRef, useState } from 'react'
import { CheckCheck, FileInput, List, MessageCircleMore, MoreHorizontal, Pin, Star, User, Users, type LucideIcon } from 'lucide-react'
import { useTranslation } from '../../i18n'
import type { WhatsAppChatInfo } from '../../api'
import { ContextMenu, type ContextMenuItem } from '../ContextMenu'
import { WhatsAppAvatar } from './WhatsAppAvatar'
import {
  filterWhatsAppChats,
  loadWhatsAppChatFilter,
  saveWhatsAppChatFilter,
  WHATSAPP_CHAT_FILTERS,
  type WhatsAppChatFilter,
} from './whatsappChatFilter'

/** One icon per chip; the text is the accessible name and the tooltip. */
const FILTER_ICONS: Record<WhatsAppChatFilter, LucideIcon> = {
  all: List,
  unread: MessageCircleMore,
  favorites: Star,
  groups: Users,
  direct: User,
}

interface Props {
  chats: WhatsAppChatInfo[]
  selected: string | null
  importing: boolean
  titleOf: (chat: WhatsAppChatInfo) => string
  previewOf: (chat: WhatsAppChatInfo) => string
  dayOf: (ts: number) => string
  onOpen: (chatId: string) => void
  onMarkRead: (chatId: string) => void
  onImport: (chatId: string) => void
}

interface MenuState { chatId: string; x: number; y: number }

export function WhatsAppChatList({ chats, selected, importing, titleOf, previewOf, dayOf, onOpen, onMarkRead, onImport }: Props) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<WhatsAppChatFilter>(loadWhatsAppChatFilter)
  const [menu, setMenu] = useState<MenuState | null>(null)
  /** Whether this chat's menu was open when the button was pressed: the press closes it, the click must not reopen it. */
  const openOnPress = useRef<string | null>(null)
  /** The element that had the focus when the menu opened; it gets the focus back on close. */
  const returnFocus = useRef<HTMLElement | null>(null)
  const searchInput = useRef<HTMLInputElement | null>(null)

  const openMenu = (chatId: string, x: number, y: number, from: HTMLElement) => {
    returnFocus.current = from
    setMenu({ chatId, x, y })
  }
  const closeMenu = () => {
    setMenu(null)
    const el = returnFocus.current
    returnFocus.current = null
    ;(el?.isConnected ? el : searchInput.current)?.focus()
  }

  const visible = useMemo(() => filterWhatsAppChats(chats, filter, search, titleOf, selected), [chats, filter, search, titleOf, selected])

  const chooseFilter = (next: WhatsAppChatFilter) => {
    setFilter(next)
    saveWhatsAppChatFilter(next)
  }

  const menuChat = menu === null ? null : chats.find((c) => c.id === menu.chatId) ?? null
  const menuItems: ContextMenuItem[] = menuChat === null ? [] : [
    { id: 'read', label: t('whatsapp.chatMenu.markRead'), icon: <CheckCheck size={14} />, disabled: menuChat.unread === 0 },
    { id: 'import', label: t('whatsapp.importChat'), icon: <FileInput size={14} />, disabled: importing },
  ]

  const handleSelect = (action: string) => {
    if (menu === null) return
    if (action === 'read') onMarkRead(menu.chatId)
    if (action === 'import') onImport(menu.chatId)
  }

  const emptyText = chats.length === 0 ? null
    : search.trim() !== '' ? (filter === 'all' ? t('whatsapp.noMatches') : t('whatsapp.noMatchesIn', { filter: t(`whatsapp.filter.${filter}` as 'whatsapp.filter.all') }))
    : filter === 'all' ? null
    : t(`whatsapp.filterEmpty.${filter}` as 'whatsapp.filterEmpty.unread')

  return (
    <>
      <input
        ref={searchInput}
        type="search"
        className="whatsapp-search"
        value={search}
        placeholder={t('whatsapp.search')}
        aria-label={t('whatsapp.search')}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="whatsapp-filters" role="group" aria-label={t('whatsapp.filterLabel')}>
        {WHATSAPP_CHAT_FILTERS.map((f) => {
          const Icon = FILTER_ICONS[f]
          const label = t(`whatsapp.filter.${f}` as 'whatsapp.filter.all')
          return (
            <button
              key={f}
              type="button"
              className={`whatsapp-filter${f === filter ? ' whatsapp-filter--active' : ''}`}
              aria-pressed={f === filter}
              aria-label={label}
              title={label}
              onClick={() => { chooseFilter(f) }}
            >
              <Icon size={15} aria-hidden="true" />
            </button>
          )
        })}
      </div>
      {emptyText !== null && visible.length === 0 && <p className="whatsapp-pane__status" role="status">{emptyText}</p>}
      <ul className="whatsapp-chats">
        {visible.map((c) => (
          <li key={c.id} className="whatsapp-chats__item">
            <button
              type="button"
              className={`whatsapp-chat${c.id === selected ? ' whatsapp-chat--active' : ''}`}
              aria-current={c.id === selected ? 'true' : undefined}
              onClick={() => { onOpen(c.id) }}
              onContextMenu={(e) => {
                e.preventDefault()
                // detail 0 = opened by keyboard (Menu key, Shift+F10): the pointer position is meaningless, anchor at the row.
                if (e.detail === 0) {
                  const r = e.currentTarget.getBoundingClientRect()
                  openMenu(c.id, r.left, r.bottom, e.currentTarget)
                } else openMenu(c.id, e.clientX, e.clientY, e.currentTarget)
              }}
            >
              <WhatsAppAvatar chatId={c.id} name={c.name} isGroup={c.isGroup} />
              <span className="whatsapp-chat__body">
                <span className="whatsapp-chat__row">
                  <span className="whatsapp-chat__name">{titleOf(c)}</span>
                  <span className="whatsapp-chat__meta">{c.lastTs > 0 ? dayOf(c.lastTs) : ''}</span>
                </span>
                <span className="whatsapp-chat__row">
                  <span className="whatsapp-chat__preview">{previewOf(c)}</span>
                  {c.pinned && <Pin size={12} className="whatsapp-chat__pin" role="img" aria-label={t('whatsapp.pinned')} />}
                  {c.unread > 0 && <span className="whatsapp-chat__badge" aria-label={t('whatsapp.unread', { n: c.unread })}>{c.unread}</span>}
                </span>
              </span>
            </button>
            <button
              type="button"
              className="whatsapp-chat__more"
              aria-haspopup="menu"
              aria-expanded={menu?.chatId === c.id}
              aria-label={t('whatsapp.chatMenu.open', { name: titleOf(c) })}
              title={t('whatsapp.chatMenu.open', { name: titleOf(c) })}
              onMouseDown={() => { openOnPress.current = menu?.chatId ?? null }}
              onClick={(e) => {
                const wasOpen = openOnPress.current === c.id
                openOnPress.current = null
                if (wasOpen) { closeMenu(); return }
                const r = e.currentTarget.getBoundingClientRect()
                openMenu(c.id, r.right, r.bottom, e.currentTarget)
              }}
            >
              <MoreHorizontal size={16} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
      {menu !== null && menuChat !== null && (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={closeMenu} onSelect={handleSelect} />
      )}
    </>
  )
}
