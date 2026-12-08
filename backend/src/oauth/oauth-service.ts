// OAuthService — business logic of the MCP authorization server.
//
// Flow: registerClient → describeAuthorization/decide (user consent) → exchangeCode →
// refresh … Every grant mutation runs under a per-grant lock and re-reads the grant first, so a
// token renewal and a "last used" update can never overwrite each other with stale hashes.

import { randomBytes, randomUUID } from 'node:crypto'
import type { IAuditService, AuditAction } from '../audit/index.js'
import type { ILogger } from '../logger/index.js'
import { McpAuthenticationError } from '../mcp/errors.js'
import type { McpTokenContext } from '../mcp/types.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import type { AuthorizationCodeStore } from './code-store.js'
import { OAuthError } from './errors.js'
import type { OAuthErrorCode } from './errors.js'
import type { OAuthUrls } from './issuer.js'
import { hashToken } from './oauth-store.js'
import type { IOAuthStore } from './oauth-store.js'
import type {
  AuthorizationRequest,
  AuthorizationRequestView,
  OAuthClient,
  OAuthGrant,
  OAuthGrantInfo,
  OAuthScope,
  OAuthTokenResponse,
} from './types.js'
import {
  isAllowedRedirectUri,
  isValidCodeChallenge,
  normalizeGrantedScope,
  parseRequestedScope,
  redirectHostOf,
  redirectUriMatches,
  verifyPkceS256,
} from './validation.js'
import type { AuthorizeParams, DecisionBody, TokenBody } from './validation.js'

// ─── Constants ───────────────────────────────────────────────────────────────

export const ACCESS_TOKEN_PREFIX = 'slo_'
export const REFRESH_TOKEN_PREFIX = 'slr_'
const ACCESS_TTL_MS = 60 * 60 * 1000
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const MAX_CLIENTS = 200
const MAX_GRANTS_PER_USER = 20
const MAX_PREVIOUS_REFRESH_HASHES = 3
/** A rotated-out refresh token presented again within this window is a client retry, not theft. */
const REUSE_GRACE_MS = 10_000
/** "Last used" is persisted at most this often per grant. */
const LAST_USED_WRITE_INTERVAL_MS = 60_000
const UNUSED_CLIENT_TTL_MS = 7 * 24 * 60 * 60 * 1000
const DEAD_GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000

// ─── Types ───────────────────────────────────────────────────────────────────

/** Outcome of checking an authorization request. `redirectTo` is only set when it is safe to redirect. */
export type AuthorizationCheck =
  | { ok: true; request: AuthorizationRequest; view: AuthorizationRequestView; urls: OAuthUrls }
  | { ok: false; error: OAuthErrorCode; description: string; redirectTo: string | null }

export interface OAuthServiceDeps {
  store: IOAuthStore
  codes: AuthorizationCodeStore
  logger: ILogger
  auditService?: IAuditService
  /** Resolves the OAuth URLs, or null while OAuth is unavailable. */
  getUrls: () => Promise<OAuthUrls | null>
  now?: () => number
}

export interface IOAuthService {
  /** `created` is false when an identical registration already existed (nothing new was stored). */
  registerClient(input: { name: string; redirectUris: string[] }, ip?: string): Promise<OAuthClient & { created: boolean }>
  describeAuthorization(params: AuthorizeParams): Promise<AuthorizationCheck>
  /** `ip` is the caller's address for the audit log. */
  decide(userId: string, body: DecisionBody, ip?: string): Promise<{ redirectTo: string }>
  exchangeCode(body: TokenBody, ip?: string): Promise<OAuthTokenResponse>
  refresh(body: TokenBody, ip?: string): Promise<OAuthTokenResponse>
  revokeToken(rawToken: string, clientId?: string): Promise<void>
  validateAccessToken(rawToken: string): Promise<McpTokenContext>
  /** True while the grant exists, is not revoked and its refresh token has not expired. */
  isGrantActive(grantId: string): boolean
  listGrantsForUser(userId: string): OAuthGrantInfo[]
  revokeGrantForUser(userId: string, grantId: string, ip?: string): Promise<boolean>
  revokeAllForUser(userId: string): Promise<number>
  revokeAll(): Promise<number>
  cleanup(): Promise<{ clients: number; grants: number }>
}

// ─── Implementation ──────────────────────────────────────────────────────────

export class OAuthService implements IOAuthService {
  private readonly store: IOAuthStore
  private readonly codes: AuthorizationCodeStore
  private readonly logger: ILogger
  private readonly auditService: IAuditService | undefined
  private readonly getUrls: () => Promise<OAuthUrls | null>
  private readonly now: () => number
  private readonly grantLocks = new KeyedMutex()
  private readonly codeLocks = new KeyedMutex()
  private readonly lastUsedWritten = new Map<string, number>()

  constructor(deps: OAuthServiceDeps) {
    this.store = deps.store
    this.codes = deps.codes
    this.logger = deps.logger
    this.auditService = deps.auditService
    this.getUrls = deps.getUrls
    this.now = deps.now ?? Date.now
  }

  // ─── Clients ───────────────────────────────────────────────────────────────

  /**
   * Registers a public client (RFC 7591). The same name + redirect URIs return the existing
   * client: Claude registers anew on every connection, which would otherwise fill the cap.
   */
  async registerClient(input: { name: string; redirectUris: string[] }, ip?: string): Promise<OAuthClient & { created: boolean }> {
    const uris = [...new Set(input.redirectUris)]
    for (const uri of uris) {
      if (!isAllowedRedirectUri(uri)) {
        throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be https URLs or http loopback URLs without a fragment')
      }
    }
    const existing = this.store.findClient(input.name, uris)
    if (existing !== undefined) return { ...existing, created: false }
    if (this.store.listClients().length >= MAX_CLIENTS) {
      throw new OAuthError('temporarily_unavailable', 'Too many registered clients', 503)
    }
    const client: OAuthClient = {
      clientId: randomBytes(16).toString('base64url'),
      name: input.name,
      redirectUris: uris,
      createdAt: new Date(this.now()).toISOString(),
      lastGrantAt: null,
    }
    await this.store.saveClient(client)
    await this.audit('system', 'OAUTH_CLIENT_REGISTERED', client.clientId, { clientName: client.name }, ip)
    return { ...client, created: true }
  }

  // ─── Authorization ─────────────────────────────────────────────────────────

  /**
   * Validates an authorization request. Problems with `client_id` or `redirect_uri` are never
   * answered with a redirect (that would turn the server into an open redirector); all other
   * problems carry a ready-made error redirect.
   */
  async describeAuthorization(params: AuthorizeParams): Promise<AuthorizationCheck> {
    const urls = await this.getUrls()
    if (urls === null) {
      return { ok: false, error: 'temporarily_unavailable', description: 'OAuth is not available', redirectTo: null }
    }
    const client = this.store.getClient(params.client_id)
    if (client === undefined) {
      return { ok: false, error: 'invalid_client', description: 'Unknown client', redirectTo: null }
    }
    if (!isAllowedRedirectUri(params.redirect_uri) || !redirectUriMatches(client.redirectUris, params.redirect_uri)) {
      return { ok: false, error: 'invalid_request', description: 'redirect_uri does not match the registration', redirectTo: null }
    }
    const fail = (error: OAuthErrorCode, description: string): AuthorizationCheck => ({
      ok: false,
      error,
      description,
      redirectTo: this.buildRedirect(params.redirect_uri, urls, {
        error,
        error_description: description,
        ...(params.state === undefined ? {} : { state: params.state }),
      }),
    })
    if (params.response_type !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported')
    if (params.code_challenge_method !== 'S256' || !isValidCodeChallenge(params.code_challenge)) {
      return fail('invalid_request', 'PKCE with code_challenge_method=S256 is required')
    }
    // A trailing slash names the same endpoint; clients derive the resource from the URL they were given.
    if (params.resource !== undefined && params.resource.replace(/\/+$/, '') !== urls.resource) {
      return fail('invalid_target', 'resource must be the MCP endpoint of this server')
    }
    const scope = parseRequestedScope(params.scope)
    return {
      ok: true,
      urls,
      request: {
        clientId: client.clientId,
        redirectUri: params.redirect_uri,
        scope,
        state: params.state ?? null,
        codeChallenge: params.code_challenge,
      },
      view: { clientName: client.name, redirectHost: redirectHostOf(params.redirect_uri), requestedScope: scope },
    }
  }

  /** Applies the user's decision and returns the URL to send the browser to. */
  async decide(userId: string, body: DecisionBody, ip?: string): Promise<{ redirectTo: string }> {
    const check = await this.describeAuthorization(body)
    if (!check.ok) {
      if (check.redirectTo !== null) return { redirectTo: check.redirectTo }
      throw new OAuthError(check.error, check.description)
    }
    const { request, urls } = check
    const respond = (extra: Record<string, string>): { redirectTo: string } => ({
      redirectTo: this.buildRedirect(request.redirectUri, urls, {
        ...extra,
        ...(request.state === null ? {} : { state: request.state }),
      }),
    })

    if (!body.approve) {
      await this.audit(userId, 'OAUTH_GRANT_DENIED', request.clientId, {}, ip)
      return respond({ error: 'access_denied', error_description: 'The user denied the request' })
    }

    const others = this.store
      .listGrantsForUser(userId)
      .filter((g) => this.isActive(g) && g.clientId !== request.clientId)
    if (others.length >= MAX_GRANTS_PER_USER) {
      return respond({ error: 'access_denied', error_description: 'Too many connected apps; remove one first' })
    }

    // The user may grant less than requested, never more.
    const granted = normalizeGrantedScope(body.granted_scope ?? request.scope).filter((s) => request.scope.includes(s))
    const scope: OAuthScope[] = granted.length > 0 ? granted : ['mcp:read']
    const code = this.codes.issue({
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      userId,
      scope,
      codeChallenge: request.codeChallenge,
    })
    if (code === null) return respond({ error: 'temporarily_unavailable', error_description: 'Try again shortly' })
    await this.audit(userId, 'OAUTH_GRANT_APPROVED', request.clientId, { scope: scope.join(' ') }, ip)
    return respond({ code })
  }

  // ─── Tokens ────────────────────────────────────────────────────────────────

  async exchangeCode(body: TokenBody, ip?: string): Promise<OAuthTokenResponse> {
    const { code, redirect_uri: redirectUri, code_verifier: verifier, client_id: clientId } = body
    if (code === undefined || redirectUri === undefined || verifier === undefined || clientId === undefined) {
      throw new OAuthError('invalid_request', 'code, redirect_uri, code_verifier and client_id are required')
    }
    // One redemption per code at a time: a replay that arrives while the first is still creating
    // its grant waits here, then finds the grant attached and revokes it.
    return this.codeLocks.runExclusive(hashToken(code), () => this.exchangeCodeLocked(body, code, redirectUri, verifier, clientId, ip))
  }

  private async exchangeCodeLocked(
    body: TokenBody,
    code: string,
    redirectUri: string,
    verifier: string,
    clientId: string,
    ip?: string,
  ): Promise<OAuthTokenResponse> {
    void body
    const redeemed = this.codes.redeem(code)
    if (redeemed.status === 'unknown') throw new OAuthError('invalid_grant', 'Invalid or expired code')
    if (redeemed.status === 'used') {
      if (redeemed.grantId !== null) {
        const grant = this.store.getGrant(redeemed.grantId)
        if (grant !== undefined) await this.revokeGrant(grant.grantId, 'authorization code reused', ip)
        await this.audit(grant?.userId ?? 'system', 'OAUTH_REFRESH_REUSE_DETECTED', redeemed.grantId, { reason: 'code reuse' }, ip)
      }
      throw new OAuthError('invalid_grant', 'Authorization code already used')
    }
    const data = redeemed.data
    const client = this.store.getClient(clientId)
    if (client === undefined) throw new OAuthError('invalid_client', 'Unknown client', 401)
    if (data.clientId !== clientId || data.redirectUri !== redirectUri || !verifyPkceS256(verifier, data.codeChallenge)) {
      throw new OAuthError('invalid_grant', 'Code verification failed')
    }

    // Authorizing the same app again replaces its earlier approval.
    for (const old of this.store.listGrantsForUser(data.userId)) {
      if (old.clientId === clientId && this.isActive(old)) await this.revokeGrant(old.grantId, 'replaced by a new approval', ip)
    }

    const nowMs = this.now()
    const tokens = this.mintTokens(nowMs)
    const grant: OAuthGrant = {
      grantId: randomUUID(),
      userId: data.userId,
      clientId,
      scope: data.scope,
      createdAt: new Date(nowMs).toISOString(),
      lastUsedAt: null,
      revokedAt: null,
      accessHash: hashToken(tokens.access),
      accessExpiresAt: tokens.accessExpiresAt,
      refreshHash: hashToken(tokens.refresh),
      refreshExpiresAt: tokens.refreshExpiresAt,
      previousRefreshHashes: [],
      lastRotatedAt: null,
    }
    await this.store.saveGrant(grant)
    await this.store.saveClient({ ...client, lastGrantAt: grant.createdAt })
    this.codes.attachGrant(code, grant.grantId)
    return this.tokenResponse(tokens, grant.scope)
  }

  async refresh(body: TokenBody, ip?: string): Promise<OAuthTokenResponse> {
    const presented = body.refresh_token
    if (presented === undefined) throw new OAuthError('invalid_request', 'refresh_token is required')
    const hash = hashToken(presented)
    const found = this.store.lookupToken(hash)
    if (found === undefined || found.kind === 'access') throw new OAuthError('invalid_grant', 'Invalid refresh token')
    const grantId = found.grant.grantId

    return this.grantLocks.runExclusive(grantId, async () => {
      // Re-read under the lock: a concurrent rotation may have happened while we waited.
      const grant = this.store.getGrant(grantId)
      if (grant === undefined || grant.revokedAt !== null) throw new OAuthError('invalid_grant', 'Invalid refresh token')
      if (body.client_id !== undefined && body.client_id !== grant.clientId) {
        throw new OAuthError('invalid_grant', 'Invalid refresh token')
      }
      const nowMs = this.now()
      if (hash !== grant.refreshHash) {
        if (!grant.previousRefreshHashes.includes(hash)) throw new OAuthError('invalid_grant', 'Invalid refresh token')
        const rotatedAt = grant.lastRotatedAt === null ? 0 : Date.parse(grant.lastRotatedAt)
        if (nowMs - rotatedAt > REUSE_GRACE_MS) {
          // An old token is back after the client moved on: assume it leaked, end the grant.
          await this.revokeGrantLocked(grant, 'refresh token reused', ip)
          await this.audit(grant.userId, 'OAUTH_REFRESH_REUSE_DETECTED', grant.grantId, { clientId: grant.clientId }, ip)
          throw new OAuthError('invalid_grant', 'Invalid refresh token')
        }
        // Within the grace window this is a client retry (the answer to the first refresh was lost,
        // or two calls refreshed at once). The raw tokens of the first answer are not kept, so the
        // retry gets a fresh pair; the pair the client never saw is simply replaced.
      }
      if (Date.parse(grant.refreshExpiresAt) <= nowMs) throw new OAuthError('invalid_grant', 'Refresh token expired')

      const tokens = this.mintTokens(nowMs)
      const next: OAuthGrant = {
        ...grant,
        accessHash: hashToken(tokens.access),
        accessExpiresAt: tokens.accessExpiresAt,
        refreshHash: hashToken(tokens.refresh),
        refreshExpiresAt: tokens.refreshExpiresAt,
        previousRefreshHashes: [grant.refreshHash, ...grant.previousRefreshHashes].slice(0, MAX_PREVIOUS_REFRESH_HASHES),
        lastRotatedAt: new Date(nowMs).toISOString(),
      }
      await this.store.saveGrant(next)
      return this.tokenResponse(tokens, next.scope)
    })
  }

  /** RFC 7009: unknown or foreign tokens are ignored silently, the caller always gets 200. */
  async revokeToken(rawToken: string, clientId?: string): Promise<void> {
    const found = this.store.lookupToken(hashToken(rawToken))
    if (found === undefined) return
    if (clientId !== undefined && clientId !== found.grant.clientId) return
    await this.revokeGrant(found.grant.grantId, 'revoked by client')
  }

  /**
   * Validates an access token for the MCP endpoint. `tokenId` of the returned context is the
   * grant ID, which stays the same across renewals, so a running MCP session survives them.
   */
  async validateAccessToken(rawToken: string): Promise<McpTokenContext> {
    const found = this.store.lookupToken(hashToken(rawToken))
    if (found === undefined || found.kind !== 'access') throw new McpAuthenticationError('INVALID_TOKEN')
    const { grant } = found
    if (grant.revokedAt !== null) throw new McpAuthenticationError('TOKEN_REVOKED')
    const nowMs = this.now()
    if (Date.parse(grant.accessExpiresAt) <= nowMs) throw new McpAuthenticationError('TOKEN_EXPIRED')
    const client = this.store.getClient(grant.clientId)
    this.recordUsage(grant.grantId, nowMs)
    return { userId: grant.userId, tokenId: grant.grantId, tokenName: client?.name ?? 'OAuth app', scope: grant.scope }
  }

  isGrantActive(grantId: string): boolean {
    const grant = this.store.getGrant(grantId)
    return grant !== undefined && this.isActive(grant)
  }

  // ─── Grants ────────────────────────────────────────────────────────────────

  listGrantsForUser(userId: string): OAuthGrantInfo[] {
    return this.store
      .listGrantsForUser(userId)
      .filter((g) => this.isActive(g))
      .map((g) => {
        const client = this.store.getClient(g.clientId)
        return {
          grantId: g.grantId,
          clientName: client?.name ?? 'OAuth app',
          redirectHost: client?.redirectUris[0] === undefined ? '' : redirectHostOf(client.redirectUris[0]),
          scope: g.scope,
          createdAt: g.createdAt,
          lastUsedAt: g.lastUsedAt,
        }
      })
  }

  async revokeGrantForUser(userId: string, grantId: string, ip?: string): Promise<boolean> {
    const grant = this.store.getGrant(grantId)
    if (grant === undefined || grant.userId !== userId || grant.revokedAt !== null) return false
    await this.revokeGrant(grantId, 'revoked by user', ip)
    return true
  }

  async revokeAllForUser(userId: string): Promise<number> {
    let count = 0
    for (const grant of this.store.listGrantsForUser(userId)) {
      if (grant.revokedAt === null) {
        await this.revokeGrant(grant.grantId, 'user removed or suspended')
        count++
      }
    }
    return count
  }

  async revokeAll(): Promise<number> {
    let count = 0
    for (const grant of this.store.listGrants()) {
      if (grant.revokedAt === null) {
        await this.revokeGrant(grant.grantId, 'OAuth switched off or issuer changed')
        count++
      }
    }
    return count
  }

  /** Drops clients that were never approved and grants that have been dead for a month. */
  async cleanup(): Promise<{ clients: number; grants: number }> {
    const nowMs = this.now()
    let grants = 0
    for (const grant of this.store.listGrants()) {
      const deadSince = grant.revokedAt !== null ? Date.parse(grant.revokedAt) : Date.parse(grant.refreshExpiresAt)
      if (deadSince < nowMs - DEAD_GRANT_TTL_MS) {
        await this.store.deleteGrant(grant.grantId)
        this.lastUsedWritten.delete(grant.grantId)
        grants++
      }
    }
    const referenced = new Set(this.store.listGrants().map((g) => g.clientId))
    let clients = 0
    for (const client of this.store.listClients()) {
      // Never approved, or approved once but every grant is gone since: either way it frees its slot.
      const lastActivity = Date.parse(client.lastGrantAt ?? client.createdAt)
      if (!referenced.has(client.clientId) && lastActivity < nowMs - UNUSED_CLIENT_TTL_MS) {
        await this.store.deleteClient(client.clientId)
        clients++
      }
    }
    return { clients, grants }
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  private isActive(grant: OAuthGrant): boolean {
    return grant.revokedAt === null && Date.parse(grant.refreshExpiresAt) > this.now()
  }

  private mintTokens(nowMs: number): { access: string; refresh: string; accessExpiresAt: string; refreshExpiresAt: string } {
    return {
      access: ACCESS_TOKEN_PREFIX + randomBytes(32).toString('base64url'),
      refresh: REFRESH_TOKEN_PREFIX + randomBytes(32).toString('base64url'),
      accessExpiresAt: new Date(nowMs + ACCESS_TTL_MS).toISOString(),
      refreshExpiresAt: new Date(nowMs + REFRESH_TTL_MS).toISOString(),
    }
  }

  private tokenResponse(tokens: { access: string; refresh: string }, scope: OAuthScope[]): OAuthTokenResponse {
    return {
      access_token: tokens.access,
      refresh_token: tokens.refresh,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_MS / 1000,
      scope: scope.join(' '),
    }
  }

  /** Builds `redirect_uri?…` with `iss` (RFC 9207) and the given parameters, via the URL API. */
  private buildRedirect(redirectUri: string, urls: OAuthUrls, params: Record<string, string>): string {
    const url = new URL(redirectUri)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
    url.searchParams.set('iss', urls.issuer)
    return url.toString()
  }

  private async revokeGrant(grantId: string, reason: string, ip?: string): Promise<void> {
    await this.grantLocks.runExclusive(grantId, async () => {
      const grant = this.store.getGrant(grantId)
      if (grant !== undefined) await this.revokeGrantLocked(grant, reason, ip)
    })
  }

  /** Caller must hold the grant's lock. */
  private async revokeGrantLocked(grant: OAuthGrant, reason: string, ip?: string): Promise<void> {
    if (grant.revokedAt !== null) return
    await this.store.saveGrant({ ...grant, revokedAt: new Date(this.now()).toISOString() })
    await this.audit(grant.userId, 'OAUTH_GRANT_REVOKED', grant.grantId, { reason }, ip)
  }

  /** Persists "last used" at most once a minute, under the grant lock and against the fresh grant. */
  private recordUsage(grantId: string, nowMs: number): void {
    const last = this.lastUsedWritten.get(grantId) ?? 0
    if (nowMs - last < LAST_USED_WRITE_INTERVAL_MS) return
    this.lastUsedWritten.set(grantId, nowMs)
    void this.grantLocks
      .runExclusive(grantId, async () => {
        const grant = this.store.getGrant(grantId)
        if (grant === undefined || grant.revokedAt !== null) return
        await this.store.saveGrant({ ...grant, lastUsedAt: new Date(nowMs).toISOString() })
      })
      .catch((err: unknown) => this.logger.warn('Failed to update OAuth grant lastUsedAt', { grantId, error: String(err) }))
  }

  private async audit(userId: string, action: AuditAction, target: string, details: Record<string, string>, ip?: string): Promise<void> {
    try {
      await this.auditService?.log({
        userId,
        action,
        target,
        ipAddress: ip ?? '0.0.0.0',
        success: true,
        details: JSON.stringify(details),
      })
    } catch (err) {
      this.logger.warn('OAuth audit log failed', { action, error: String(err) })
    }
  }
}
