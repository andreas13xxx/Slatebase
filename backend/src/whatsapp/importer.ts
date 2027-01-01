/**
 * Writes stored chat messages into the user's own vault as notes: one folder per chat, one note per
 * day (`<folder>/<chat>/YYYY-MM-DD.md`). Notes are only ever extended at the end, so text the user
 * added by hand stays. Which messages were written is remembered per chat (one id per line in
 * `data/whatsapp/imported/<userId>/<hash>.ids`), so a second import adds only what is new.
 */

import { createHash } from 'node:crypto'
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isNodeError } from '../shared/fs-utils.js'
import { nameFromJid } from './normalize.js'
import type { IWhatsAppMediaReader, IWhatsAppVaultAccess, WhatsAppChat, WhatsAppMessage, WhatsAppMessageKind } from './types.js'

const MEDIA_LABEL: Record<WhatsAppMessageKind, string> = {
  text: '',
  image: 'Bild',
  video: 'Video',
  audio: 'Audio',
  document: 'Dokument',
  sticker: 'Sticker',
  location: 'Standort',
  contact: 'Kontakt',
  other: 'Nachricht',
}

/**
 * Makes `[[` and `![[` in imported text literal: a backslash before each bracket, so a message cannot
 * link to or embed a vault file. `#tags` stay as they are.
 */
export function neutralizeLinks(text: string): string {
  return text.replace(/\[\[/g, '\\[\\[')
}

const MAX_NAME_LENGTH = 80

/** A folder name for a chat: no path characters, no leading dot, never empty. */
export function chatFolderName(chat: Pick<WhatsAppChat, 'id' | 'name'>): string {
  const cleaned = chat.name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim()
  return cleaned === '' ? nameFromJid(chat.id) : cleaned
}

interface ZoneParts { date: string; time: string }

/** Date (`YYYY-MM-DD`) and time (`HH:mm`) of an epoch-seconds timestamp in a zone. */
export function zoneParts(ts: number, timeZone: string): ZoneParts {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts * 1000))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '00'
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

/** Width in pixels of an embedded picture or video in an imported note. */
const EMBED_WIDTH = 240

/**
 * One message as list item; further lines of the text are indented so they stay inside the item.
 * With `attachment` (the vault path of the copied medium) the label gives way to an embed: `![[path]]`
 * for what Slatebase can show (images, audio, video), a plain link for the rest.
 */
export function renderMessage(message: WhatsAppMessage, chat: WhatsAppChat, timeZone: string, attachment?: string): string {
  const { time } = zoneParts(message.ts, timeZone)
  const who = message.fromMe ? 'Ich' : neutralizeLinks(message.senderName ?? (chat.isGroup ? nameFromJid(message.sender) : (chat.name || nameFromJid(message.sender))))
  const label = MEDIA_LABEL[message.kind]
  const detail = message.kind === 'document' && message.fileName ? `${label}: ${neutralizeLinks(message.fileName)}` : label
  const embeds = message.media?.mime.startsWith('image/') || message.media?.mime.startsWith('audio/') || message.media?.mime.startsWith('video/')
  // Pictures and videos are embedded small (Obsidian's `|width`); a click opens them full size.
  const sized = message.media?.mime.startsWith('image/') || message.media?.mime.startsWith('video/')
  const media = attachment ? (embeds ? `![[${attachment}${sized ? `|${EMBED_WIDTH}` : ''}]]` : `[[${attachment}]]`) : detail !== '' ? `[${detail}]` : ''
  const body = [media, neutralizeLinks(message.text)].filter((part) => part !== '').join(' ')
  const lines = body.split(/\r?\n/)
  const first = `- **${time}** ${who}: ${lines[0] ?? ''}`.trimEnd()
  return [first, ...lines.slice(1).map((l) => `  ${l}`.trimEnd())].join('\n')
}

export interface ImportDeps {
  vault: IWhatsAppVaultAccess
  /** The stored media, copied next to the notes. Without it media stays a label. */
  media?: IWhatsAppMediaReader
  /** Directory holding the imported-id files of this user. */
  memoryDir: string
}

const memoryFile = (dir: string, chatId: string): string => path.join(dir, `${createHash('sha256').update(chatId).digest('hex').slice(0, 32)}.ids`)

async function readImportedIds(dir: string, chatId: string): Promise<Set<string>> {
  try {
    const text = await readFile(memoryFile(dir, chatId), 'utf-8')
    return new Set(text.split('\n').filter((l) => l !== ''))
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return new Set()
    throw error
  }
}

const folderFile = (dir: string, chatId: string): string => memoryFile(dir, chatId).replace(/\.ids$/, '.folder')

/**
 * The folder name a chat is imported into. It is chosen once and then kept, so a chat that is renamed
 * later keeps writing into its old folder, and two chats with the same name do not share one.
 */
async function resolveChatFolder(dir: string, chat: WhatsAppChat): Promise<string> {
  const file = folderFile(dir, chat.id)
  try {
    const kept = (await readFile(file, 'utf-8')).trim()
    if (kept !== '') return kept
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
  }
  let taken = new Set<string>()
  try {
    const names = (await readdir(dir)).filter((n) => n.endsWith('.folder'))
    taken = new Set(await Promise.all(names.map(async (n) => (await readFile(path.join(dir, n), 'utf-8')).trim())))
  } catch (error) {
    if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
  }
  const base = chatFolderName(chat)
  const chosen = taken.has(base) ? `${base} (${nameFromJid(chat.id)})` : base
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await writeFile(file, `${chosen}\n`, { encoding: 'utf-8', mode: 0o600 })
  return chosen
}

/** Forgets what was imported (user deleted). */
export async function wipeImportMemory(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

/**
 * Writes the messages of one chat that are not in a note yet (only the ones in `only`, when given).
 * A message picked on its own is appended to its day note, so it may stand out of time order there. Returns the number of messages and the
 * day notes written. A note that cannot be read is an error, never "empty": it would be overwritten.
 */
export async function importChat(
  deps: ImportDeps,
  vaultId: string,
  baseFolder: string,
  timeZone: string,
  chat: WhatsAppChat,
  messages: WhatsAppMessage[],
  only?: ReadonlySet<string>,
): Promise<{ messages: number; files: Array<{ path: string; content: string }>; attachments: string[] }> {
  const done = await readImportedIds(deps.memoryDir, chat.id)
  // A message deleted for everyone is not copied into notes.
  const fresh = messages.filter((m) => !m.deleted && !done.has(m.id) && (only === undefined || only.has(m.id)))
  if (fresh.length === 0) return { messages: 0, files: [], attachments: [] }

  const folder = `${baseFolder}/${await resolveChatFolder(deps.memoryDir, chat)}`
  const byDay = new Map<string, WhatsAppMessage[]>()
  for (const message of fresh) {
    const { date } = zoneParts(message.ts, timeZone)
    const list = byDay.get(date) ?? []
    list.push(message)
    byDay.set(date, list)
  }

  const written: string[] = []
  const files: Array<{ path: string; content: string }> = []

  // Media first: a note must not point at a file that is not there. A medium that is gone stays a label.
  const attachments = new Map<string, string>()
  const binaries: string[] = []
  for (const message of fresh) {
    if (!message.media || !deps.media) continue
    const data = await deps.media.read(chat.id, message.media.file)
    if (data === null) continue
    const target = `${folder}/attachments/${message.media.file}`
    const created = await deps.vault.writeBinaryIfAbsent(vaultId, target, data)
    if (created) binaries.push(target)
    attachments.set(message.id, target)
  }
  for (const [date, dayMessages] of [...byDay].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = `${folder}/${date}.md`
    const existing = await deps.vault.readText(vaultId, file)
    const block = dayMessages.map((m) => renderMessage(m, chat, timeZone, attachments.get(m.id))).join('\n')
    const head = existing === null ? `# ${neutralizeLinks(chat.name || nameFromJid(chat.id))} – ${date}\n\n` : existing.endsWith('\n') ? existing : `${existing}\n`
    const content = `${head}${block}\n`
    await deps.vault.writeText(vaultId, file, content)
    files.push({ path: file, content })
    // Remembered per day, right after it was written: a failure later leaves the earlier days done.
    written.push(...dayMessages.map((m) => m.id))
    await mkdir(deps.memoryDir, { recursive: true, mode: 0o700 })
    await appendFile(memoryFile(deps.memoryDir, chat.id), dayMessages.map((m) => m.id).join('\n') + '\n', { encoding: 'utf-8', mode: 0o600 })
  }
  return { messages: written.length, files, attachments: binaries }
}
