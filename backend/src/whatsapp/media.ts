/**
 * Which media Slatebase keeps and how it is served. The sender controls the type a medium claims
 * (`image/svg+xml`, `text/html`), so the type it is served with comes from this short allowlist and the
 * file extension is derived from it, never from the sender's file name. Everything outside the list is
 * served as a download of opaque bytes.
 */

import type { WhatsAppMessageKind } from './types.js'

interface MediaRule { ext: string; inline: boolean }

/** Types the browser may show inline (`<img>`, `<audio>`, `<video>`). No script can run from any of them. */
const INLINE_TYPES: Record<string, MediaRule> = {
  'image/jpeg': { ext: 'jpg', inline: true },
  'image/png': { ext: 'png', inline: true },
  'image/gif': { ext: 'gif', inline: true },
  'image/webp': { ext: 'webp', inline: true },
  'audio/ogg': { ext: 'ogg', inline: true },
  'audio/mpeg': { ext: 'mp3', inline: true },
  'audio/mp4': { ext: 'm4a', inline: true },
  'audio/aac': { ext: 'aac', inline: true },
  'video/mp4': { ext: 'mp4', inline: true },
  'video/webm': { ext: 'webm', inline: true },
}

/** Extensions that a browser or the vault would treat as active content; never kept from a file name. */
const ACTIVE_EXTENSIONS = new Set(['html', 'htm', 'xhtml', 'svg', 'xml', 'js', 'mjs', 'css', 'php', 'exe', 'bat', 'cmd', 'sh', 'com', 'scr', 'msi', 'jar', 'thb'])

export const DOWNLOAD_TYPE = 'application/octet-stream'

/** Kinds whose body can be downloaded. */
export function isMediaKind(kind: WhatsAppMessageKind): boolean {
  return kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'document' || kind === 'sticker'
}

/**
 * The type and extension a medium is stored and served with. `claimed` is what WhatsApp says (the
 * sender's word); `fileName` only lends its extension to documents, and only a plain one.
 */
export function mediaTypeFor(kind: WhatsAppMessageKind, claimed: string | undefined, fileName: string | undefined): { ext: string; mime: string; inline: boolean } {
  const base = (claimed ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  const known = INLINE_TYPES[base]
  if (known) return { ext: known.ext, mime: base, inline: true }
  if (kind === 'sticker') return { ext: 'webp', mime: 'image/webp', inline: true }
  if (base === 'application/pdf') return { ext: 'pdf', mime: base, inline: false }
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(fileName ?? '')?.[1]?.toLowerCase()
  const ext = fromName && !ACTIVE_EXTENSIONS.has(fromName) ? fromName : 'bin'
  return { ext, mime: DOWNLOAD_TYPE, inline: false }
}

/** A message id as file name part: letters, digits, `_` and `-` only. */
export function safeIdPart(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80)
}

/** The file a message's preview picture is stored under (next to the medium, same quota). */
export function thumbFileName(messageId: string): string {
  return `${safeIdPart(messageId)}.thb`
}

/** True when the bytes start like a JPEG (`FFD8`). The sender's claim is never trusted, so this is checked on store and on serve. */
export function isJpeg(data: Uint8Array): boolean {
  return data.length > 2 && data[0] === 0xff && data[1] === 0xd8
}

/** True for a name this module made (`<safe id>.<ext>`), so a route parameter can never leave the folder. */
export function isStoredMediaName(name: string): boolean {
  return /^[A-Za-z0-9_-]{1,80}\.[a-z0-9]{1,8}$/.test(name)
}
