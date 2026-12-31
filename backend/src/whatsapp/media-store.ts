/**
 * MediaStore — the media of one user's messages, under `data/whatsapp/media/<userId>/<chat hash>/`.
 * Names are made by this module (`<message id>.<ext>`), never taken from the sender. A quota keeps one
 * account from filling the disk: when it is full, new media is not stored (the message still is).
 */

import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isNodeError } from '../shared/fs-utils.js'
import { isStoredMediaName } from './media.js'
import { WHATSAPP_LIMITS } from './types.js'

const folderKey = (chatId: string): string => createHash('sha256').update(chatId).digest('hex').slice(0, 32)

export class MediaStore {
  private used: number | null = null

  constructor(private readonly dir: string, private readonly quotaBytes: number = WHATSAPP_LIMITS.maxMediaBytesPerUser) {}

  private fileOf(chatId: string, file: string): string {
    if (!isStoredMediaName(file)) throw new Error(`Not a stored media name: ${file}`)
    return path.join(this.dir, folderKey(chatId), file)
  }

  /** Bytes in use, counted once and then kept up to date. */
  private async usedBytes(): Promise<number> {
    if (this.used !== null) return this.used
    let total = 0
    let folders: string[] = []
    try {
      folders = await readdir(this.dir)
    } catch (error) {
      if (!(isNodeError(error) && error.code === 'ENOENT')) throw error
    }
    for (const folder of folders) {
      for (const name of await readdir(path.join(this.dir, folder))) {
        total += (await stat(path.join(this.dir, folder, name))).size
      }
    }
    this.used = total
    return total
  }

  /** Stores a medium. Returns false (and stores nothing) when the quota would be exceeded. */
  async save(chatId: string, file: string, data: Buffer): Promise<boolean> {
    const target = this.fileOf(chatId, file)
    const used = await this.usedBytes()
    if (used + data.length > this.quotaBytes) return false
    await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
    await writeFile(target, data, { mode: 0o600 })
    this.used = used + data.length
    return true
  }

  /** The bytes of a stored medium, or `null` when the file is gone. */
  async read(chatId: string, file: string): Promise<Buffer | null> {
    try {
      return await readFile(this.fileOf(chatId, file))
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return null
      throw error
    }
  }

  async has(chatId: string, file: string): Promise<boolean> {
    try {
      return (await stat(this.fileOf(chatId, file))).isFile()
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return false
      throw error
    }
  }

  /** Removes one stored file (used to undo a save whose message turned out to be gone). */
  async remove(chatId: string, file: string): Promise<void> {
    const target = this.fileOf(chatId, file)
    let size: number
    try {
      size = (await stat(target)).size
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return
      throw error
    }
    await rm(target, { force: true })
    if (this.used !== null) this.used = Math.max(0, this.used - size)
  }

  /** Removes every medium of the user. */
  async destroy(): Promise<void> {
    this.used = 0
    await rm(this.dir, { recursive: true, force: true })
  }
}
