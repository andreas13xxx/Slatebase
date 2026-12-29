/**
 * WhatsAppView — the stored WhatsApp chats of the signed-in user: a chat list and the messages of
 * the chosen chat, like WhatsApp Web. A text is sent only when the user presses Send (the link is
 * unofficial: nothing is ever sent on its own). Below 768 px one pane shows at a time.
 *
 * @module components/whatsapp/WhatsAppView
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { translateNow, useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import { onWhatsAppUpdate } from '../../state/whatsappBridge'
import type { WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppMessageKindInfo, WhatsAppStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { WhatsAppMedia } from './WhatsAppMedia'
import './WhatsAppView.css'

const PAGE = 50
/** Largest file that can be sent (the server refuses more). */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

const MEDIA_KEY: Record<WhatsAppMessageKindInfo, string> = {
  text: '',
  image: 'whatsapp.media.image',
  video: 'whatsapp.media.video',
  audio: 'whatsapp.media.audio',
  document: 'whatsapp.media.document',
  sticker: 'whatsapp.media.sticker',
  location: 'whatsapp.media.location',
  contact: 'whatsapp.media.contact',
  other: 'whatsapp.media.other',
}

/** Name to show for a chat without one: the number part of its id. */
function chatTitle(chat: WhatsAppChatInfo): string {
  return chat.name !== '' ? chat.name : (chat.id.split('@')[0] ?? chat.id)
}

/** Adds the newest page to what is shown: what is new is added, what was paged in before stays. */
function mergeNewest(current: WhatsAppMessageInfo[], newest: WhatsAppMessageInfo[]): WhatsAppMessageInfo[] {
  const fresh = new Map(newest.map((m) => [m.id, m]))
  const merged = current.map((m) => fresh.get(m.id) ?? m)
  const known = new Set(current.map((m) => m.id))
  return [...merged, ...newest.filter((m) => !known.has(m.id))].sort((a, b) => a.ts - b.ts)
}

function dayKey(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString()
}

export function WhatsAppView() {
  const { t } = useTranslation()
  const { apiClient } = useAppContext()
  const [chats, setChats] = useState<WhatsAppChatInfo[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [messages, setMessages] = useState<WhatsAppMessageInfo[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [filter, setFilter] = useState('')
  const [error, setError] = useState<string | null>(null)
  /** Chat whose first page has arrived (or failed); the pane is loading until it is the selected one. */
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [olderBusy, setOlderBusy] = useState(false)
  const loading = (selected !== null && loadedFor !== selected) || olderBusy
  const listEnd = useRef<HTMLDivElement | null>(null)
  /** The chat that is open now, for answers that arrive after the user switched. */
  const selectedNow = useRef<string | null>(null)
  useEffect(() => { selectedNow.current = selected }, [selected])
  const [status, setStatus] = useState<WhatsAppStatusInfo | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  /** The message the next send answers. */
  const [replyTo, setReplyTo] = useState<WhatsAppMessageInfo | null>(null)
  const [attachment, setAttachment] = useState<File | null>(null)
  const [loadingMedia, setLoadingMedia] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.listWhatsAppChats()
      .then((list) => { if (!cancelled) { setChats(list); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.chatsFailed'))) })
    return () => { cancelled = true }
  }, [apiClient])

  // Live updates: the server tells when a message arrived or the link changed.
  useEffect(() => {
    if (!apiClient) return
    return onWhatsAppUpdate((update) => {
      if (update.kind === 'status') {
        apiClient.getWhatsAppStatus()
          .then(setStatus)
          .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))))
        return
      }
      const open = selectedNow.current
      const inOpenChat = open !== null && update.chatId === open
      // What is read on screen is read: tell the server, so the badge does not come back.
      const marked = inOpenChat ? apiClient.markWhatsAppChatRead(open).catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.markReadFailed')))) : Promise.resolve()
      void marked.then(() => apiClient.listWhatsAppChats())
        .then((list) => { setChats(list); setError(null) })
        .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.chatsFailed'))))
      if (inOpenChat) {
        apiClient.getWhatsAppMessages(open, PAGE)
          .then((page) => { if (selectedNow.current === open) setMessages((current) => mergeNewest(current, page.messages)) })
          .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed'))))
      }
    })
  }, [apiClient])

  // Whether sending is possible: read once, and again after a failed send.
  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.getWhatsAppStatus()
      .then((loaded) => { if (!cancelled) setStatus(loaded) })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))) })
    return () => { cancelled = true }
  }, [apiClient, sendError])

  useEffect(() => {
    if (!apiClient || selected === null) return
    let cancelled = false
    apiClient.getWhatsAppMessages(selected, PAGE)
      .then((page) => {
        if (cancelled) return
        setMessages(page.messages)
        setHasMore(page.hasMore)
        setError(null)
        setLoadedFor(selected)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed')))
        setLoadedFor(selected)
      })
    return () => { cancelled = true }
  }, [apiClient, selected])

  // A chat opens at its newest message.
  useEffect(() => {
    if (selected !== null && !loading) listEnd.current?.scrollIntoView?.({ block: 'end' })
  }, [selected, loading])

  const openChat = (chatId: string) => {
    setSelected(chatId)
    setMessages([])
    setHasMore(false)
    setReplyTo(null)
    setAttachment(null)
    setDraft('')
    setChats((list) => list?.map((c) => (c.id === chatId ? { ...c, unread: 0 } : c)) ?? null)
    apiClient?.markWhatsAppChatRead(chatId).catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.markReadFailed'))))
  }

  const handleOlder = useCallback(async () => {
    const oldest = messages[0]
    if (!apiClient || selected === null || !oldest) return
    setOlderBusy(true)
    try {
      const page = await apiClient.getWhatsAppMessages(selected, PAGE, oldest.ts)
      setMessages((current) => [...page.messages, ...current])
      setHasMore(page.hasMore)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed')))
    } finally {
      setOlderBusy(false)
    }
  }, [apiClient, selected, messages])

  const handleSend = useCallback(async () => {
    const text = draft.trim()
    if (!apiClient || selected === null || (text === '' && attachment === null) || sending) return
    setSending(true)
    setSendError(null)
    try {
      if (attachment) await apiClient.sendWhatsAppFile(selected, attachment, text, replyTo?.id)
      else await apiClient.sendWhatsAppMessage(selected, text, replyTo?.id)
      setDraft('')
      setAttachment(null)
      setReplyTo(null)
      if (fileInput.current) fileInput.current.value = ''
      // The sent message arrives through the connection a moment later; ask for the newest page again.
      await new Promise((resolve) => setTimeout(resolve, 600))
      const page = await apiClient.getWhatsAppMessages(selected, PAGE)
      if (selectedNow.current === selected) setMessages((current) => mergeNewest(current, page.messages))
    } catch (err: unknown) {
      setSendError(extractErrorMessage(err, translateNow('whatsapp.sendFailed')))
    } finally {
      setSending(false)
    }
  }, [apiClient, selected, draft, sending, attachment, replyTo])

  const handleLoadMedia = async (message: WhatsAppMessageInfo) => {
    if (!apiClient || selected === null) return
    const chatAtStart = selected
    setLoadingMedia(message.id)
    try {
      const media = await apiClient.loadWhatsAppMedia(chatAtStart, message.id)
      if (selectedNow.current !== chatAtStart) return
      setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, media: { file: m.id, mime: media.mime, size: media.size }, mediaLoadable: false } : m)))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.loadMediaFailed')))
    } finally {
      setLoadingMedia(null)
    }
  }

  const handleAttach = (file: File | null) => {
    if (file && file.size > MAX_ATTACHMENT_BYTES) {
      setSendError(translateNow('whatsapp.attachTooBig'))
      if (fileInput.current) fileInput.current.value = ''
      return
    }
    setSendError(null)
    setAttachment(file)
  }

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    return (chats ?? []).filter((c) => needle === '' || chatTitle(c).toLowerCase().includes(needle))
  }, [chats, filter])

  const chat = chats?.find((c) => c.id === selected) ?? null

  return (
    <div className={`whatsapp-view${selected !== null ? ' whatsapp-view--chat' : ''}`}>
      <section className="whatsapp-pane whatsapp-pane--list" aria-label={t('whatsapp.chatList')}>
        <input
          type="search"
          className="whatsapp-search"
          value={filter}
          placeholder={t('whatsapp.search')}
          aria-label={t('whatsapp.search')}
          onChange={(e) => setFilter(e.target.value)}
        />
        {error && <p className="whatsapp-pane__status" role="alert">{error}</p>}
        {chats === null && !error && <p className="whatsapp-pane__status" role="status">{t('common.loading')}</p>}
        {chats !== null && chats.length === 0 && <p className="whatsapp-pane__status">{t('whatsapp.noChats')}</p>}
        <ul className="whatsapp-chats">
          {visible.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className={`whatsapp-chat${c.id === selected ? ' whatsapp-chat--active' : ''}`}
                aria-current={c.id === selected ? 'true' : undefined}
                onClick={() => { openChat(c.id) }}
              >
                <span className="whatsapp-chat__name">
                  {chatTitle(c)}
                  {c.unread > 0 && <span className="whatsapp-chat__badge" aria-label={t('whatsapp.unread', { n: c.unread })}>{c.unread}</span>}
                </span>
                <span className="whatsapp-chat__meta">{c.lastTs > 0 ? dayKey(c.lastTs) : ''} · {c.count}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="whatsapp-pane whatsapp-pane--messages" aria-label={chat ? chatTitle(chat) : t('whatsapp.messages')}>
        {chat === null && <p className="whatsapp-pane__status whatsapp-pane__status--center">{t('whatsapp.pickChat')}</p>}
        {chat !== null && (
          <>
            <header className="whatsapp-header">
              <button type="button" className="whatsapp-back" onClick={() => setSelected(null)} aria-label={t('whatsapp.back')}>
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
              <h2 className="whatsapp-header__title">{chatTitle(chat)}</h2>
            </header>
            <div className="whatsapp-messages">
              {hasMore && (
                <button type="button" className="whatsapp-older" onClick={() => void handleOlder()} disabled={loading}>
                  {t('whatsapp.older')}
                </button>
              )}
              {messages.map((m, index) => {
                const previous = messages[index - 1]
                const newDay = !previous || dayKey(previous.ts) !== dayKey(m.ts)
                const media = MEDIA_KEY[m.kind]
                return (
                  <div key={m.id}>
                    {newDay && <div className="whatsapp-day">{dayKey(m.ts)}</div>}
                    <div className={`whatsapp-message${m.fromMe ? ' whatsapp-message--mine' : ''}`}>
                      {!m.fromMe && chat.isGroup && <div className="whatsapp-message__sender">{m.senderName ?? m.sender.split('@')[0]}</div>}
                      {m.media && selected !== null
                        ? <WhatsAppMedia chatId={selected} messageId={m.id} mime={m.media.mime} name={m.fileName ?? m.media.file} />
                        : media !== '' && <div className="whatsapp-message__media">[{t(media as 'whatsapp.media.image')}{m.fileName ? `: ${m.fileName}` : ''}]</div>}
                      {m.mediaLoadable && !m.media && (
                        <button type="button" className="whatsapp-message__action" onClick={() => void handleLoadMedia(m)} disabled={loadingMedia === m.id || status?.state !== 'open'}>
                          {loadingMedia === m.id ? t('whatsapp.loadingMedia') : t('whatsapp.loadMedia')}
                        </button>
                      )}
                      {m.text !== '' && <div className="whatsapp-message__text">{m.text}</div>}
                      <div className="whatsapp-message__foot">
                        <button type="button" className="whatsapp-message__action" onClick={() => setReplyTo(m)} aria-label={t('whatsapp.reply')} disabled={status?.state !== 'open'}>{t('whatsapp.reply')}</button>
                        <span className="whatsapp-message__time">{new Date(m.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={listEnd} />
            </div>
            <form
              className="whatsapp-compose"
              onSubmit={(e) => { e.preventDefault(); void handleSend() }}
            >
              {status !== null && status.state !== 'open' && <p className="whatsapp-compose__hint" role="status">{t('whatsapp.notConnected')}</p>}
              {sendError && <p className="whatsapp-compose__hint" role="alert">{sendError}</p>}
              {replyTo && (
                <div className="whatsapp-compose__quote">
                  <span>{t('whatsapp.replyingTo', { text: (replyTo.text !== '' ? replyTo.text : `[${replyTo.kind}]`).slice(0, 80) })}</span>
                  <button type="button" className="whatsapp-message__action" onClick={() => setReplyTo(null)}>{t('whatsapp.cancelReply')}</button>
                </div>
              )}
              {attachment && (
                <div className="whatsapp-compose__quote">
                  <span>{t('whatsapp.attached', { name: attachment.name })}</span>
                  <button type="button" className="whatsapp-message__action" onClick={() => { setAttachment(null); if (fileInput.current) fileInput.current.value = '' }}>{t('whatsapp.removeAttachment')}</button>
                </div>
              )}
              <div className="whatsapp-compose__row">
                <input ref={fileInput} type="file" className="whatsapp-compose__file" aria-label={t('whatsapp.attach')} onChange={(e) => handleAttach(e.target.files?.[0] ?? null)} disabled={status?.state !== 'open' || sending} />
                <textarea
                  className="whatsapp-compose__input"
                  aria-label={t('whatsapp.composeLabel')}
                  value={draft}
                  rows={2}
                  maxLength={4096}
                  disabled={status?.state !== 'open' || sending}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void handleSend() }
                  }}
                />
                <button type="submit" className="whatsapp-compose__send" disabled={status?.state !== 'open' || sending || (draft.trim() === '' && attachment === null)}>
                  {sending ? t('whatsapp.sending') : t('whatsapp.send')}
                </button>
              </div>
              <p className="whatsapp-compose__hint">{t('whatsapp.composeHint')}</p>
            </form>
          </>
        )}
      </section>
    </div>
  )
}
