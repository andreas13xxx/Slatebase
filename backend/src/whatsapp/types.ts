// ─── WhatsApp — types ────────────────────────────────────────────────────────

/** Settings of one user. The imported notes go to the user's own vault named in `vaultId`. */
export interface WhatsAppConfig {
  /** Own vault the notes are written to; `null` until one is chosen. */
  vaultId: string | null
  /** Vault folder the chat notes go to (no leading or trailing slash, no hidden segment). */
  folder: string
  /** IANA zone that decides which day and time a message gets in the notes. */
  timezone: string
  /** Write new messages into the vault by itself, shortly after they arrive. */
  autoImport: boolean
}

export const DEFAULT_WHATSAPP_CONFIG: WhatsAppConfig = {
  vaultId: null,
  folder: 'WhatsApp',
  timezone: 'Europe/Berlin',
  autoImport: false,
}

/** Persistence of the settings (one file per user). */
export interface IWhatsAppConfigStore {
  get(ownerId: string): Promise<WhatsAppConfig>
  patch(ownerId: string, patch: Partial<WhatsAppConfig>): Promise<WhatsAppConfig>
  /** Takes the target vault away from the user who chose `vaultId`. Returns how many users had it. */
  clearVault(vaultId: string): Promise<number>
  removeOwner(ownerId: string): Promise<void>
}

/** State of a user's link to WhatsApp. */
export type WhatsAppConnectionState =
  | 'off' // no session running and none linked
  | 'connecting'
  | 'qr' // waiting for the phone to scan `qr`
  | 'open'
  | 'closed' // linked, but the connection is down and being retried
  | 'logged-out' // WhatsApp ended the link; pair again

export interface WhatsAppStatus {
  state: WhatsAppConnectionState
  /** Text of the current QR code while `state` is `qr`; the client draws it. */
  qr: string | null
  /** True when login keys are stored (the phone stays linked across restarts). */
  linked: boolean
  /** Number or id of the linked account, once known. */
  account: string | null
  /** Last problem, in words. */
  lastError: string | null
  /** Progress of the first history download (0-100) while it runs. */
  historyProgress: number | null
  /** Stored chats and messages. */
  chats: number
  messages: number
  /** Most chats kept ({@link WHATSAPP_LIMITS.maxChats}); messages of further chats are dropped. */
  chatLimit: number
}

export type WhatsAppMessageKind = 'text' | 'image' | 'video' | 'audio' | 'document' | 'sticker' | 'location' | 'contact' | 'other'

/** One stored message. Media bodies are not stored, only that there was one. */
export interface WhatsAppMessage {
  /** WhatsApp message id; unique within a chat. */
  id: string
  /** Epoch seconds. */
  ts: number
  fromMe: boolean
  /** Who wrote it: a number or id (`jid`), for groups the member. */
  sender: string
  /** Name the sender shows (their push name), when known. */
  senderName?: string | undefined
  kind: WhatsAppMessageKind
  /** The text, or the caption of a medium. Empty when there is none. */
  text: string
  /** File name of a document, when known. */
  fileName?: string | undefined
  /** The downloaded medium, when there is one. */
  media?: WhatsAppMedia | undefined
  /** True when a small preview picture (`jpegThumbnail`, image or video) is stored for this message. */
  thumb?: boolean | undefined
  /**
   * What it takes to fetch the medium later (WhatsApp's media key and path, never shown to a client). Kept
   * for media that was not downloaded when the message arrived: the history sync, or a failed download.
   */
  mediaRef?: WhatsAppMediaRef | undefined
  /**
   * The addresses WhatsApp used for this message when they differ from `sender` and the chat (a LID where
   * the app stores the number). Needed to build the message key for a later download or a quote; never shown to a client.
   */
  origin?: { chat?: string | undefined; sender?: string | undefined } | undefined
  /** Emoji reactions, one per sender. Absent when there are none (and in chat files written before reactions were kept). */
  reactions?: WhatsAppReaction[] | undefined
  /** Delivery state of the user's own message (the ticks). Absent for incoming messages and where it is not known. */
  status?: WhatsAppMessageStatus | undefined
  /** Why a message has the state `error`: WhatsApp's text, or the code word `not_delivered`. */
  statusError?: string | undefined
  /** True when the sender changed the text after sending it; `text` is then the newest version. */
  edited?: boolean | undefined
  /** True when the sender deleted the message for everyone. The text stays on disk, but clients and later imports leave it out. */
  deleted?: boolean | undefined
  /** True when the user removed the message from Slatebase only. It stays as a tombstone so a later delivery is not stored again; clients and imports never see it. */
  gone?: boolean | undefined
}

/** An edit or a delete-for-everyone as a protocol message brings it. */
export interface WhatsAppContentChange {
  kind: 'edit' | 'revoke'
  /** The new text of an edit; empty for a revoke. */
  text: string
  /** Who sent the protocol message: `me` or the person's id. */
  sender: string
}

/** Delivery state of an own message, in the order it moves (`error` is outside it). */
export type WhatsAppMessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'played' | 'error'

/** One person's emoji reaction to a message. */
export interface WhatsAppReaction {
  /** `me` for the user's own reaction, otherwise the person's id (number id where known). */
  sender: string
  emoji: string
  /** Epoch seconds. */
  ts: number
}

/** The media descriptor of a message as JSON text (binary fields in Baileys' `BufferJSON` form). */
export interface WhatsAppMediaRef {
  /** The message content type, e.g. `imageMessage`. */
  type: string
  data: string
}

/** Why a preview reload ended without every preview (shown with a concrete text in the client). */
export type WhatsAppPreviewReloadReason =
  /** Nothing in the chat lacks a preview. */
  | 'none_missing'
  /** Every missing preview was filled. */
  | 'all_filled'
  /** WhatsApp answered, but has no older history for the rest (view-once media never has a preview). */
  | 'no_more_history'
  /** The phone did not answer in time: it is off, offline, or WhatsApp has nothing more. */
  | 'phone_silent'
  /** The link to WhatsApp ended while the reload ran. */
  | 'not_connected'
  /** Baileys refused to send the request; see `detail`. */
  | 'request_failed'
  /** Another chat of the account is being reloaded; one run at a time. */
  | 'busy'
  /** The chat was reloaded a short while ago; `detail` holds the minutes left. */
  | 'cooldown'

/** State of the "reload previews" run of one chat. */
export interface WhatsAppPreviewReload {
  state: 'idle' | 'running' | 'done'
  /** Messages without a preview when the run began. */
  missing: number
  /** Previews filled so far. */
  filled: number
  reason: WhatsAppPreviewReloadReason | null
  detail?: string | undefined
}

/** A message as a client sees it: the media reference is replaced by whether it can be fetched. */
export type WhatsAppMessageView = Omit<WhatsAppMessage, 'mediaRef'> & { mediaLoadable?: boolean }

/** A medium stored on the server for a message. */
export interface WhatsAppMedia {
  /** File name inside the chat's media folder (`<message id>.<ext>`). */
  file: string
  /** The type it is served with: from a short allowlist, never the sender's claim. */
  mime: string
  /** Size in bytes. */
  size: number
}

/** One stored chat. */
export interface WhatsAppChat {
  /** WhatsApp id (`jid`): `...@s.whatsapp.net` / `...@lid` for a person, `...@g.us` for a group. */
  id: string
  name: string
  isGroup: boolean
  /** Epoch seconds of the newest stored message, 0 when none. */
  lastTs: number
  /** Stored messages of the chat. */
  count: number
  /** Incoming messages that arrived live since the chat was last marked read in Slatebase. */
  unread: number
  /** Pinned on the phone: such chats are listed first. */
  pinned: boolean
  /** Text of the newest message (cut to {@link WHATSAPP_LIMITS.previewChars}), for the one-line preview; empty for a medium without caption. */
  lastText: string
  /** Kind of the newest message, so a medium without text can still be named in the preview. */
  lastKind: WhatsAppMessageKind
  /** True when the newest message is the user's own. */
  lastFromMe: boolean
  /** True when the newest message was deleted for everyone, so the preview has no text to show. */
  lastDeleted?: boolean | undefined
  /**
   * Where a 1:1 chat's name came from: the phone's address book (`book`) or the person's own WhatsApp name
   * (`push`). Without it (names stored earlier, a name from the chat record) a push name never replaces the name.
   */
  nameKind?: 'book' | 'push' | undefined
}

/** What a live update tells the client: something changed in one chat, or in the link itself. */
export interface WhatsAppUpdate {
  /** `avatar`: a contact's profile picture changed, the client drops what it holds for `chatId`. */
  kind: 'message' | 'status' | 'avatar'
  chatId?: string | undefined
}

/** A page of messages, newest last. */
export interface WhatsAppMessagePage {
  messages: WhatsAppMessageView[]
  /** True when older messages exist. */
  hasMore: boolean
}

/** What an import did. */
export interface WhatsAppImportResult {
  /** Chats that got new messages. */
  chats: number
  /** Messages written to notes. */
  messages: number
  /** Day notes created or extended. */
  files: number
}

/** The files the importer writes and reads. Failures other than "does not exist" throw. */
export interface IWhatsAppVaultAccess {
  /** Text of a file, or `null` when it does not exist. */
  readText(vaultId: string, filePath: string): Promise<string | null>
  /** Writes a file (versions, atomic write). */
  writeText(vaultId: string, filePath: string, content: string): Promise<void>
  /** Writes a binary file only when it does not exist yet. Returns false when it did. */
  writeBinaryIfAbsent(vaultId: string, filePath: string, data: Buffer): Promise<boolean>
}

/** What the importer needs to copy a stored medium into the vault. */
export interface IWhatsAppMediaReader {
  /** The bytes of a stored medium, or `null` when the file is gone. */
  read(chatId: string, file: string): Promise<Buffer | null>
}

/** Limits that keep a chat and an account from filling the disk. */
export const WHATSAPP_LIMITS = {
  /** Most messages kept per chat; the oldest drop out first. */
  maxMessagesPerChat: 20_000,
  /** Most chats kept. */
  maxChats: 2_000,
  /** Longest message text kept, in characters. */
  maxTextChars: 8_000,
  /** Largest medium that is downloaded, in bytes. */
  maxMediaBytes: 25 * 1024 * 1024,
  /** The preview picture WhatsApp delivers with an image or video; a bigger one is not kept. */
  maxThumbBytes: 64 * 1024,
  /** All media of one user together, in bytes. A full quota stops the download of new media. */
  maxMediaBytesPerUser: 1024 * 1024 * 1024,
  /** Longest text that can be sent, in characters. */
  maxSendChars: 4_096,
  /** Longest preview text kept per chat, in characters. */
  previewChars: 140,
} as const

/** Whether a person is online, and when they were last seen (epoch seconds; `null` when they hide it). */
export interface WhatsAppPresence {
  online: boolean
  lastSeen: number | null
}

/** What is known of a contact, for the contact modal. */
export interface WhatsAppContactInfo {
  id: string
  name: string
  /** Where the name came from; `null` when that is not known. */
  nameKind: 'book' | 'push' | null
  isGroup: boolean
  /** Digits of the phone number, when the chat is known by its number. */
  phone: string | null
  /** The person's "about" text; `null` when none, hidden, or the connection is down. */
  about: string | null
}
