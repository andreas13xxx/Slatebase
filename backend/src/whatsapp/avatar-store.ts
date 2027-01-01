/**
 * AvatarStore — the profile pictures of one user's chats, under `data/whatsapp/avatars/<userId>/`.
 * A picture is kept as `<chat hash>.jpg`; a chat without one leaves an empty `<chat hash>.none` marker,
 * so WhatsApp is not asked again at once. Both expire (a picture and the marker after a day; a changed picture is dropped at once).
 * Only bytes that start like a JPEG are stored, whatever the server at the other end claims.
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isNodeError } from '../shared/fs-utils.js'

const PICTURE_TTL_MS = 24 * 60 * 60 * 1000
const NONE_TTL_MS = 24 * 60 * 60 * 1000

const key = (chatId: string): string => createHash('sha256').update(chatId).digest('hex').slice(0, 32)

/** True when the bytes start like a JPEG (WhatsApp serves its pictures as JPEG). */
export function isJpeg(data: Buffer): boolean {
  return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
}

/** What the store knows about a chat's picture: bytes, "has none", or nothing current. */
export type AvatarLookup = { kind: 'picture'; data: Buffer } | { kind: 'none' } | { kind: 'unknown' }

export class AvatarStore {
  constructor(private readonly dir: string) {}

  private async fresh(file: string, ttlMs: number): Promise<boolean> {
    try {
      return Date.now() - (await stat(file)).mtimeMs < ttlMs
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return false
      throw error
    }
  }

  /** What is stored for a chat right now. */
  async lookup(chatId: string): Promise<AvatarLookup> {
    const picture = path.join(this.dir, `${key(chatId)}.jpg`)
    if (await this.fresh(picture, PICTURE_TTL_MS)) {
      try {
        return { kind: 'picture', data: await readFile(picture) }
      } catch (error) {
        if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
      }
    }
    if (await this.fresh(path.join(this.dir, `${key(chatId)}.none`), NONE_TTL_MS)) return { kind: 'none' }
    return { kind: 'unknown' }
  }

  /** Stores a picture. Returns false (and stores nothing) when the bytes are not a JPEG. */
  async savePicture(chatId: string, data: Buffer): Promise<boolean> {
    if (!isJpeg(data)) return false
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(this.dir, `${key(chatId)}.jpg`), data, { mode: 0o600 })
    await rm(path.join(this.dir, `${key(chatId)}.none`), { force: true })
    return true
  }

  /** Remembers that a chat has no picture. */
  async saveNone(chatId: string): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    await writeFile(path.join(this.dir, `${key(chatId)}.none`), '', { mode: 0o600 })
  }

  /** Forgets a chat's picture and its "has none" marker, so the next request asks WhatsApp again. */
  async invalidate(chatId: string): Promise<void> {
    await rm(path.join(this.dir, `${key(chatId)}.jpg`), { force: true })
    await rm(path.join(this.dir, `${key(chatId)}.none`), { force: true })
  }

  /** Removes every stored picture of the user. */
  async destroy(): Promise<void> {
    await rm(this.dir, { recursive: true, force: true })
  }
}
