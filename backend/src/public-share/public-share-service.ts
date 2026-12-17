// ─── Public Share Links — Service ────────────────────────────────────────────

import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import { promisify } from 'node:util'
import { stripFrontmatter } from './embed-extraction.js'
import { resolveEmbeds, toPublicEmbeds } from './embed-resolver.js'
import {
  PublicShareConflictError,
  PublicShareNotFoundError,
  PublicSharePasswordRequiredError,
  PublicShareValidationError,
} from './errors.js'
import type { IPublicShareStore } from './public-share-store.js'
import type {
  CreatedPublicShare,
  CreatePublicShareInput,
  EmbedPreviewEntry,
  EmbedResolverLimits,
  IPublicShareVaultAccess,
  PublicAsset,
  PublicNoteView,
  PublicShare,
  PublicShareSummary,
  ResolvedEmbeds,
  UpdatePublicShareInput,
} from './types.js'
import { DEFAULT_EMBED_LIMITS } from './types.js'

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>

const PASSWORD_MIN_LENGTH = 8
const PASSWORD_MAX_LENGTH = 256
const SCRYPT_KEY_LENGTH = 64
/** `lastAccessAt` is rewritten at most this often, so reads do not become writes. */
const LAST_ACCESS_GRANULARITY_MS = 60_000
/** How long resolved embeds are reused for the asset requests that follow a page view. */
const EMBED_CACHE_TTL_MS = 10_000
const EMBED_CACHE_MAX_ENTRIES = 100

/** Credentials presented by a public reader for a password-protected link. */
export interface PublicShareCredentials {
  /** Plain password, checked against the stored hash. */
  password?: string
  /** True once the caller verified the password earlier (unlock cookie). */
  unlocked?: boolean
}

/** Business logic for public share links. */
export interface IPublicShareService {
  /** Creates a link for a note. The returned token is the only time it is available. */
  create(input: CreatePublicShareInput): Promise<CreatedPublicShare>
  /** Links of one vault, without secrets. */
  listForVault(vaultId: string): Promise<PublicShareSummary[]>
  /** Links created by one user across all vaults, without secrets. */
  listForUser(userId: string): Promise<PublicShareSummary[]>
  /** Returns one link by ID, or `null`. */
  get(id: string): Promise<PublicShareSummary | null>
  /** Changes expiry or password. Throws `PublicShareNotFoundError` for an unknown ID. */
  update(id: string, input: UpdatePublicShareInput): Promise<PublicShareSummary>
  /**
   * Replaces the token of a link in place: the old URL stops working at once, while password,
   * expiry and creator are kept. Throws `PublicShareNotFoundError` for an unknown ID.
   */
  regenerate(id: string): Promise<CreatedPublicShare>
  /** Revokes a link. Returns `false` if the ID is unknown. */
  revoke(id: string): Promise<boolean>
  /** True if the token belongs to a live link that requires a password. */
  requiresPassword(token: string): Promise<boolean>
  /**
   * Opaque value that changes whenever the link's password is set, changed or removed, or `null` if
   * the token is not live, its creator may no longer publish from the vault, or it has no password. Callers bind an "unlocked" cookie to it so that a
   * password change invalidates earlier unlocks.
   */
  unlockVersion(token: string): Promise<string | null>
  /** Checks a password for a live link. Unknown/expired tokens and unauthorized creators yield `false`. */
  verifyPassword(token: string, password: string): Promise<boolean>
  /** Rendered view of the shared note with its embeds (live state, resolved per call). */
  getNote(token: string, credentials?: PublicShareCredentials): Promise<PublicNoteView>
  /** Bytes of an asset embedded (transitively) by the shared note. */
  getAsset(token: string, ref: string, credentials?: PublicShareCredentials): Promise<PublicAsset>
  /** What a link for this note would include, for the sharing dialog. */
  previewEmbeds(vaultId: string, filePath: string): Promise<EmbedPreviewEntry[]>
  /** Rewrites links after a rename or move of a file or folder. */
  onFileRenamed(vaultId: string, oldPath: string, newPath: string): Promise<void>
  /** Removes links for a deleted file or folder. */
  onFileDeleted(vaultId: string, filePath: string): Promise<void>
  /** Removes every link of a deleted vault. */
  onVaultDeleted(vaultId: string): Promise<void>
  /** Removes every link a deleted user created, in all vaults. */
  onUserDeleted(userId: string): Promise<void>
}

/** Dependencies of {@link createPublicShareService}. */
export interface PublicShareServiceDeps {
  store: IPublicShareStore
  vault: IPublicShareVaultAccess
  limits?: EmbedResolverLimits
  /**
   * Tells whether a link's creator may still publish from the vault (vault exists, creator has write
   * access). A link is served only while this holds; it fails closed on any error. Omitted: always true.
   */
  isCreatorAuthorized?: (vaultId: string, userId: string) => Promise<boolean>
  /**
   * Called when the "last access" bookkeeping write fails. A read never fails because of it, but the failure is
   * reported so a store that cannot be written does not go unnoticed. Omitted: a console warning.
   */
  onTouchError?: (error: unknown) => void
  /** Clock, injectable for tests. */
  now?: () => Date
  /** Token generator, injectable for tests. */
  generateToken?: () => string
}

/** What {@link createCreatorAuthorizer} needs from the application. */
export interface CreatorAuthorizerDeps {
  /** Resolves if the user may write to the vault; rejects otherwise (also for an unknown vault). */
  checkWriteAccess(vaultId: string, userId: string): Promise<void>
  /** True while the user account still exists. */
  userExists(userId: string): Promise<boolean>
}

/**
 * Builds {@link PublicShareServiceDeps.isCreatorAuthorized}: the creator must still exist and still
 * have write access to the vault. A deleted account's vault shares are not removed, so write access
 * alone would keep its links public. Fails closed on any error.
 */
export function createCreatorAuthorizer(deps: CreatorAuthorizerDeps): (vaultId: string, userId: string) => Promise<boolean> {
  return async (vaultId, userId) => {
    try {
      if (!(await deps.userExists(userId))) return false
      await deps.checkWriteAccess(vaultId, userId)
      return true
    } catch {
      return false
    }
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const key = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH)
  return `${salt.toString('hex')}:${key.toString('hex')}`
}

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [saltHex, keyHex] = stored.split(':')
  if (saltHex === undefined || keyHex === undefined) return false
  const expected = Buffer.from(keyHex, 'hex')
  const actual = await scryptAsync(password, Buffer.from(saltHex, 'hex'), expected.length)
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}

/** Normalizes a vault path and rejects anything that is not a visible Markdown note. */
function normalizeNotePath(raw: string): string {
  const normalized = raw.replaceAll('\\', '/').replace(/^\/+/, '')
  const segments = normalized.split('/')
  if (
    normalized === '' ||
    normalized.includes('\0') ||
    segments.some((s) => s === '' || s === '..' || s.startsWith('.')) ||
    path.extname(normalized).toLowerCase() !== '.md'
  ) {
    throw new PublicShareValidationError('Nur sichtbare Markdown-Notizen können geteilt werden')
  }
  return normalized
}

/**
 * Normalizes a path that a delete/move hook received as the client sent it (`./a.md`, `a//b.md`,
 * `Folder/`, backslashes) to the form links are stored in. Returns `null` for a path that leaves
 * the vault.
 */
function normalizeHookPath(raw: string): string | null {
  const normalized = path.posix.normalize(raw.replaceAll('\\', '/')).replace(/^(\.?\/)+/, '').replace(/\/+$/, '')
  if (normalized === '' || normalized === '.' || normalized === '..' || normalized.startsWith('../')) return null
  return normalized
}

/**
 * Comparison key for "could this be the same file": ignores letter case and Unicode normalization.
 * Paths are stored and read byte-exact (a Linux server treats `café.md` in NFC and NFD as two
 * files), but on macOS and Windows both spellings open one file, and clients differ in which form
 * they send. Only used where treating two spellings as one is the safe error.
 */
function pathKey(filePath: string): string {
  return filePath.normalize('NFC').toLowerCase().normalize('NFC')
}

/** True if `candidate` is `base` or lies below it, ignoring letter case and Unicode normalization. */
function isSameOrBelow(candidate: string, base: string): boolean {
  const c = pathKey(candidate)
  const b = pathKey(base)
  return c === b || c.startsWith(`${b}/`)
}

/** True if a note at this path could be shared directly (visible Markdown). */
function isShareablePath(filePath: string): boolean {
  try {
    normalizeNotePath(filePath)
    return true
  } catch {
    return false
  }
}

function validatePassword(password: string): void {
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new PublicShareValidationError(
      `Das Passwort muss zwischen ${PASSWORD_MIN_LENGTH} und ${PASSWORD_MAX_LENGTH} Zeichen lang sein`,
    )
  }
}

export function toPublicShareSummary(share: PublicShare): PublicShareSummary {
  const { tokenHash: _tokenHash, passwordHash, unlockVersion: _unlockVersion, ...rest } = share
  return { ...rest, passwordProtected: passwordHash !== undefined }
}

function isExpired(share: PublicShare, now: Date): boolean {
  return share.expiresAt !== undefined && new Date(share.expiresAt).getTime() <= now.getTime()
}

/** Creates the public share service. */
export function createPublicShareService(deps: PublicShareServiceDeps): IPublicShareService {
  const { store, vault } = deps
  const limits = deps.limits ?? DEFAULT_EMBED_LIMITS
  const now = deps.now ?? (() => new Date())
  const generateToken = deps.generateToken ?? (() => randomBytes(24).toString('base64url'))

  function parseExpiry(expiresAt: string): string {
    const time = new Date(expiresAt).getTime()
    if (Number.isNaN(time) || time <= now().getTime()) {
      throw new PublicShareValidationError('Das Ablaufdatum muss in der Zukunft liegen')
    }
    return new Date(time).toISOString()
  }

  // Links a cleanup hook (delete, move, vault or user deletion) meant to remove or move while the
  // write to the store failed. They are never served again and are dropped by the next write that
  // succeeds, so a failed write cannot leave a link public for a note created later at that path.
  const unpersistedRemovals = new Set<string>()

  async function listShares(): Promise<PublicShare[]> {
    const all = await store.list()
    return unpersistedRemovals.size === 0 ? all : all.filter((s) => !unpersistedRemovals.has(s.id))
  }

  /** `store.mutate` that also persists the removals an earlier failed cleanup could not write. */
  async function mutate(fn: (shares: PublicShare[]) => PublicShare[]): Promise<void> {
    let dropped: string[] = []
    await store.mutate((all) => {
      dropped = [...unpersistedRemovals]
      return fn(all).filter((s) => !unpersistedRemovals.has(s.id))
    })
    for (const id of dropped) unpersistedRemovals.delete(id)
  }

  /**
   * Runs a cleanup write. If it fails, every link it touched (`affected`) is blocked in memory
   * instead: dropping a link is the safe error. The error is rethrown for the caller to log.
   */
  async function cleanup(affected: (share: PublicShare) => boolean, fn: (shares: PublicShare[]) => PublicShare[]): Promise<void> {
    // Decided from the cached list first, so a failed read AND a failed write together still block.
    const touched: string[] = []
    try {
      for (const s of await store.list()) if (affected(s)) touched.push(s.id)
    } catch {
      // Cache unavailable: fall back to what the mutate callback sees.
    }
    try {
      await mutate((all) => {
        for (const s of all) if (affected(s) && !touched.includes(s.id)) touched.push(s.id)
        return fn(all)
      })
    } catch (error) {
      for (const id of touched) unpersistedRemovals.add(id)
      throw error
    } finally {
      clearEmbedCache()
    }
  }

  /** A live (existing, unexpired) share for a token, else `null`. */
  async function findLive(token: string): Promise<PublicShare | null> {
    const tokenHash = hashToken(token)
    const shares = await listShares()
    const share = shares.find((s) => s.tokenHash === tokenHash)
    if (share === undefined || isExpired(share, now())) return null
    return share
  }

  /** A live share whose creator may still publish from its vault, else `null`. */
  async function findServable(token: string): Promise<PublicShare | null> {
    const share = await findLive(token)
    if (share === null) return null
    // A link outlives neither its vault nor its creator's write access.
    if (deps.isCreatorAuthorized !== undefined) {
      let allowed: boolean
      try {
        allowed = await deps.isCreatorAuthorized(share.vaultId, share.createdBy)
      } catch {
        allowed = false
      }
      if (!allowed) return null
    }
    return share
  }

  async function authorize(token: string, credentials: PublicShareCredentials | undefined): Promise<PublicShare> {
    const share = await findServable(token)
    if (share === null) throw new PublicShareNotFoundError()
    if (share.passwordHash !== undefined && credentials?.unlocked !== true) {
      if (credentials?.password === undefined || !(await checkPassword(credentials.password, share.passwordHash))) {
        throw new PublicSharePasswordRequiredError()
      }
    }
    return share
  }

  function touch(share: PublicShare): void {
    const last = share.lastAccessAt === undefined ? 0 : new Date(share.lastAccessAt).getTime()
    if (now().getTime() - last < LAST_ACCESS_GRANULARITY_MS) return
    const stamp = now().toISOString()
    // Best effort: a failed bookkeeping write must never fail a read.
    void mutate((all) => all.map((s) => (s.id === share.id ? { ...s, lastAccessAt: stamp } : s))).catch((error: unknown) => {
      if (deps.onTouchError) deps.onTouchError(error)
      else console.warn('[public-share] Could not store the last access time of a link', error)
    })
  }

  /** Reads the shared note; a missing or unreadable file reads as "not found". */
  async function readSharedNote(share: PublicShare): Promise<string> {
    const text = await vault.readText(share.vaultId, share.filePath)
    if (text === null) throw new PublicShareNotFoundError()
    return stripFrontmatter(text)
  }

  // Resolved embeds per link, kept for a few seconds. A page view resolves them once; the asset
  // requests that follow (one per image) reuse that result instead of re-reading the note, the
  // vault tree and every embedded note. Anything that changes a link clears the cache.
  const embedCache = new Map<string, { at: number; embeds: ResolvedEmbeds }>()
  const clearEmbedCache = (): void => embedCache.clear()

  async function resolveFresh(share: PublicShare, markdown: string): Promise<ResolvedEmbeds> {
    const embeds = await resolveEmbeds(share.vaultId, share.filePath, markdown, vault, limits)
    if (embedCache.size >= EMBED_CACHE_MAX_ENTRIES) {
      const oldest = embedCache.keys().next()
      if (!oldest.done) embedCache.delete(oldest.value)
    }
    embedCache.set(share.id, { at: now().getTime(), embeds })
    return embeds
  }

  async function resolveForAsset(share: PublicShare): Promise<ResolvedEmbeds> {
    const cached = embedCache.get(share.id)
    if (cached !== undefined && now().getTime() - cached.at < EMBED_CACHE_TTL_MS) return cached.embeds
    return resolveFresh(share, await readSharedNote(share))
  }

  return {
    async create(input) {
      const filePath = normalizeNotePath(input.filePath)
      const expiresAt = input.expiresAt === undefined ? undefined : parseExpiry(input.expiresAt)
      if (input.password !== undefined) validatePassword(input.password)

      if ((await vault.readText(input.vaultId, filePath)) === null) {
        throw new PublicShareValidationError('Die Notiz wurde nicht gefunden')
      }

      const token = generateToken()
      const passwordHash = input.password === undefined ? undefined : await hashPassword(input.password)
      const share: PublicShare = {
        id: randomUUID(),
        tokenHash: hashToken(token),
        tokenHint: token.slice(-4),
        vaultId: input.vaultId,
        filePath,
        createdBy: input.createdBy,
        createdAt: now().toISOString(),
        ...(expiresAt === undefined ? {} : { expiresAt }),
        ...(passwordHash === undefined ? {} : { passwordHash, unlockVersion: randomUUID() }),
      }

      let conflict = false
      await mutate((all) => {
        // Expired links do not block a new one; they are dropped here.
        const live = all.filter((s) => !isExpired(s, now()) && !unpersistedRemovals.has(s.id))
        if (live.some((s) => s.vaultId === share.vaultId && pathKey(s.filePath) === pathKey(share.filePath))) {
          conflict = true
          return all
        }
        return [...live, share]
      })
      if (conflict) throw new PublicShareConflictError()

      return { share, token }
    },

    async listForVault(vaultId) {
      return (await listShares()).filter((s) => s.vaultId === vaultId).map(toPublicShareSummary)
    },

    async listForUser(userId) {
      return (await listShares()).filter((s) => s.createdBy === userId).map(toPublicShareSummary)
    },

    async get(id) {
      const share = (await listShares()).find((s) => s.id === id)
      return share === undefined ? null : toPublicShareSummary(share)
    },

    async update(id, input) {
      const expiresAt = typeof input.expiresAt === 'string' ? parseExpiry(input.expiresAt) : input.expiresAt
      if (typeof input.password === 'string') validatePassword(input.password)
      const passwordHash = typeof input.password === 'string' ? await hashPassword(input.password) : undefined

      let updated: PublicShare | undefined
      await mutate((all) =>
        all.map((s) => {
          if (s.id !== id || unpersistedRemovals.has(s.id)) return s
          const { expiresAt: _e, passwordHash: _p, unlockVersion: _v, ...base } = s
          const nextExpiry = expiresAt === undefined ? s.expiresAt : (expiresAt ?? undefined)
          const passwordChanged = input.password !== undefined
          const nextPassword = passwordChanged ? (passwordHash ?? undefined) : s.passwordHash
          // A new, changed or removed password starts a new unlock version; earlier unlocks stop working.
          const nextVersion = passwordChanged ? randomUUID() : s.unlockVersion
          updated = {
            ...base,
            ...(nextExpiry === undefined ? {} : { expiresAt: nextExpiry }),
            ...(nextPassword === undefined ? {} : { passwordHash: nextPassword }),
            ...(nextPassword === undefined || nextVersion === undefined ? {} : { unlockVersion: nextVersion }),
          }
          return updated
        }),
      )
      clearEmbedCache()
      if (updated === undefined) throw new PublicShareNotFoundError()
      return toPublicShareSummary(updated)
    },

    async regenerate(id) {
      const token = generateToken()
      let renewed: PublicShare | undefined
      await mutate((all) =>
        all.map((s) => {
          if (s.id !== id || unpersistedRemovals.has(s.id)) return s
          renewed = { ...s, tokenHash: hashToken(token), tokenHint: token.slice(-4) }
          delete renewed.lastAccessAt
          return renewed
        }),
      )
      clearEmbedCache()
      if (renewed === undefined) throw new PublicShareNotFoundError()
      return { share: renewed, token }
    },

    async revoke(id) {
      let found = false
      await mutate((all) => {
        const next = all.filter((s) => s.id !== id)
        found = next.length !== all.length
        return next
      })
      clearEmbedCache()
      return found
    },

    async requiresPassword(token) {
      const share = await findLive(token)
      return share?.passwordHash !== undefined
    },

    async unlockVersion(token) {
      // Same gate as content reads: a dead link must not act as an existence or password oracle.
      const share = await findServable(token)
      return share?.passwordHash === undefined ? null : (share.unlockVersion ?? share.id)
    },

    async verifyPassword(token, password) {
      const share = await findServable(token)
      if (share?.passwordHash === undefined) return false
      return checkPassword(password, share.passwordHash)
    },

    async getNote(token, credentials) {
      const share = await authorize(token, credentials)
      const markdown = await readSharedNote(share)
      const embeds = await resolveFresh(share, markdown)
      touch(share)
      return {
        title: path.posix.basename(share.filePath, path.posix.extname(share.filePath)),
        markdown,
        embeds: toPublicEmbeds(embeds),
      }
    },

    async getAsset(token, ref, credentials) {
      const share = await authorize(token, credentials)
      const embeds = await resolveForAsset(share)
      const embed = Object.hasOwn(embeds, ref) ? embeds[ref] : undefined
      if (embed?.kind !== 'asset') throw new PublicShareNotFoundError()
      const binary = await vault.openBinary(share.vaultId, embed.path)
      if (binary === null) throw new PublicShareNotFoundError()
      return { size: binary.size, contentType: embed.contentType, stream: binary.stream, close: binary.close }
    },

    async previewEmbeds(vaultId, filePath) {
      const notePath = normalizeNotePath(filePath)
      const text = await vault.readText(vaultId, notePath)
      if (text === null) throw new PublicShareValidationError('Die Notiz wurde nicht gefunden')
      const embeds = await resolveEmbeds(vaultId, notePath, stripFrontmatter(text), vault, limits)
      return Object.entries(embeds).map(([ref, embed]) => ({ ref, kind: embed.kind }))
    },

    async onFileRenamed(vaultId, oldPath, newPath) {
      const from = normalizeHookPath(oldPath)
      const to = normalizeHookPath(newPath)
      if (from === null) return
      const affected = (s: PublicShare): boolean => s.vaultId === vaultId && isSameOrBelow(s.filePath, from)
      await cleanup(affected, (all) => {
        const moved = new Set<string>()
        const rewritten = all.flatMap((s) => {
          if (!affected(s)) return [s]
          // A different letter case or Unicode normalization than the stored path is not proof that
          // this is the same file (Linux), so the link is dropped rather than moved.
          if (to === null || !(s.filePath === from || s.filePath.startsWith(`${from}/`))) return []
          moved.add(s.id)
          return [{ ...s, filePath: `${to}${s.filePath.slice(from.length)}` }]
        })
        return rewritten.filter((s, index, list) => {
          if (!moved.has(s.id)) {
            // A link that was already at a destination now points at the file that replaced it.
            return !list.some((other) => moved.has(other.id) && other.vaultId === s.vaultId && other.filePath === s.filePath)
          }
          // A move must not make a note shareable that could not be shared directly (hidden folder, other type)...
          if (!isShareablePath(s.filePath)) return false
          // ...and two links never share one path.
          return !list.some((other, i) => i < index && moved.has(other.id) && other.vaultId === s.vaultId && other.filePath === s.filePath)
        })
      })
    },

    async onFileDeleted(vaultId, filePath) {
      const target = normalizeHookPath(filePath)
      if (target === null) return
      // Case- and normalization-insensitive on purpose: on macOS or Windows `A.md` (or `café.md` in
      // NFD) deletes the note `a.md` (`café.md` in NFC) links point at, and dropping one link too
      // many is the safe error.
      const affected = (s: PublicShare): boolean => s.vaultId === vaultId && isSameOrBelow(s.filePath, target)
      await cleanup(affected, (all) => all.filter((s) => !affected(s)))
    },

    async onVaultDeleted(vaultId) {
      const affected = (s: PublicShare): boolean => s.vaultId === vaultId
      await cleanup(affected, (all) => all.filter((s) => !affected(s)))
    },

    async onUserDeleted(userId) {
      const affected = (s: PublicShare): boolean => s.createdBy === userId
      await cleanup(affected, (all) => all.filter((s) => !affected(s)))
    },
  }
}
