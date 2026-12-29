/**
 * WhatsAppConfigStore — settings of one user, stored as `data/whatsapp/config/<ownerId>.json`
 * (atomic writes, serialized per user). The settings name the user's own target vault.
 */

import { readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedJsonFileStore } from '../shared/json-file-store.js'
import { DEFAULT_WHATSAPP_CONFIG } from './types.js'
import type { IWhatsAppConfigStore, WhatsAppConfig } from './types.js'

const MAX_FOLDER_LENGTH = 200

/**
 * Checks and cleans a target folder: without surrounding slashes, no hidden segment (it would vanish
 * from the file tree). Returns the reason when it is not allowed.
 */
export function checkWhatsAppFolder(input: string): { ok: true; folder: string } | { ok: false; reason: string } {
  const folder = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (folder === '') return { ok: false, reason: 'Der Ordner darf nicht leer sein' }
  if (folder.length > MAX_FOLDER_LENGTH) return { ok: false, reason: `Der Ordner ist länger als ${MAX_FOLDER_LENGTH} Zeichen` }
  if (/[\0<>:"|?*]/.test(folder)) return { ok: false, reason: 'Der Ordner enthält ein nicht erlaubtes Zeichen' }
  for (const segment of folder.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return { ok: false, reason: 'Der Ordner enthält einen ungültigen Teil' }
    if (segment.startsWith('.')) return { ok: false, reason: 'Ein Teil des Ordners beginnt mit einem Punkt und wäre versteckt' }
  }
  return { ok: true, folder }
}

/** True for an IANA time zone name the runtime knows. */
export function isKnownTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** Keeps only valid fields; anything else falls back to the default at read time. */
export function sanitizeWhatsAppConfig(raw: unknown): Partial<WhatsAppConfig> {
  const parsed = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const out: Partial<WhatsAppConfig> = {}
  if (parsed['vaultId'] === null) out.vaultId = null
  else if (typeof parsed['vaultId'] === 'string' && /^[0-9a-f]{12}$/.test(parsed['vaultId'])) out.vaultId = parsed['vaultId']
  if (typeof parsed['folder'] === 'string') {
    const checked = checkWhatsAppFolder(parsed['folder'])
    if (checked.ok) out.folder = checked.folder
  }
  if (typeof parsed['timezone'] === 'string' && isKnownTimeZone(parsed['timezone'])) out.timezone = parsed['timezone']
  if (typeof parsed['autoImport'] === 'boolean') out.autoImport = parsed['autoImport']
  return out
}

export class WhatsAppConfigStore implements IWhatsAppConfigStore {
  private readonly store: KeyedJsonFileStore<Partial<WhatsAppConfig>>
  private readonly dir: string

  constructor(dataDir: string, private readonly logger: ILogger) {
    this.dir = path.join(dataDir, 'whatsapp', 'config')
    this.store = new KeyedJsonFileStore<Partial<WhatsAppConfig>>(
      (ownerId) => path.join(this.dir, `${ownerId}.json`),
      {},
      sanitizeWhatsAppConfig,
      (error) => this.logger.error('Failed to load WhatsApp config', { error: String(error) }),
    )
  }

  async get(ownerId: string): Promise<WhatsAppConfig> {
    return { ...DEFAULT_WHATSAPP_CONFIG, ...(await this.store.read(ownerId)) }
  }

  async patch(ownerId: string, patch: Partial<WhatsAppConfig>): Promise<WhatsAppConfig> {
    const next = await this.store.mutate(ownerId, (current) => ({ ...current, ...patch }))
    return { ...DEFAULT_WHATSAPP_CONFIG, ...next }
  }

  /** Ids of the users that have settings. */
  async listOwnerIds(): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(this.dir)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    return files.filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -'.json'.length))
  }

  async clearVault(vaultId: string): Promise<number> {
    let cleared = 0
    for (const ownerId of await this.listOwnerIds()) {
      await this.store.mutate(ownerId, (current) => {
        if (current.vaultId !== vaultId) return current
        cleared++
        return { ...current, vaultId: null }
      })
    }
    return cleared
  }

  async removeOwner(ownerId: string): Promise<void> {
    await rm(path.join(this.dir, `${ownerId}.json`), { force: true })
  }
}
