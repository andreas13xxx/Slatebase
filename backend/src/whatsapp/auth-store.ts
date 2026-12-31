/**
 * Encrypted Baileys auth state — the login keys of a linked WhatsApp account.
 *
 * Whoever holds these keys controls the account, so every value is encrypted at rest with the module
 * secret key (AES-256-GCM, `SLATEBASE_MODULE_SECRET_KEY` or `data/.module-secret-key`), exactly like the
 * module secret store. That store cannot hold them: an account has thousands of small, constantly
 * changing keys, and its per-value limit is 10 KB. So each key is its own encrypted file
 * (`data/whatsapp/auth/<userId>/keys/<type>/<id>.json`, mode 0600, atomic writes), like Baileys'
 * own `useMultiFileAuthState`, but never in plain text.
 */

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { BufferJSON, initAuthCreds, proto } from '@whiskeysockets/baileys'
import type { AuthenticationCreds, AuthenticationState, SignalDataTypeMap } from '@whiskeysockets/baileys'
import type { ILogger } from '../logger/index.js'
import { isNodeError } from '../shared/fs-utils.js'
import { writeJsonFileAtomic } from '../shared/json-file-store.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/index.js'

/** Longest encoded id used as file name; longer ids are hashed (and then not listable). */
const MAX_NAME_LENGTH = 180
const FILE_MODE = 0o600

/** Key types Baileys stores: letters, digits and hyphens. Anything else is refused (never a path part). */
const TYPE_PATTERN = /^[a-z0-9-]+$/

interface EncryptedFile {
  iv: string
  ciphertext: string
}

/** Turns an id into a safe file name: `k_` + percent-encoding, or a hash when it is too long. */
export function keyFileName(id: string): string {
  const encoded = encodeURIComponent(id)
  if (encoded.length <= MAX_NAME_LENGTH) return `k_${encoded}.json`
  return `h_${createHash('sha256').update(id).digest('hex')}.json`
}

function idOfFileName(name: string): string | null {
  if (!name.startsWith('k_') || !name.endsWith('.json')) return null
  try {
    return decodeURIComponent(name.slice(2, -'.json'.length))
  } catch {
    return null
  }
}

export interface EncryptedAuthState {
  state: AuthenticationState
  /** Stores the current credentials; Baileys asks for it on every `creds.update`. */
  saveCreds: () => Promise<void>
  /** True when credentials of a linked account were found on disk. */
  linked: boolean
}

/**
 * Whether the keys under `dir` belong to a phone that finished pairing. A credentials file alone is not
 * proof: Baileys writes one as soon as a QR code is shown, long before anybody scanned it. Only a
 * paired account has `me` set. A file that cannot be read counts as not linked, with a warning.
 */
export async function isAccountLinked(dir: string, keyManager: IModuleSecretKeyManager, logger: ILogger): Promise<boolean> {
  let text: string
  try {
    text = await readFile(path.join(dir, 'creds.json'), 'utf-8')
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') return false
    throw error
  }
  try {
    const stored = JSON.parse(text) as EncryptedFile
    const creds = JSON.parse(keyManager.decrypt(stored.iv, stored.ciphertext), BufferJSON.reviver) as { me?: unknown }
    return Boolean(creds.me)
  } catch (error) {
    logger.warn('The stored WhatsApp credentials could not be read; the phone counts as not linked', { error: error instanceof Error ? error.message : String(error) })
    return false
  }
}

/** Removes every stored key of the account (after a logout, or when the user is deleted). */
export async function wipeAuthState(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

/**
 * Opens the auth state under `dir`. A file that cannot be decrypted (key rotated, damaged) counts as
 * missing, with a warning: for credentials that means pairing again, for a session key that WhatsApp
 * asks the sender to send again.
 */
export async function openEncryptedAuthState(dir: string, keyManager: IModuleSecretKeyManager, logger: ILogger): Promise<EncryptedAuthState> {
  const keysDir = path.join(dir, 'keys')
  await mkdir(keysDir, { recursive: true, mode: 0o700 })

  const writeValue = async (file: string, value: unknown): Promise<void> => {
    const encrypted: EncryptedFile = keyManager.encrypt(JSON.stringify(value, BufferJSON.replacer))
    await writeJsonFileAtomic(file, encrypted, FILE_MODE)
  }

  const readValue = async (file: string): Promise<unknown> => {
    let text: string
    try {
      text = await readFile(file, 'utf-8')
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return undefined
      throw error
    }
    try {
      const parsed = JSON.parse(text) as EncryptedFile
      return JSON.parse(keyManager.decrypt(parsed.iv, parsed.ciphertext), BufferJSON.reviver)
    } catch (error) {
      logger.warn('A stored WhatsApp key could not be read and is treated as missing', { file: path.basename(file), error: error instanceof Error ? error.message : String(error) })
      return undefined
    }
  }

  const credsFile = path.join(dir, 'creds.json')
  const saved = await readValue(credsFile)
  const linked = saved !== undefined
  const creds: AuthenticationCreds = linked ? (saved as AuthenticationCreds) : initAuthCreds()

  const typeDir = (type: string): string => {
    if (!TYPE_PATTERN.test(type)) throw new Error(`Unexpected WhatsApp key type: ${type}`)
    return path.join(keysDir, type)
  }

  const state: AuthenticationState = {
    creds,
    keys: {
      async get(type, ids) {
        const found: { [id: string]: SignalDataTypeMap[typeof type] } = {}
        await Promise.all(ids.map(async (id) => {
          let value = await readValue(path.join(typeDir(type), keyFileName(id)))
          if (value === undefined || value === null) return
          if (type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.fromObject(value as object)
          found[id] = value as SignalDataTypeMap[typeof type]
        }))
        return found
      },
      async set(data) {
        const jobs: Array<Promise<void>> = []
        for (const [type, entries] of Object.entries(data)) {
          const base = typeDir(type)
          for (const [id, value] of Object.entries(entries ?? {})) {
            const file = path.join(base, keyFileName(id))
            jobs.push(value ? writeValue(file, value) : rm(file, { force: true }))
          }
        }
        await Promise.all(jobs)
      },
      async *listIds(type) {
        let names: string[]
        try {
          names = await readdir(typeDir(type))
        } catch (error) {
          if (isNodeError(error) && error.code === 'ENOENT') return
          throw error
        }
        for (const name of names) {
          const id = idOfFileName(name)
          if (id !== null) yield id
        }
      },
    },
  }

  // Baileys fires `creds.update` in bursts. Writes run one after the other, so an older snapshot can never land after a newer one.
  let lastSave: Promise<unknown> = Promise.resolve()
  const saveCreds = (): Promise<void> => {
    const run = lastSave.then(() => writeValue(credsFile, creds))
    lastSave = run.catch(() => undefined)
    return run
  }

  return { state, saveCreds, linked }
}
