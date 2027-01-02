/**
 * WhatsAppView — the stored WhatsApp chats of the signed-in user: a chat list and the messages of
 * the chosen chat, like WhatsApp Web: avatars, pinned chats first, a one-line preview of the newest
 * message, media inline, a "+" for attachments, an emoji panel and an import of the open chat into the
 * vault. A text is sent only when the user presses Send (the link is unofficial: nothing is ever sent on
 * its own). Below 768 px one pane shows at a time.
 *
 * @module components/whatsapp/WhatsAppView
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Download, Images, ImageDown, Plus, SendHorizontal, Smile } from 'lucide-react'
import { translateNow, useTranslation } from '../../i18n'
import { chatTitleOf } from './chatTitle'
import { useAppContext } from '../../state'
import { ConfirmModal } from '../ConfirmModal'
import { onWhatsAppUpdate } from '../../state/whatsappBridge'
import type { WhatsAppChatInfo, WhatsAppMessageInfo, WhatsAppMessageKindInfo, WhatsAppStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { WhatsAppAvatar } from './WhatsAppAvatar'
import { WhatsAppChatList } from './WhatsAppChatList'
import { WhatsAppContactModal } from './WhatsAppContactModal'
import { presenceText } from './presence'
import { usePresence } from './usePresence'
import { resetWhatsAppAvatars } from './avatar-cache'
import { WhatsAppEmojiPicker } from './WhatsAppEmojiPicker'
import { WhatsAppMedia } from './WhatsAppMedia'
import { WhatsAppMessageMenu } from './WhatsAppMessageMenu'
import { WhatsAppStatusIcon } from './WhatsAppStatusIcon'
import { WhatsAppReactions } from './WhatsAppReactions'
import { ownReaction, withOwnReaction } from './reactions'
import { avatarSlot, senderColorKey } from './message-layout'
import { WhatsAppMediaThumb } from './WhatsAppMediaThumb'
import { WhatsAppPreview } from './WhatsAppPreview'
import { previewReloadText, usePreviewReload } from './usePreviewReload'
import './WhatsAppView.css'

const PAGE = 50
/** Largest file that can be sent (the server refuses more). */
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** Newest media of these kinds that is only on the phone is fetched by itself when a chat opens. */
const AUTO_LOAD_KINDS: ReadonlySet<WhatsAppMessageKindInfo> = new Set(['image', 'sticker', 'video'])
/** Per group: pictures (image, sticker) and videos. The history brings no preview picture for them, so the newest are fetched. */
const AUTO_LOAD_MAX = 8

/** Most previews in the media panel (the newest ones). */
const PANEL_MAX = 60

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

/** One line for the chat list: the newest message's text, or the name of its medium, with "Du: " for an own message. */
function previewOf(chat: WhatsAppChatInfo, t: ReturnType<typeof useTranslation>['t']): string {
  if (chat.count === 0 && chat.lastText === '') return ''
  const media = MEDIA_KEY[chat.lastKind]
  const body = chat.lastDeleted ? t('whatsapp.messageDeleted') : chat.lastText !== '' ? chat.lastText : media !== '' ? `[${t(media as 'whatsapp.media.image')}]` : ''
  if (body === '') return ''
  return chat.lastFromMe ? `${t('whatsapp.you')}: ${body}` : body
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
  const chatTitle = (c: WhatsAppChatInfo): string => chatTitleOf(c, t)
  const { apiClient } = useAppContext()
  const [chats, setChats] = useState<WhatsAppChatInfo[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [messages, setMessages] = useState<WhatsAppMessageInfo[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Chat whose first page has arrived (or failed); the pane is loading until it is the selected one. */
  const [loadedFor, setLoadedFor] = useState<string | null>(null)
  const [olderBusy, setOlderBusy] = useState(false)
  const loading = (selected !== null && loadedFor !== selected) || olderBusy
  const listEnd = useRef<HTMLDivElement | null>(null)
  /** The chat that is open now, for answers that arrive after the user switched. */
  const selectedNow = useRef<string | null>(null)
  /** How many chats the list had last time; a change means the status (limit notice) may be stale. */
  const chatCount = useRef(0)
  /** Counts chat openings, so a late "older messages" answer can tell it belongs to a view that is gone (also after A→B→A). */
  const openSeq = useRef(0)
  useEffect(() => { selectedNow.current = selected }, [selected])
  const [status, setStatus] = useState<WhatsAppStatusInfo | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  /** Messages with a reaction on its way (a second tap waits), and the last reaction error with the message it belongs to. */
  const [reactPending, setReactPending] = useState<ReadonlySet<string>>(new Set())
  const [reactError, setReactError] = useState<{ id: string; text: string } | null>(null)
  /** The message the next send answers. */
  const [replyTo, setReplyTo] = useState<WhatsAppMessageInfo | null>(null)
  const [attachment, setAttachment] = useState<File | null>(null)
  const [loadingMedia, setLoadingMedia] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<{ message: WhatsAppMessageInfo; scope: 'me' | 'everyone' } | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const composeInput = useRef<HTMLTextAreaElement | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [importing, setImporting] = useState(false)
  const [mediaPanel, setMediaPanel] = useState(false)
  const messagesBox = useRef<HTMLDivElement | null>(null)
  const [importNote, setImportNote] = useState<{ text: string; failed: boolean } | null>(null)
  const messagesNow = useRef<WhatsAppMessageInfo[]>([])
  useEffect(() => { messagesNow.current = messages }, [messages])
  /** Previews filled later: the pages that are shown (200 each, at most 3) are read again and the flags merged in. */
  const refreshPreviews = useCallback((chatId: string) => {
    if (!apiClient) return
    const pages = Math.min(3, Math.max(1, Math.ceil(messagesNow.current.length / 200)))
    void (async () => {
      let before: number | undefined
      for (let i = 0; i < pages; i++) {
        const page = await apiClient.getWhatsAppMessages(chatId, 200, before)
        if (selectedNow.current !== chatId) return
        setMessages((current) => mergeNewest(current, page.messages))
        const first = page.messages[0]
        if (!page.hasMore || !first) return
        before = first.ts
      }
    })().catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed'))))
  }, [apiClient])
  const previewReload = usePreviewReload(selected, refreshPreviews)
  /** Chats whose phone-only media was already asked for once, so a failure is not retried in a loop. */
  const autoLoaded = useRef<Set<string>>(new Set())

  // Pictures are kept only while the view is open: a later visit (or another account) asks the server again.
  useEffect(() => resetWhatsAppAvatars, [])

  useEffect(() => {
    if (!apiClient) return
    let cancelled = false
    apiClient.listWhatsAppChats()
      .then((list) => { if (!cancelled) { chatCount.current = list.length; setChats(list); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('whatsapp.chatsFailed'))) })
    return () => { cancelled = true }
  }, [apiClient])

  // Live updates: the server tells when a message arrived or the link changed.
  useEffect(() => {
    if (!apiClient) return
    return onWhatsAppUpdate((update) => {
      // A changed profile picture is handled by the avatars themselves.
      if (update.kind === 'avatar') return
      if (update.kind === 'status') {
        apiClient.getWhatsAppStatus()
          .then(setStatus)
          .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))))
        // A status update also tells that the chat order changed (a pin).
        apiClient.listWhatsAppChats()
          .then(setChats)
          .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.chatsFailed'))))
        return
      }
      const open = selectedNow.current
      const inOpenChat = open !== null && update.chatId === open
      // What is read on screen is read: tell the server, so the badge does not come back.
      const marked = inOpenChat ? apiClient.markWhatsAppChatRead(open).catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.markReadFailed')))) : Promise.resolve()
      void marked.then(() => apiClient.listWhatsAppChats())
        .then((list) => {
          // A new chat changes the count the limit notice is based on: read the status again.
          if (list.length !== chatCount.current) apiClient.getWhatsAppStatus().then(setStatus).catch((err: unknown) => setError(extractErrorMessage(err, translateNow('whatsapp.statusFailed'))))
          chatCount.current = list.length
          setChats(list)
          setError(null)
        })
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
    openSeq.current++
    setOlderBusy(false)
    setSelected(chatId)
    setMessages([])
    setHasMore(false)
    setReplyTo(null)
    setAttachment(null)
    setDraft('')
    setEmojiOpen(false)
    setMediaPanel(false)
    setImportNote(null)
    handleMarkRead(chatId)
  }

  /** Marks a chat read: the badge goes at once; on a failure it comes back and the reason is shown. */
  const handleMarkRead = (chatId: string) => {
    const before = chats?.find((c) => c.id === chatId)?.unread ?? 0
    setChats((list) => list?.map((c) => (c.id === chatId ? { ...c, unread: 0 } : c)) ?? null)
    apiClient?.markWhatsAppChatRead(chatId).catch((err: unknown) => {
      setChats((list) => list?.map((c) => (c.id === chatId && c.unread === 0 ? { ...c, unread: before } : c)) ?? null)
      setError(extractErrorMessage(err, translateNow('whatsapp.markReadFailed')))
    })
  }

  const handleOlder = useCallback(async () => {
    const oldest = messages[0]
    if (!apiClient || selected === null || !oldest) return
    const chatAtStart = selected
    const seqAtStart = openSeq.current
    const stale = () => openSeq.current !== seqAtStart || selectedNow.current !== chatAtStart
    setOlderBusy(true)
    try {
      const page = await apiClient.getWhatsAppMessages(chatAtStart, PAGE, oldest.ts)
      // The user may have opened another chat meanwhile: its list must not get these messages.
      if (stale()) return
      setMessages((current) => [...page.messages, ...current])
      setHasMore(page.hasMore)
    } catch (err: unknown) {
      if (!stale()) setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed')))
    } finally {
      if (!stale()) setOlderBusy(false)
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
    } catch (err: unknown) {
      setSendError(extractErrorMessage(err, translateNow('whatsapp.sendFailed')))
      setSending(false)
      return
    }
    try {
      // The sent message arrives through the connection a moment later; ask for the newest page again.
      // A failure here is no send failure: the message is gone already.
      await new Promise((resolve) => setTimeout(resolve, 600))
      const page = await apiClient.getWhatsAppMessages(selected, PAGE)
      if (selectedNow.current === selected) setMessages((current) => mergeNewest(current, page.messages))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.messagesFailed')))
    } finally {
      setSending(false)
    }
  }, [apiClient, selected, draft, sending, attachment, replyTo])

  const handleReact = async (message: WhatsAppMessageInfo, emoji: string) => {
    if (!apiClient || selected === null || reactPending.has(message.id)) return
    const chatAtStart = selected
    setReactError(null)
    setReactPending((s) => new Set(s).add(message.id))
    try {
      await apiClient.reactToWhatsAppMessage(chatAtStart, message.id, emoji)
      if (selectedNow.current !== chatAtStart) return
      const reactions = withOwnReaction(message.reactions, emoji, Math.floor(Date.now() / 1000))
      setMessages((current) => current.map((m) => {
        if (m.id !== message.id) return m
        const { reactions: _old, ...rest } = m
        return reactions ? { ...rest, reactions } : rest
      }))
    } catch (err: unknown) {
      // The error belongs to the message that was reacted to, not to the compose field.
      if (selectedNow.current === chatAtStart) setReactError({ id: message.id, text: extractErrorMessage(err, translateNow('whatsapp.reactFailed')) })
    } finally {
      setReactPending((s) => { const next = new Set(s); next.delete(message.id); return next })
    }
  }

  /** The name of a message's or reaction's author: a known chat's name, else the name the sender's messages carry. */
  const reactorNames = useMemo(() => {
    const names = new Map<string, string>()
    for (const x of messages) if (x.senderName && !names.has(x.sender)) names.set(x.sender, x.senderName)
    for (const c of chats ?? []) if (c.name) names.set(c.id, c.name)
    return names
  }, [messages, chats])
  const reactorName = (sender: string): string => chatTitleOf({ id: sender, name: reactorNames.get(sender) ?? '', isGroup: false }, t)

  const handleDelete = async (message: WhatsAppMessageInfo, scope: 'me' | 'everyone') => {
    if (!apiClient || selected === null) return
    const chatAtStart = selected
    setConfirmDelete(null)
    try {
      await apiClient.deleteWhatsAppMessage(chatAtStart, message.id, scope)
      if (selectedNow.current !== chatAtStart) return
      setMessages((current) => scope === 'me'
        ? current.filter((m) => m.id !== message.id)
        : current.map((m) => (m.id === message.id ? { ...m, deleted: true, text: '', media: undefined, thumb: undefined, mediaLoadable: false } : m)))
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('whatsapp.deleteFailed')))
    }
  }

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

  // Media that exists only on the phone (history) is fetched for the newest few images, one after the other.
  useEffect(() => {
    if (!apiClient || selected === null || loadedFor !== selected || status?.state !== 'open') return
    if (autoLoaded.current.has(selected)) return
    const loadable = messages.filter((m) => m.mediaLoadable && !m.media && AUTO_LOAD_KINDS.has(m.kind))
    const wanted = [...loadable.filter((m) => m.kind !== 'video').slice(-AUTO_LOAD_MAX), ...loadable.filter((m) => m.kind === 'video').slice(-AUTO_LOAD_MAX)]
    autoLoaded.current.add(selected)
    if (wanted.length === 0) return
    const chatAtStart = selected
    void (async () => {
      for (const message of wanted) {
        if (selectedNow.current !== chatAtStart) return
        try {
          const media = await apiClient.loadWhatsAppMedia(chatAtStart, message.id)
          if (selectedNow.current !== chatAtStart) return
          setMessages((current) => current.map((m) => (m.id === message.id ? { ...m, media: { file: m.id, mime: media.mime, size: media.size }, mediaLoadable: false } : m)))
        } catch (err: unknown) {
          // The phone may be offline or the file gone: say so once and leave the "load" buttons for the rest.
          if (selectedNow.current === chatAtStart) setError(extractErrorMessage(err, translateNow('whatsapp.loadMediaFailed')))
          return
        }
      }
    })()
  }, [apiClient, selected, loadedFor, status?.state, messages])

  /** Imports the open chat, or only the message `messageId` when given. */
  const handleImport = async (messageId?: string, chatId?: string) => {
    const chatAtStart = chatId ?? selected
    if (!apiClient || chatAtStart === null || importing) return
    setImporting(true)
    // From the chat list the chat is not opened (and not marked read): the result is a toast, not a note under the header.
    const fromList = chatId !== undefined && chatId !== selected
    if (!fromList) setImportNote(null)
    try {
      const result = await apiClient.importWhatsApp(chatAtStart, messageId === undefined ? undefined : [messageId])
      const text = result.messages === 0 ? translateNow('whatsapp.importNothing') : translateNow('whatsapp.importDone', { messages: result.messages, chats: result.chats, files: result.files })
      if (fromList) showToast('success', text)
      else if (selectedNow.current === chatAtStart) setImportNote({ text, failed: false })
    } catch (err: unknown) {
      const text = extractErrorMessage(err, translateNow('whatsapp.importFailed'))
      if (fromList) showToast('error', text)
      else if (selectedNow.current === chatAtStart) setImportNote({ text, failed: true })
    } finally {
      setImporting(false)
    }
  }

  /** Puts an emoji where the cursor is (or replaces the selection) and keeps the cursor behind it. */
  const insertEmoji = (emoji: string) => {
    const box = composeInput.current
    const start = box?.selectionStart ?? draft.length
    const end = box?.selectionEnd ?? draft.length
    const next = `${draft.slice(0, start)}${emoji}${draft.slice(end)}`
    if (next.length > 4096) return
    setDraft(next)
    requestAnimationFrame(() => {
      if (!box) return
      box.focus()
      box.setSelectionRange(start + emoji.length, start + emoji.length)
    })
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

  const chat = chats?.find((c) => c.id === selected) ?? null
  /** The chat whose contact modal is open; it closes by itself when another chat is chosen. */
  const [contactFor, setContactFor] = useState<string | null>(null)
  const contactOpen = chat !== null && contactFor === chat.id
  const presence = usePresence(apiClient, chat?.id ?? null, chat?.isGroup ?? true)
  const presenceLine = presenceText(presence, t)
  /** Senders that are also stored chats: only their pictures can be asked for. */
  const knownChatIds = useMemo(() => new Set((chats ?? []).map((c) => c.id)), [chats])

  /** The newest images and videos that are stored, for the media panel. */
  const galleryItems = useMemo(
    () => messages.filter((m) => (m.media !== undefined && (m.media.mime.startsWith('image/') || m.media.mime.startsWith('video/'))) || (m.thumb && (m.kind === 'image' || m.kind === 'video'))).slice(-PANEL_MAX).reverse(),
    [messages],
  )

  /** Scrolls to a message of the open chat and marks it for a moment. */
  const showMessage = (messageId: string) => {
    const element = messagesBox.current?.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`)
    if (!element) return
    element.scrollIntoView?.({ block: 'center' })
    element.classList.add('whatsapp-message--flash')
    window.setTimeout(() => element.classList.remove('whatsapp-message--flash'), 1500)
  }

  return (
    <div className={`whatsapp-view${selected !== null ? ' whatsapp-view--chat' : ''}`}>
      <section className="whatsapp-pane whatsapp-pane--list" aria-label={t('whatsapp.chatList')}>
        {error && <p className="whatsapp-pane__status" role="alert">{error}</p>}
        {chats === null && !error && <p className="whatsapp-pane__status" role="status">{t('common.loading')}</p>}
        {status !== null && status.chatLimit > 0 && status.chats >= status.chatLimit && <p className="whatsapp-pane__status" role="status">{t('whatsapp.chatLimitReached', { n: status.chatLimit })}</p>}
        {chats !== null && chats.length === 0 && <p className="whatsapp-pane__status">{t('whatsapp.noChats')}</p>}
        {chats !== null && (
          <WhatsAppChatList
            chats={chats}
            selected={selected}
            importing={importing}
            titleOf={chatTitle}
            previewOf={(c) => previewOf(c, t)}
            dayOf={dayKey}
            onOpen={openChat}
            onMarkRead={handleMarkRead}
            onImport={(chatId) => { void handleImport(undefined, chatId) }}
          />
        )}
      </section>

      <section className="whatsapp-pane whatsapp-pane--messages" aria-label={chat ? chatTitle(chat) : t('whatsapp.messages')}>
        {chat === null && <p className="whatsapp-pane__status whatsapp-pane__status--center">{t('whatsapp.pickChat')}</p>}
        {chat !== null && (
          <>
            <header className="whatsapp-header">
              <button type="button" className="whatsapp-back" onClick={() => setSelected(null)} aria-label={t('whatsapp.back')}>
                <ArrowLeft size={16} aria-hidden="true" />
              </button>
              <WhatsAppAvatar key={chat.id} chatId={chat.id} name={chat.name} isGroup={chat.isGroup} size={32} />
              <div className="whatsapp-header__who">
                <h2 className="whatsapp-header__title">
                  <button type="button" className="whatsapp-header__name-button" onClick={() => setContactFor(chat.id)} aria-haspopup="dialog" title={t('whatsapp.contact.open', { name: chatTitle(chat) })}>
                    {chatTitle(chat)}
                  </button>
                </h2>
                {presenceLine !== '' && <span className="whatsapp-header__presence" role="status">{presenceLine}</span>}
              </div>
              <button type="button" className="whatsapp-header__import" onClick={() => setMediaPanel((open) => !open)} aria-expanded={mediaPanel} title={t('whatsapp.mediaPanelHint')}>
                <Images size={14} aria-hidden="true" />
                {t('whatsapp.mediaPanel')}
              </button>
              <button type="button" className="whatsapp-header__import" onClick={() => void handleImport()} disabled={importing} title={t('whatsapp.importChatHint')}>
                <Download size={14} aria-hidden="true" />
                {importing ? t('whatsapp.importing') : t('whatsapp.importChat')}
              </button>
              <button type="button" className="whatsapp-header__import" onClick={previewReload.start} disabled={previewReload.run?.state === 'running' || status?.state !== 'open'} title={t('whatsapp.reloadPreviewsHint')}>
                <ImageDown size={14} aria-hidden="true" />
                {t('whatsapp.reloadPreviews')}
              </button>
            </header>
            {contactOpen && <WhatsAppContactModal chatId={chat.id} title={chatTitle(chat)} isGroup={chat.isGroup} onClose={() => setContactFor(null)} />}
            {previewReload.error !== null && <p className="whatsapp-pane__status" role="alert">{previewReload.error}</p>}
            {previewReload.run !== null && previewReload.run.state !== 'idle' && previewReloadText(previewReload.run) !== '' && (
              <p className="whatsapp-pane__status" role={previewReload.run.reason === 'phone_silent' || previewReload.run.reason === 'request_failed' || previewReload.run.reason === 'not_connected' ? 'alert' : 'status'}>{previewReloadText(previewReload.run)}</p>
            )}
            {mediaPanel && (
              <div className="whatsapp-gallery" role="group" aria-label={t('whatsapp.mediaPanel')}>
                {galleryItems.length === 0 && <p className="whatsapp-pane__status">{t('whatsapp.mediaPanelEmpty')}</p>}
                {galleryItems.map((m) => (
                  <WhatsAppMediaThumb key={m.id} chatId={chat.id} messageId={m.id} mime={m.media?.mime ?? ''} name={m.fileName ?? m.media?.file ?? m.id} onOpen={() => showMessage(m.id)} thumb={m.thumb === true} video={m.kind === 'video'} />
                ))}
              </div>
            )}
            {importNote && <p className="whatsapp-pane__status" role={importNote.failed ? 'alert' : 'status'}>{importNote.text}</p>}
            <div className="whatsapp-messages" ref={messagesBox}>
              {hasMore && (
                <button type="button" className="whatsapp-older" onClick={() => void handleOlder()} disabled={loading}>
                  {t('whatsapp.older')}
                </button>
              )}
              {messages.map((m, index) => {
                const previous = messages[index - 1]
                const newDay = !previous || dayKey(previous.ts) !== dayKey(m.ts)
                const media = MEDIA_KEY[m.kind]
                const slot = avatarSlot(messages, index, chat.isGroup)
                // The name the message carries, else one known for this sender (another message of theirs, or their chat), else the number.
                const senderName = chatTitleOf({ id: m.sender, name: m.senderName ?? reactorNames.get(m.sender) ?? '', isGroup: false }, t)
                return (
                  <div key={m.id}>
                    {newDay && <div className="whatsapp-day">{dayKey(m.ts)}</div>}
                    <div className={`whatsapp-message-row${m.fromMe ? ' whatsapp-message-row--mine' : ''}`}>
                      {slot !== 'none' && (
                        slot === 'avatar'
                          ? <WhatsAppAvatar key={m.sender} chatId={m.sender} name={senderName} isGroup={false} size={28} picture={knownChatIds.has(m.sender)} colorKey={senderColorKey(m.sender, m.senderName)} />
                          : <span className="whatsapp-message-row__spacer" aria-hidden="true" />
                      )}
                      <div data-message-id={m.id} className={`whatsapp-message${m.fromMe ? ' whatsapp-message--mine' : ''}${m.media || m.thumb ? ' whatsapp-message--media' : ''}`}>
                        {!m.fromMe && chat.isGroup && <div className="whatsapp-message__sender">{senderName}</div>}
                        {m.media && selected !== null
                          ? <WhatsAppMedia chatId={selected} messageId={m.id} mime={m.media.mime} name={m.fileName ?? m.media.file} thumb={m.thumb === true} />
                          : m.thumb && selected !== null && (m.kind === 'image' || m.kind === 'video')
                            ? <WhatsAppPreview chatId={selected} messageId={m.id} name={m.fileName ?? m.id} video={m.kind === 'video'} />
                            : media !== '' && <div className="whatsapp-message__media">[{t(media as 'whatsapp.media.image')}{m.fileName ? `: ${m.fileName}` : ''}]</div>}
                        {m.mediaLoadable && !m.media && (
                          <button type="button" className="whatsapp-message__action" onClick={() => void handleLoadMedia(m)} disabled={loadingMedia === m.id || status?.state !== 'open'}>
                            {loadingMedia === m.id ? t('whatsapp.loadingMedia') : t('whatsapp.loadMedia')}
                          </button>
                        )}
                        {m.deleted
                          ? <div className="whatsapp-message__text whatsapp-message__deleted">{t('whatsapp.messageDeleted')}</div>
                          : m.text !== '' && <div className="whatsapp-message__text">{m.text}</div>}
                        <WhatsAppReactions reactions={m.reactions} nameOf={reactorName} />
                        {reactError?.id === m.id && <p className="whatsapp-reaction-error" role="alert">{reactError.text}</p>}
                        <div className="whatsapp-message__foot">
                          {m.edited && !m.deleted && <span className="whatsapp-message__edited">{t('whatsapp.messageEdited')}</span>}
                          <span className="whatsapp-message__time">{new Date(m.ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                          {m.fromMe && <WhatsAppStatusIcon status={m.status} error={m.statusError} />}
                          <WhatsAppMessageMenu
                            canSend={status?.state === 'open'}
                            importing={importing}
                            mediaLoadable={m.mediaLoadable === true && !m.media}
                            loadingMedia={loadingMedia === m.id}
                            mine={m.fromMe}
                            deleted={m.deleted === true}
                            ownReaction={ownReaction(m.reactions)}
                            onReact={(emoji) => void handleReact(m, emoji)}
                            onAction={(action) => {
                              if (action === 'reply') setReplyTo(m)
                              else if (action === 'import') void handleImport(m.id)
                              else if (action === 'deleteMe') setConfirmDelete({ message: m, scope: 'me' })
                              else if (action === 'deleteAll') setConfirmDelete({ message: m, scope: 'everyone' })
                              else void handleLoadMedia(m)
                            }}
                          />
                        </div>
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
              {emojiOpen && <WhatsAppEmojiPicker onPick={insertEmoji} onClose={() => setEmojiOpen(false)} />}
              <div className="whatsapp-compose__row">
                <input ref={fileInput} type="file" className="whatsapp-compose__file" tabIndex={-1} aria-hidden="true" onChange={(e) => handleAttach(e.target.files?.[0] ?? null)} disabled={status?.state !== 'open' || sending} />
                <button type="button" className="whatsapp-compose__tool" onClick={() => fileInput.current?.click()} aria-label={t('whatsapp.attach')} title={t('whatsapp.attach')} disabled={status?.state !== 'open' || sending}>
                  <Plus size={18} aria-hidden="true" />
                </button>
                <button type="button" className="whatsapp-compose__tool" data-whatsapp-emoji-toggle="" onClick={() => setEmojiOpen((open) => !open)} aria-label={t('whatsapp.emoji')} title={t('whatsapp.emoji')} aria-expanded={emojiOpen} disabled={status?.state !== 'open' || sending}>
                  <Smile size={18} aria-hidden="true" />
                </button>
                <textarea
                  ref={composeInput}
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
                <button type="submit" className="whatsapp-compose__send" aria-label={sending ? t('whatsapp.sending') : t('whatsapp.send')} title={sending ? t('whatsapp.sending') : t('whatsapp.send')} disabled={status?.state !== 'open' || sending || (draft.trim() === '' && attachment === null)}>
                  <SendHorizontal size={18} aria-hidden="true" />
                </button>
              </div>
              <p className="whatsapp-compose__hint">{t('whatsapp.composeHint')}</p>
            </form>
          </>
        )}
      </section>
      <ConfirmModal
        open={confirmDelete !== null}
        title={t('whatsapp.deleteTitle')}
        message={confirmDelete?.scope === 'everyone' ? t('whatsapp.deleteAllMessage') : t('whatsapp.deleteMeMessage')}
        confirmLabel={t('whatsapp.deleteConfirm')}
        onConfirm={() => { if (confirmDelete) void handleDelete(confirmDelete.message, confirmDelete.scope) }}
        onCancel={() => setConfirmDelete(null)}
      />
    </div>
  )
}
