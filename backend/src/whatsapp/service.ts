/**
 * WhatsAppService — the per-user WhatsApp links of the server: settings, connect/disconnect, the stored
 * chats, and the import into the user's own vault.
 *
 * Everything belongs to the signed-in user (id = scope of the stored keys). The notes go only into a
 * vault the user owns; ownership is checked when the vault is chosen and again on every import.
 */

import { readdir } from 'node:fs/promises'
import path, { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { SlidingWindowRateLimiter } from '../shared/sliding-window-rate-limiter.js'
import { guardedFetch } from '../shared/guarded-fetch.js'
import { isNodeError } from '../shared/fs-utils.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'
import { isAccountLinked, wipeAuthState } from './auth-store.js'
import { AvatarStore } from './avatar-store.js'
import { ChatStore } from './chat-store.js'
import { MediaStore } from './media-store.js'
import { DOWNLOAD_TYPE, isJpeg, mediaTypeFor, thumbFileName } from './media.js'
import { checkWhatsAppFolder, isKnownTimeZone } from './config-store.js'
import { WhatsAppChatNotFoundError, WhatsAppMessageNotFoundError, WhatsAppConfigError, WhatsAppNotConnectedError, WhatsAppRateLimitedError, WhatsAppVaultNotFoundError } from './errors.js'
import { importChat, wipeImportMemory } from './importer.js'
import { WhatsAppSession } from './session.js'
import { WHATSAPP_LIMITS } from './types.js'
import type { IWhatsAppConfigStore, IWhatsAppVaultAccess, WhatsAppChat, WhatsAppConfig, WhatsAppContactInfo, WhatsAppPresence, WhatsAppImportResult, WhatsAppMedia, WhatsAppMessagePage, WhatsAppPreviewReload, WhatsAppStatus, WhatsAppUpdate } from './types.js'

const MAX_PAGE = 200
/** Reactions one user may send per minute (the route allows twice as many as a safety net). */
export const REACTIONS_PER_MINUTE = 10
/** How long new messages are collected before an automatic import writes them. */
const DEFAULT_AUTO_IMPORT_DELAY_MS = 30_000

export interface WhatsAppServiceDeps {
  config: IWhatsAppConfigStore
  /** True when the vault exists and belongs to the user. */
  ownsVault: (ownerId: string, vaultId: string) => boolean
  vault: IWhatsAppVaultAccess
  keyManager: IModuleSecretKeyManager
  dataDir: string
  logger: ILogger
  /** Tells the user's open clients that something changed (SSE). */
  publish?: (userId: string, update: WhatsAppUpdate) => void
  /** Delay of the automatic import in ms (tests shorten it). */
  autoImportDelayMs?: number
  /** Called after notes were written (link index, activity, `vault:change`). */
  hooks?: {
    fileWritten?: (vaultId: string, filePath: string, content: string) => void
    changed?: (vaultId: string, filePaths: string[]) => void
  }
}

/** A file name for WhatsApp: no path, no control characters, not empty. */
export function cleanFileName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120)
  return base === '' || base === '.' || base === '..' ? 'datei' : base
}

/** WhatsApp's picture servers (`pps.whatsapp.net`, `mmg.whatsapp.net`, ...). */
const AVATAR_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.whatsapp\.net$/
const MAX_AVATAR_BYTES = 512 * 1024

interface Entry { session: WhatsAppSession; chats: ChatStore; media: MediaStore; avatars: AvatarStore }

export class WhatsAppService {
  private readonly entries = new Map<string, Entry>()
  private readonly importLocks = new KeyedMutex()
  private readonly avatarLocks = new KeyedMutex()
  /** At most {@link REACTIONS_PER_MINUTE} reactions per minute per user: each is sent in the user's name, a flood would look like spam to WhatsApp. */
  private readonly reactionLimiter = new SlidingWindowRateLimiter(REACTIONS_PER_MINUTE, 60_000)
  /** Users whose link was removed and who have not asked for a new entry since. */
  private readonly removed = new Set<string>()
  private readonly autoImportTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** What the user must still do after a logout (remove the device on the phone); shown until the next connect. */
  private readonly notices = new Map<string, string>()

  constructor(private readonly deps: WhatsAppServiceDeps) {}

  private authDir(userId: string): string { return path.join(this.deps.dataDir, 'whatsapp', 'auth', userId) }
  private chatsDir(userId: string): string { return path.join(this.deps.dataDir, 'whatsapp', 'chats', userId) }
  private importedDir(userId: string): string { return path.join(this.deps.dataDir, 'whatsapp', 'imported', userId) }
  private mediaDir(userId: string): string { return path.join(this.deps.dataDir, 'whatsapp', 'media', userId) }
  private avatarsDir(userId: string): string { return path.join(this.deps.dataDir, 'whatsapp', 'avatars', userId) }

  private entry(userId: string): Entry {
    const existing = this.entries.get(userId)
    if (existing) return existing
    this.removed.delete(userId)
    const chats = new ChatStore(this.chatsDir(userId), this.deps.logger, { mediaDir: this.mediaDir(userId), avatarsDir: this.avatarsDir(userId), importedDir: this.importedDir(userId) })
    const media = new MediaStore(this.mediaDir(userId))
    const session = new WhatsAppSession({
      userId,
      authDir: this.authDir(userId),
      keyManager: this.deps.keyManager,
      chats,
      media,
      logger: this.deps.logger,
      onUpdate: (update) => this.handleUpdate(userId, update),
      onAvatarChanged: (ids) => { void this.avatarChanged(userId, ids) },
    })
    const created = { session, chats, media, avatars: new AvatarStore(this.avatarsDir(userId)) }
    this.entries.set(userId, created)
    return created
  }

  /** A contact changed its picture: the stored one is dropped and open clients are told. */
  private async avatarChanged(userId: string, ids: string[]): Promise<void> {
    try {
      const entry = this.entries.get(userId)
      if (!entry) return
      for (const id of new Set(ids)) {
        const chatId = await entry.chats.resolve(id)
        await entry.avatars.invalidate(chatId)
        // The same person may be stored under the number and under the LID.
        if (chatId !== id) await entry.avatars.invalidate(id)
        this.handleUpdate(userId, { kind: 'avatar', chatId })
      }
    } catch (error) {
      this.deps.logger.warn('A changed WhatsApp profile picture could not be dropped', { userId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /** A live update: tell the user's clients, and plan the automatic import when new messages came. */
  private handleUpdate(userId: string, update: WhatsAppUpdate): void {
    // A link that was removed (logout, deleted user) is marked removed: its late updates are dropped.
    if (this.removed.has(userId)) return
    try {
      this.deps.publish?.(userId, update)
    } catch (error) {
      this.deps.logger.warn('Could not publish a WhatsApp update', { userId, error: error instanceof Error ? error.message : String(error) })
    }
    if (update.kind === 'message') this.planAutoImport(userId)
  }

  /** Collects new messages for a moment, then writes them into the vault if the user switched that on. */
  private planAutoImport(userId: string): void {
    if (this.autoImportTimers.has(userId)) return
    const timer = setTimeout(() => {
      this.autoImportTimers.delete(userId)
      void this.runAutoImport(userId)
    }, this.deps.autoImportDelayMs ?? DEFAULT_AUTO_IMPORT_DELAY_MS)
    timer.unref?.()
    this.autoImportTimers.set(userId, timer)
  }

  /** A planned automatic import must not run for a link that was removed. */
  private dropAutoImport(userId: string): void {
    const timer = this.autoImportTimers.get(userId)
    if (timer) clearTimeout(timer)
    this.autoImportTimers.delete(userId)
  }

  private async runAutoImport(userId: string): Promise<void> {
    try {
      if (!(await this.deps.config.get(userId)).autoImport) return
      await this.importNow(userId)
    } catch (error) {
      // Not silent: the user finds the reason in the link status next to the other problems.
      const reason = error instanceof Error ? error.message : String(error)
      this.deps.logger.warn('The automatic WhatsApp import failed', { userId, error: reason })
      this.entries.get(userId)?.session.reportProblem(`Der automatische Import ist fehlgeschlagen: ${reason}`)
    }
  }

  // ─── Settings ──────────────────────────────────────────────────────────────

  getConfig(ownerId: string): Promise<WhatsAppConfig> {
    return this.deps.config.get(ownerId)
  }

  async setConfig(ownerId: string, patch: Partial<WhatsAppConfig>): Promise<WhatsAppConfig> {
    const next: Partial<WhatsAppConfig> = {}
    if (patch.vaultId !== undefined) {
      if (patch.vaultId !== null && !this.deps.ownsVault(ownerId, patch.vaultId)) throw new WhatsAppVaultNotFoundError()
      next.vaultId = patch.vaultId
    }
    if (patch.folder !== undefined) {
      const checked = checkWhatsAppFolder(patch.folder)
      if (!checked.ok) throw new WhatsAppConfigError(checked.reason)
      next.folder = checked.folder
    }
    if (patch.autoImport !== undefined) next.autoImport = patch.autoImport
    if (patch.timezone !== undefined) {
      if (!isKnownTimeZone(patch.timezone)) throw new WhatsAppConfigError(`Die Zeitzone "${patch.timezone}" ist nicht bekannt`)
      next.timezone = patch.timezone
    }
    return this.deps.config.patch(ownerId, next)
  }

  /** The own vault the notes go to. Throws when none is chosen or it is no longer the user's. */
  private async targetOf(ownerId: string): Promise<{ vaultId: string; config: WhatsAppConfig }> {
    const config = await this.deps.config.get(ownerId)
    if (config.vaultId === null) throw new WhatsAppConfigError('Wähle zuerst einen eigenen Vault als Ziel.')
    if (!this.deps.ownsVault(ownerId, config.vaultId)) throw new WhatsAppVaultNotFoundError()
    return { vaultId: config.vaultId, config }
  }

  // ─── Link ──────────────────────────────────────────────────────────────────

  async getStatus(ownerId: string): Promise<WhatsAppStatus> {
    // The session object exists without a connection; its status is that of a stored link, nothing is started.
    const status = await this.entry(ownerId).session.getStatus()
    const notice = this.notices.get(ownerId)
    return notice !== undefined && status.lastError === null ? { ...status, lastError: notice } : status
  }

  /** Starts the link; a phone that is not linked yet gets a QR code in the status. */
  async connect(ownerId: string): Promise<WhatsAppStatus> {
    const { session } = this.entry(ownerId)
    this.notices.delete(ownerId)
    await session.start()
    return session.getStatus()
  }

  /** Closes the connection and keeps the keys. */
  async disconnect(ownerId: string): Promise<WhatsAppStatus> {
    const existing = this.entries.get(ownerId)
    if (existing) await existing.session.stop()
    return this.getStatus(ownerId)
  }

  /** Unlinks the phone and removes keys, chats and import memory. Notes already in the vault stay. */
  async logout(ownerId: string): Promise<WhatsAppStatus> {
    const { session } = this.entry(ownerId)
    // First, so that updates still arriving during the wipes find no entry and plan no import.
    this.dropAutoImport(ownerId)
    this.removed.add(ownerId)
    this.entries.delete(ownerId)
    const wasLinked = await session.isLinked()
    const told = await session.logout()
    if (wasLinked && !told) {
      // No open connection, so WhatsApp could not be told: the phone still lists this device.
      this.notices.set(ownerId, 'Das Gerät steht vielleicht noch in der Liste der verknüpften Geräte auf dem Telefon. Entferne es dort: WhatsApp, Einstellungen, Verknüpfte Geräte.')
    }
    await wipeImportMemory(this.importedDir(ownerId))
    await new MediaStore(this.mediaDir(ownerId)).destroy()
    await new AvatarStore(this.avatarsDir(ownerId)).destroy()
    return this.getStatus(ownerId)
  }

  /**
   * Unlinks the phone, removes everything stored of the link (login, chats, media, pictures, import memory)
   * and starts a new link at once, so a fresh QR code appears and WhatsApp sends the history again.
   * The settings stay: the history is only sent when a device is linked.
   */
  async reset(ownerId: string): Promise<WhatsAppStatus> {
    await this.logout(ownerId)
    return this.connect(ownerId)
  }

  /** Starts the link of every user who has stored keys (server start). Returns how many. */
  async startLinked(): Promise<number> {
    let names: string[]
    try {
      names = await readdir(path.join(this.deps.dataDir, 'whatsapp', 'auth'))
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return 0
      throw error
    }
    let started = 0
    for (const userId of names) {
      try {
        if (!(await isAccountLinked(this.authDir(userId), this.deps.keyManager, this.deps.logger))) continue
        await this.entry(userId).session.start()
        started++
      } catch (error) {
        this.deps.logger.error('Could not start the WhatsApp link of a user', { userId, error: error instanceof Error ? error.message : String(error) })
      }
    }
    return started
  }

  /** Stops every link, keeping the keys (server shutdown). */
  async stopAll(): Promise<void> {
    for (const timer of this.autoImportTimers.values()) clearTimeout(timer)
    this.autoImportTimers.clear()
    for (const [userId, { session }] of this.entries) {
      await session.stop().catch((error: unknown) => this.deps.logger.error('Could not stop the WhatsApp link of a user', { userId, error: String(error) }))
    }
  }

  /** Removes everything of a deleted user: the link (WhatsApp is told), keys, chats, settings. */
  async removeUser(userId: string): Promise<void> {
    const { session } = this.entry(userId)
    this.dropAutoImport(userId)
    this.removed.add(userId)
    this.entries.delete(userId)
    const wasLinked = await session.isLinked().catch(() => false)
    const told = await session.logout().catch((error: unknown) => {
      this.deps.logger.error('WhatsApp logout of a deleted user failed', { userId, error: String(error) })
      return false
    })
    if (wasLinked && !told) this.deps.logger.warn('A deleted user was not logged out of WhatsApp: the device may still be listed on their phone', { userId })
    await wipeAuthState(this.authDir(userId))
    await new ChatStore(this.chatsDir(userId), this.deps.logger, { mediaDir: this.mediaDir(userId), avatarsDir: this.avatarsDir(userId), importedDir: this.importedDir(userId) }).destroy()
    await wipeImportMemory(this.importedDir(userId))
    await new MediaStore(this.mediaDir(userId)).destroy()
    await new AvatarStore(this.avatarsDir(userId)).destroy()
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  /** The user's chat store: one per user, also before a connection exists, so two writers never hold two copies. */
  private chatsOf(ownerId: string): ChatStore {
    return this.entry(ownerId).chats
  }

  private mediaOf(ownerId: string): MediaStore {
    return this.entry(ownerId).media
  }

  /**
   * A stored medium of a message, ready to serve. The type is the one this module stored (from an
   * allowlist); anything that is not safe to show inline is served as a download.
   */
  async getMedia(ownerId: string, rawChatId: string, messageId: string): Promise<{ data: Buffer; mime: string; inline: boolean; name: string }> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    const message = await this.chatsOf(ownerId).findMessage(chatId, messageId)
    // A message deleted for everyone serves no medium, even to someone who knows the URL.
    if (!message?.media || message.deleted) throw new WhatsAppChatNotFoundError()
    const data = await this.mediaOf(ownerId).read(chatId, message.media.file)
    if (data === null) throw new WhatsAppChatNotFoundError()
    const inline = message.media.mime !== DOWNLOAD_TYPE && message.media.mime !== 'application/pdf'
    return { data, mime: message.media.mime, inline, name: message.media.file }
  }

  /** The preview picture (JPEG) of an image or video message; same owner check as {@link getMedia}. */
  async getThumb(ownerId: string, rawChatId: string, messageId: string): Promise<Buffer> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    if (await this.chatsOf(ownerId).isDeleted(chatId, messageId)) throw new WhatsAppChatNotFoundError()
    // The file is looked up by name: no read of the whole message file per preview (a chat shows dozens).
    // Only this user's own media folder is read, and a message that has no preview has no file.
    const data = await this.mediaOf(ownerId).read(chatId, thumbFileName(messageId))
    // Only real JPEG bytes leave the server, whatever the file holds.
    if (data === null || !isJpeg(data)) throw new WhatsAppChatNotFoundError()
    return data
  }

  /**
   * The profile picture of a stored chat as JPEG bytes, or `null` when it has none or cannot be fetched
   * now (no connection). Pictures are kept for a week; one WhatsApp lookup runs at a time per user.
   */
  async getAvatar(ownerId: string, rawChatId: string): Promise<Buffer | null> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    if (!(await this.chatsOf(ownerId).getChat(chatId))) throw new WhatsAppChatNotFoundError()
    const { avatars, session } = this.entry(ownerId)
    const known = await avatars.lookup(chatId)
    if (known.kind === 'picture') return known.data
    if (known.kind === 'none') return null
    return this.avatarLocks.runExclusive(ownerId, async () => {
      // Another request may have fetched it while this one waited.
      const again = await avatars.lookup(chatId)
      if (again.kind === 'picture') return again.data
      if (again.kind === 'none') return null
      let url: string | undefined
      try {
        url = await session.profilePictureUrl(chatId)
      } catch (error) {
        if (error instanceof WhatsAppNotConnectedError) return null
        this.deps.logger.warn('A WhatsApp profile picture could not be looked up', { userId: ownerId, error: error instanceof Error ? error.message : String(error) })
        return null
      }
      if (url === undefined) { await avatars.saveNone(chatId); return null }
      let host: string
      try {
        host = new URL(url).host
      } catch {
        this.deps.logger.warn('WhatsApp sent a profile picture address that is not a URL', { userId: ownerId })
        return null
      }
      if (!AVATAR_HOST.test(host)) {
        this.deps.logger.warn('WhatsApp sent a profile picture address outside whatsapp.net; it was not fetched', { userId: ownerId, host })
        return null
      }
      try {
        const response = await guardedFetch(url, { allowedHosts: new Set([host]), maxBytes: MAX_AVATAR_BYTES, timeoutMs: 10_000 })
        if (response.status !== 200 || !(await avatars.savePicture(chatId, response.body))) {
          this.deps.logger.warn('A WhatsApp profile picture could not be stored', { userId: ownerId, status: response.status })
          return null
        }
        return response.body
      } catch (error) {
        this.deps.logger.warn('A WhatsApp profile picture could not be downloaded', { userId: ownerId, error: error instanceof Error ? error.message : String(error) })
        return null
      }
    })
  }

  /** The open session of a user, or a "not connected" error. A chat must be stored: nothing goes to a number nobody wrote with. */
  private async sessionForSend(ownerId: string, chatId: string): Promise<WhatsAppSession> {
    if (!(await this.chatsOf(ownerId).getChat(chatId))) throw new WhatsAppChatNotFoundError()
    const existing = this.entries.get(ownerId)
    if (!existing) throw new WhatsAppNotConnectedError()
    return existing.session
  }

  /** What an answer quotes: the stored message it answers, as a short text. Unknown message: error. */
  private async quoteOf(ownerId: string, chatId: string, replyTo: string | undefined): Promise<{ id: string; fromMe: boolean; sender: string; preview: string } | undefined> {
    if (replyTo === undefined) return undefined
    const original = await this.chatsOf(ownerId).findMessage(chatId, replyTo)
    // An answer to a deleted message would send the deleted text back into the chat.
    if (!original || original.deleted) throw new WhatsAppChatNotFoundError()
    const label = original.text !== '' ? original.text : `[${original.kind}]`
    return { id: original.id, fromMe: original.fromMe, sender: original.origin?.sender ?? original.sender, preview: label.slice(0, 200) }
  }

  /** Sends a text into a stored chat, as an answer to `replyTo` when given. */
  async sendText(ownerId: string, rawChatId: string, text: string, replyTo?: string): Promise<void> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    const trimmed = text.trim()
    if (trimmed === '') throw new WhatsAppConfigError('Der Text darf nicht leer sein')
    if (trimmed.length > WHATSAPP_LIMITS.maxSendChars) throw new WhatsAppConfigError(`Der Text ist länger als ${WHATSAPP_LIMITS.maxSendChars} Zeichen`)
    const session = await this.sessionForSend(ownerId, chatId)
    await session.sendText(chatId, trimmed, await this.quoteOf(ownerId, chatId, replyTo))
  }

  /**
   * Reacts to a stored message with one emoji; an empty `emoji` takes the reaction back. Needs an open
   * connection and is limited to {@link REACTIONS_PER_MINUTE} per minute per user. The own reaction is stored at once.
   */
  async sendReaction(ownerId: string, rawChatId: string, messageId: string, emoji: string): Promise<void> {
    const store = this.chatsOf(ownerId)
    const chatId = await store.resolve(rawChatId)
    const session = await this.sessionForSend(ownerId, chatId)
    const target = await store.findMessage(chatId, messageId)
    if (!target || target.deleted) throw new WhatsAppMessageNotFoundError()
    if (!this.reactionLimiter.checkLimit(ownerId).allowed) throw new WhatsAppRateLimitedError()
    this.reactionLimiter.recordRequest(ownerId)
    await session.sendReaction(chatId, target, emoji)
    if (await store.setReaction(chatId, messageId, { sender: 'me', emoji, ts: Math.floor(Date.now() / 1000) })) this.handleUpdate(ownerId, { kind: 'message', chatId })
  }

  /**
   * Deletes a message. `me` removes it from Slatebase only (the phone keeps it, the medium and preview are freed);
   * `everyone` asks WhatsApp to delete an own message for all, which WhatsApp allows for a limited time only.
   */
  async deleteMessage(ownerId: string, rawChatId: string, messageId: string, scope: 'me' | 'everyone'): Promise<void> {
    const store = this.chatsOf(ownerId)
    const chatId = await store.resolve(rawChatId)
    const target = await store.findMessage(chatId, messageId)
    if (!target) throw new WhatsAppMessageNotFoundError()
    if (scope === 'everyone') {
      if (!target.fromMe) throw new WhatsAppConfigError('Für alle löschen geht nur bei eigenen Nachrichten.')
      if (!target.deleted) {
        const session = await this.sessionForSend(ownerId, chatId)
        await session.sendRevoke(chatId, target)
        await store.setContentChange(chatId, messageId, { kind: 'revoke', text: '', sender: 'me' })
      }
      this.handleUpdate(ownerId, { kind: 'message', chatId })
      return
    }
    const removed = await store.removeMessage(chatId, messageId)
    if (!removed) throw new WhatsAppMessageNotFoundError()
    const media = new MediaStore(this.mediaDir(ownerId))
    if (removed.media) await media.remove(chatId, removed.media.file)
    if (removed.thumb) await media.remove(chatId, thumbFileName(removed.id))
    this.handleUpdate(ownerId, { kind: 'message', chatId })
  }

  /**
   * Sends a file into a stored chat: an image, a video or audio when its type is one Slatebase shows, a
   * document otherwise. The name is cleaned and the type comes from the allowlist, never from the claim
   * of the browser alone.
   */
  async sendFile(ownerId: string, rawChatId: string, file: { data: Buffer; name: string; mime: string }, caption: string, replyTo?: string): Promise<void> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    if (file.data.length === 0) throw new WhatsAppConfigError('Die Datei ist leer')
    if (file.data.length > WHATSAPP_LIMITS.maxMediaBytes) throw new WhatsAppConfigError(`Die Datei ist größer als ${Math.round(WHATSAPP_LIMITS.maxMediaBytes / 1024 / 1024)} MB`)
    const text = caption.trim()
    if (text.length > WHATSAPP_LIMITS.maxSendChars) throw new WhatsAppConfigError(`Der Text ist länger als ${WHATSAPP_LIMITS.maxSendChars} Zeichen`)
    const session = await this.sessionForSend(ownerId, chatId)
    const quoted = await this.quoteOf(ownerId, chatId, replyTo)
    const type = mediaTypeFor('document', file.mime, file.name)
    const captionPart = text === '' ? {} : { caption: text }
    if (type.inline && type.mime.startsWith('image/')) await session.send(chatId, { image: file.data, ...captionPart }, quoted)
    else if (type.inline && type.mime.startsWith('video/')) await session.send(chatId, { video: file.data, ...captionPart }, quoted)
    else if (type.inline && type.mime.startsWith('audio/')) await session.send(chatId, { audio: file.data, mimetype: type.mime }, quoted)
    else await session.send(chatId, { document: file.data, mimetype: file.mime.split(';')[0]?.trim() || DOWNLOAD_TYPE, fileName: cleanFileName(file.name), ...captionPart }, quoted)
  }

  /** Fetches the medium of an older message now (its reference was kept when the message came in). */
  async loadMedia(ownerId: string, rawChatId: string, messageId: string): Promise<WhatsAppMedia> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    const store = this.chatsOf(ownerId)
    const message = await store.findMessage(chatId, messageId)
    if (!message || message.deleted) throw new WhatsAppChatNotFoundError()
    if (message.media) return message.media
    const existing = this.entries.get(ownerId)
    if (!existing) throw new WhatsAppNotConnectedError()
    const media = await existing.session.fetchStoredMedia(chatId, message)
    await store.attachMedia(chatId, messageId, media)
    return media
  }

  /** Asks the phone again for the older messages of a chat so their previews can be stored (a run of a few requests; see `PreviewReloader`). */
  async reloadPreviews(ownerId: string, rawChatId: string): Promise<WhatsAppPreviewReload> {
    const existing = this.entries.get(ownerId)
    if (!existing) throw new WhatsAppNotConnectedError()
    if (!(await this.chatsOf(ownerId).getChat(await this.chatsOf(ownerId).resolve(rawChatId)))) throw new WhatsAppChatNotFoundError()
    return existing.session.reloadPreviews(rawChatId)
  }

  /** Where the preview reload of a chat stands. Without a session nothing runs. */
  async previewReloadStatus(ownerId: string, rawChatId: string): Promise<WhatsAppPreviewReload> {
    const existing = this.entries.get(ownerId)
    return existing ? existing.session.previewReloadStatus(rawChatId) : { state: 'idle', missing: 0, filled: 0, reason: null }
  }

  /** Marks a chat read in Slatebase. WhatsApp is not told, so the phone's own unread marks stay. */
  async markRead(ownerId: string, rawChatId: string): Promise<void> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    if (!(await this.chatsOf(ownerId).markRead(chatId))) throw new WhatsAppChatNotFoundError()
  }

  listChats(ownerId: string): Promise<WhatsAppChat[]> {
    return this.chatsOf(ownerId).listChats()
  }

  /** Whether a person is online and when they were last seen; `null` for a group, or while nothing is known yet. Needs an open connection. */
  async getPresence(ownerId: string, rawChatId: string): Promise<WhatsAppPresence | null> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    if (!(await this.chatsOf(ownerId).getChat(chatId))) throw new WhatsAppChatNotFoundError()
    return this.entry(ownerId).session.presenceOf(chatId)
  }

  /** What the contact modal shows. The "about" text needs an open connection; without one it is left out. */
  async getContact(ownerId: string, rawChatId: string): Promise<WhatsAppContactInfo> {
    const chats = this.chatsOf(ownerId)
    const chatId = await chats.resolve(rawChatId)
    const chat = await chats.getChat(chatId)
    if (!chat) throw new WhatsAppChatNotFoundError()
    let about: string | null = null
    if (!chat.isGroup) {
      try {
        about = await this.entry(ownerId).session.aboutOf(chatId)
      } catch (error) {
        if (!(error instanceof WhatsAppNotConnectedError)) this.deps.logger.warn('The WhatsApp about text could not be read', { userId: ownerId, error: error instanceof Error ? error.message : String(error) })
      }
    }
    const digits = chatId.endsWith('@s.whatsapp.net') ? (chatId.split('@')[0] ?? '') : ''
    return { id: chatId, name: chat.name, nameKind: chat.nameKind ?? null, isGroup: chat.isGroup, phone: /^\d{7,15}$/.test(digits) ? digits : null, about }
  }

  async getMessages(ownerId: string, rawChatId: string, limit: number, before?: number): Promise<WhatsAppMessagePage> {
    const chatId = await this.chatsOf(ownerId).resolve(rawChatId)
    const chats = this.chatsOf(ownerId)
    if (!(await chats.getChat(chatId))) throw new WhatsAppChatNotFoundError()
    return chats.getMessages(chatId, Math.min(Math.max(limit, 1), MAX_PAGE), before)
  }


  // ─── Import ────────────────────────────────────────────────────────────────

  /**
   * Writes the messages that are not in a note yet into the user's own vault. With `chatId` only that
   * chat is imported; with `messageIds` (and a `chatId`) only those messages. Runs one at a time per user.
   */
  async importNow(ownerId: string, rawChatId?: string, messageIds?: string[]): Promise<WhatsAppImportResult> {
    const chatId = rawChatId === undefined ? undefined : await this.chatsOf(ownerId).resolve(rawChatId)
    return this.importLocks.runExclusive(ownerId, async () => {
      const { vaultId, config } = await this.targetOf(ownerId)
      const store = this.chatsOf(ownerId)
      const chats = chatId === undefined ? await store.listChats() : [await store.getChat(chatId)]
      const result: WhatsAppImportResult = { chats: 0, messages: 0, files: 0 }
      const written: Array<{ path: string; content: string }> = []
      const attachments: string[] = []
      try {
        for (const chat of chats) {
          if (!chat) throw new WhatsAppChatNotFoundError()
          if (chat.count === 0) continue
          const done = await importChat(
            { vault: this.deps.vault, memoryDir: join(this.importedDir(ownerId), vaultId), media: { read: (chatId, file) => this.mediaOf(ownerId).read(chatId, file) } },
            vaultId, config.folder, config.timezone, chat, await store.getAllMessages(chat.id),
            messageIds === undefined ? undefined : new Set(messageIds),
          )
          written.push(...done.files)
          attachments.push(...done.attachments)
          if (done.messages === 0) continue
          result.chats++
          result.messages += done.messages
          result.files += done.files.length
        }
      } finally {
        // Notes written before a failure still need the index, the activity log and the live refresh.
        if (written.length > 0) {
          for (const file of written) this.deps.hooks?.fileWritten?.(vaultId, file.path, file.content)
          this.deps.hooks?.changed?.(vaultId, [...written.map((f) => f.path), ...attachments])
        }
      }
      if (written.length > 0) this.deps.logger.info('WhatsApp messages imported into a vault', { userId: ownerId, vaultId, ...result })
      return result
    })
  }
}
