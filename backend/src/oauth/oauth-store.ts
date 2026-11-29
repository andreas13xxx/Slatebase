// OAuthStore — persistence for registered clients and grants.
//
// Files are the source of truth on disk (`data/mcp/oauth/clients|grants/<id>.json`, atomic
// writes); the process keeps a full copy in memory, loaded at startup, so token validation
// (every MCP request) never touches the disk. Single-process by design, like the other stores.
// A file that cannot be read at startup is skipped with a warning — never treated as "revoked".

import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import { writeJsonFileAtomic } from '../shared/json-file-store.js'
import type { OAuthClient, OAuthGrant, OAuthScope } from './types.js'

/** SHA-256 hex of a raw token or code. */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/** Where a token hash points: the grant, and whether it is the current or a rotated-out refresh token. */
export interface TokenLookup {
  grant: OAuthGrant
  kind: 'access' | 'refresh' | 'previous-refresh'
}

export interface IOAuthStore {
  load(): Promise<void>
  getClient(clientId: string): OAuthClient | undefined
  findClient(name: string, redirectUris: readonly string[]): OAuthClient | undefined
  listClients(): OAuthClient[]
  saveClient(client: OAuthClient): Promise<void>
  deleteClient(clientId: string): Promise<void>
  getGrant(grantId: string): OAuthGrant | undefined
  listGrants(): OAuthGrant[]
  listGrantsForUser(userId: string): OAuthGrant[]
  saveGrant(grant: OAuthGrant): Promise<void>
  deleteGrant(grantId: string): Promise<void>
  lookupToken(hash: string): TokenLookup | undefined
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}

function parseClient(value: unknown): OAuthClient | null {
  if (typeof value !== 'object' || value === null) return null
  const o = value as Record<string, unknown>
  if (
    typeof o['clientId'] !== 'string' ||
    typeof o['name'] !== 'string' ||
    !isStringArray(o['redirectUris']) ||
    typeof o['createdAt'] !== 'string' ||
    !(o['lastGrantAt'] === null || typeof o['lastGrantAt'] === 'string')
  ) {
    return null
  }
  return o as unknown as OAuthClient
}

function isScope(value: unknown): value is OAuthScope[] {
  return Array.isArray(value) && value.every((v) => v === 'mcp:read' || v === 'mcp:write')
}

function parseGrant(value: unknown): OAuthGrant | null {
  if (typeof value !== 'object' || value === null) return null
  const o = value as Record<string, unknown>
  if (
    typeof o['grantId'] !== 'string' ||
    typeof o['userId'] !== 'string' ||
    typeof o['clientId'] !== 'string' ||
    !isScope(o['scope']) ||
    typeof o['createdAt'] !== 'string' ||
    !(o['lastUsedAt'] === null || typeof o['lastUsedAt'] === 'string') ||
    !(o['revokedAt'] === null || typeof o['revokedAt'] === 'string') ||
    typeof o['accessHash'] !== 'string' ||
    typeof o['accessExpiresAt'] !== 'string' ||
    typeof o['refreshHash'] !== 'string' ||
    typeof o['refreshExpiresAt'] !== 'string' ||
    !isStringArray(o['previousRefreshHashes'])
  ) {
    return null
  }
  return {
    ...(o as unknown as OAuthGrant),
    // Files written before rotation tracking existed carry no value.
    lastRotatedAt: typeof o['lastRotatedAt'] === 'string' ? o['lastRotatedAt'] : null,
  }
}

export class OAuthStore implements IOAuthStore {
  private readonly clientsDir: string
  private readonly grantsDir: string
  private readonly clients = new Map<string, OAuthClient>()
  private readonly grants = new Map<string, OAuthGrant>()
  /** token hash → grant id, for current access/refresh hashes and the rotated-out refresh hashes. */
  private readonly hashIndex = new Map<string, { grantId: string; kind: TokenLookup['kind'] }>()
  private readonly locks = new KeyedMutex()

  constructor(dataDir: string, private readonly logger: ILogger) {
    const base = join(dataDir, 'mcp', 'oauth')
    this.clientsDir = join(base, 'clients')
    this.grantsDir = join(base, 'grants')
  }

  async load(): Promise<void> {
    await mkdir(this.clientsDir, { recursive: true })
    await mkdir(this.grantsDir, { recursive: true })
    for (const file of await this.listJson(this.clientsDir)) {
      const client = parseClient(await this.readFileSafe(join(this.clientsDir, file)))
      if (client !== null) this.clients.set(client.clientId, client)
    }
    for (const file of await this.listJson(this.grantsDir)) {
      const grant = parseGrant(await this.readFileSafe(join(this.grantsDir, file)))
      if (grant !== null) {
        this.grants.set(grant.grantId, grant)
        this.indexGrant(grant)
      }
    }
    this.logger.info('OAuth store loaded', { clients: this.clients.size, grants: this.grants.size })
  }

  getClient(clientId: string): OAuthClient | undefined {
    return this.clients.get(clientId)
  }

  findClient(name: string, redirectUris: readonly string[]): OAuthClient | undefined {
    const wanted = [...redirectUris].sort().join('\n')
    for (const client of this.clients.values()) {
      if (client.name === name && [...client.redirectUris].sort().join('\n') === wanted) return client
    }
    return undefined
  }

  listClients(): OAuthClient[] {
    return [...this.clients.values()]
  }

  async saveClient(client: OAuthClient): Promise<void> {
    await this.locks.runExclusive(`client:${client.clientId}`, async () => {
      await writeJsonFileAtomic(join(this.clientsDir, `${client.clientId}.json`), client, 0o600)
      this.clients.set(client.clientId, client)
    })
  }

  async deleteClient(clientId: string): Promise<void> {
    await this.locks.runExclusive(`client:${clientId}`, async () => {
      await this.unlinkIfPresent(join(this.clientsDir, `${clientId}.json`))
      this.clients.delete(clientId)
    })
  }

  getGrant(grantId: string): OAuthGrant | undefined {
    return this.grants.get(grantId)
  }

  listGrants(): OAuthGrant[] {
    return [...this.grants.values()]
  }

  listGrantsForUser(userId: string): OAuthGrant[] {
    return [...this.grants.values()].filter((g) => g.userId === userId)
  }

  async saveGrant(grant: OAuthGrant): Promise<void> {
    await this.locks.runExclusive(`grant:${grant.grantId}`, async () => {
      await writeJsonFileAtomic(join(this.grantsDir, `${grant.grantId}.json`), grant, 0o600)
      const previous = this.grants.get(grant.grantId)
      if (previous !== undefined) this.unindexGrant(previous)
      this.grants.set(grant.grantId, grant)
      this.indexGrant(grant)
    })
  }

  async deleteGrant(grantId: string): Promise<void> {
    await this.locks.runExclusive(`grant:${grantId}`, async () => {
      await this.unlinkIfPresent(join(this.grantsDir, `${grantId}.json`))
      const existing = this.grants.get(grantId)
      if (existing !== undefined) this.unindexGrant(existing)
      this.grants.delete(grantId)
    })
  }

  lookupToken(hash: string): TokenLookup | undefined {
    const entry = this.hashIndex.get(hash)
    if (entry === undefined) return undefined
    const grant = this.grants.get(entry.grantId)
    return grant === undefined ? undefined : { grant, kind: entry.kind }
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  private indexGrant(grant: OAuthGrant): void {
    this.hashIndex.set(grant.accessHash, { grantId: grant.grantId, kind: 'access' })
    this.hashIndex.set(grant.refreshHash, { grantId: grant.grantId, kind: 'refresh' })
    for (const old of grant.previousRefreshHashes) {
      this.hashIndex.set(old, { grantId: grant.grantId, kind: 'previous-refresh' })
    }
  }

  private unindexGrant(grant: OAuthGrant): void {
    this.hashIndex.delete(grant.accessHash)
    this.hashIndex.delete(grant.refreshHash)
    for (const old of grant.previousRefreshHashes) this.hashIndex.delete(old)
  }

  private async listJson(dir: string): Promise<string[]> {
    try {
      return (await readdir(dir)).filter((f) => f.endsWith('.json'))
    } catch (err) {
      this.logger.warn('Could not read OAuth directory', { dir, error: String(err) })
      return []
    }
  }

  private async readFileSafe(path: string): Promise<unknown> {
    try {
      return JSON.parse(await readFile(path, 'utf-8')) as unknown
    } catch (err) {
      if (!(isNodeError(err) && err.code === 'ENOENT')) {
        this.logger.warn('Could not read OAuth file, skipping', { path, error: String(err) })
      }
      return null
    }
  }

  private async unlinkIfPresent(path: string): Promise<void> {
    try {
      await unlink(path)
    } catch (err) {
      if (!(isNodeError(err) && err.code === 'ENOENT')) throw err
    }
  }
}
