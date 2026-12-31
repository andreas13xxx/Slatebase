// MailOAuthService — signs mail accounts in with Google / Microsoft (OAuth 2.0
// authorization code + PKCE S256) and keeps their access tokens fresh.
//
// The refresh token is stored encrypted (ModuleSecretStore, same slot a password
// would use, as JSON). Access tokens live in memory only and are renewed shortly
// before they expire. Only the provider answering `invalid_grant` means the
// sign-in is gone; any other failure is "unknown" and leaves the account alone.

import { createHash, randomBytes } from 'node:crypto'
import { KeyedMutex } from '../../shared/async-mutex.js'
import type { ILogger } from '../../logger/index.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import type { IMailImportConfigStore } from '../config-store.js'
import type { MailImportConfig } from '../types.js'
import { MailAuthExpiredError, MailOAuthError } from '../errors.js'
import { MAIL_IMPORT_SECRET_MODULE_ID } from '../import-engine.js'
import type { IMailOAuthProviderStore } from './provider-settings-store.js'
import { MAIL_OAUTH_CALLBACK_PATH, MAIL_OAUTH_PROVIDER_DEFS, type MailOAuthProvider } from './providers.js'
import type { MailOAuthStateStore } from './oauth-state-store.js'

/** Renew an access token this long before it expires. */
const REFRESH_MARGIN_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000
const TARGET_FOLDER_DEFAULT = 'Mail'
const DEFAULT_INTERVAL_MINUTES = 15

export interface IMailOAuthService {
  /** Builds the provider's authorization URL for a new or a re-sign-in. */
  start(input: { userId: string; vaultId: string; provider: MailOAuthProvider; reauthConfigId?: string | undefined }): Promise<string>
  /** Finishes a sign-in: exchanges the code and creates (or renews) the account. */
  complete(input: { userId: string; state: string; code: string }): Promise<MailImportConfig>
  /** A valid access token for an OAuth account; throws {@link MailAuthExpiredError} when the sign-in is gone. */
  getAccessToken(ownerId: string, config: MailImportConfig): Promise<string>
  /** Drops cached tokens of a removed account. */
  forget(ownerId: string, configId: string): void
  /** Providers whose OAuth app the user has set up (and a redirect address exists). */
  availableProviders(ownerId: string): Promise<{ provider: MailOAuthProvider; configured: boolean }[]>
  /** The redirect URI the user must register at the provider, or null without a public address. */
  redirectUri(): Promise<string | null>
}

export interface MailOAuthServiceDeps {
  providers: IMailOAuthProviderStore
  states: MailOAuthStateStore
  configStore: IMailImportConfigStore
  secretStore: IModuleSecretStore
  /** Public origin used to build the redirect URI; null when none is configured. Never taken from a request. */
  getRedirectBase: () => Promise<string | null>
  logger: ILogger
  fetchFn?: typeof fetch
  now?: () => number
}

interface TokenResponse {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  id_token?: string
  error?: string
}

/** Reads the `email` claim of an ID token received straight from the token endpoint over TLS. */
export function readIdTokenEmail(idToken: string | undefined): string | null {
  if (!idToken) return null
  const part = idToken.split('.')[1]
  if (!part) return null
  try {
    const claims = JSON.parse(Buffer.from(part, 'base64url').toString('utf-8')) as { email?: unknown; preferred_username?: unknown }
    const value = typeof claims.email === 'string' ? claims.email : typeof claims.preferred_username === 'string' ? claims.preferred_username : null
    return value && value.includes('@') ? value : null
  } catch {
    return null
  }
}

/** Why a `fetch` failed, in words a user can act on: timeout, DNS, refused connection, TLS. Network errors give a code; any other message is shortened to 200 characters. */
export function describeFetchFailure(error: unknown): string {
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) return 'the request timed out'
  const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined
  const code = (cause as { code?: unknown } | undefined)?.code
  if (typeof code === 'string' && code) return `network error ${code}`
  return error instanceof Error && error.message ? error.message.slice(0, 200) : 'network error'
}

function parseStoredRefreshToken(raw: string | null): string | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as { kind?: unknown; refreshToken?: unknown }
    return parsed.kind === 'oauth' && typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null
  } catch {
    return null
  }
}

export class MailOAuthService implements IMailOAuthService {
  private readonly accessTokens = new Map<string, { token: string; expiresAt: number }>()
  private readonly locks = new KeyedMutex()
  private readonly fetchFn: typeof fetch
  private readonly now: () => number

  constructor(private readonly deps: MailOAuthServiceDeps) {
    this.fetchFn = deps.fetchFn ?? fetch
    this.now = deps.now ?? Date.now
  }

  async redirectUri(): Promise<string | null> {
    const base = await this.deps.getRedirectBase()
    return base ? `${base}${MAIL_OAUTH_CALLBACK_PATH}` : null
  }

  async availableProviders(ownerId: string): Promise<{ provider: MailOAuthProvider; configured: boolean }[]> {
    const hasRedirect = (await this.redirectUri()) !== null
    const out: { provider: MailOAuthProvider; configured: boolean }[] = []
    for (const provider of ['google', 'microsoft'] as const) {
      out.push({ provider, configured: hasRedirect && (await this.deps.providers.getCredentials(ownerId, provider)) !== null })
    }
    return out
  }

  async start(input: { userId: string; vaultId: string; provider: MailOAuthProvider; reauthConfigId?: string | undefined }): Promise<string> {
    const redirectUri = await this.redirectUri()
    const credentials = await this.deps.providers.getCredentials(input.userId, input.provider)
    if (!redirectUri || !credentials) {
      throw new MailOAuthError('MAIL_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')
    }
    if (input.reauthConfigId) {
      const existing = await this.deps.configStore.get(input.userId, input.reauthConfigId)
      if (!existing || existing.authKind !== 'oauth' || existing.provider !== input.provider) {
        throw new MailOAuthError('MAIL_OAUTH_ACCOUNT_MISMATCH', 'Account not found for this provider')
      }
    }

    const codeVerifier = randomBytes(48).toString('base64url')
    const state = this.deps.states.issue({
      userId: input.userId, vaultId: input.vaultId, provider: input.provider, codeVerifier,
      reauthConfigId: input.reauthConfigId ?? null,
    })
    if (state === null) throw new MailOAuthError('MAIL_OAUTH_FAILED', 'Too many sign-ins in progress, try again later')

    const def = MAIL_OAUTH_PROVIDER_DEFS[input.provider]
    const url = new URL(def.authUrl)
    url.searchParams.set('client_id', credentials.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('response_type', 'code')
    url.searchParams.set('scope', def.scopes.join(' '))
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', createHash('sha256').update(codeVerifier).digest('base64url'))
    url.searchParams.set('code_challenge_method', 'S256')
    for (const [key, value] of Object.entries(def.authParams)) url.searchParams.set(key, value)
    return url.toString()
  }

  async complete(input: { userId: string; state: string; code: string }): Promise<MailImportConfig> {
    const pending = this.deps.states.consume(input.state)
    if (!pending || pending.userId !== input.userId) {
      throw new MailOAuthError('MAIL_OAUTH_STATE_INVALID', 'The sign-in expired or does not belong to you')
    }
    const redirectUri = await this.redirectUri()
    const credentials = await this.deps.providers.getCredentials(pending.userId, pending.provider)
    if (!redirectUri || !credentials) {
      throw new MailOAuthError('MAIL_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')
    }

    const def = MAIL_OAUTH_PROVIDER_DEFS[pending.provider]
    let tokens: TokenResponse
    try {
      tokens = await this.postToken(def.tokenUrl, {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: redirectUri,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        code_verifier: pending.codeVerifier,
      })
    } catch (error) {
      // `invalid_grant` here means the one-time code was used or expired, not that an account lost access.
      if (error instanceof MailAuthExpiredError) {
        throw new MailOAuthError('MAIL_OAUTH_STATE_INVALID', 'The sign-in code is no longer valid, please start again')
      }
      throw error
    }
    if (!tokens.access_token || !tokens.refresh_token) {
      throw new MailOAuthError('MAIL_OAUTH_FAILED', 'The provider did not grant lasting access')
    }
    const address = readIdTokenEmail(tokens.id_token)
    if (!address) throw new MailOAuthError('MAIL_OAUTH_FAILED', 'The provider did not report an address')

    const secret = JSON.stringify({ kind: 'oauth', refreshToken: tokens.refresh_token })

    if (pending.reauthConfigId) {
      const existing = await this.deps.configStore.get(pending.userId, pending.reauthConfigId)
      if (!existing || existing.authKind !== 'oauth' || existing.username.toLowerCase() !== address.toLowerCase()) {
        throw new MailOAuthError('MAIL_OAUTH_ACCOUNT_MISMATCH', 'You signed in with a different address than this account uses')
      }
      await this.deps.secretStore.setSecret(pending.userId, MAIL_IMPORT_SECRET_MODULE_ID, existing.id, secret)
      this.remember(pending.userId, existing.id, tokens)
      return this.deps.configStore.setNeedsReauth(pending.userId, existing.id, false)
    }

    const duplicate = (await this.deps.configStore.listByOwner(pending.userId))
      .some((c) => c.authKind === 'oauth' && c.username.toLowerCase() === address.toLowerCase())
    if (duplicate) throw new MailOAuthError('MAIL_OAUTH_DUPLICATE', 'This account is already added')

    const config = await this.deps.configStore.createOAuth(pending.userId, {
      vaultId: pending.vaultId, name: address, provider: pending.provider, username: address,
      host: def.imap.host, port: def.imap.port, secure: def.imap.secure,
      targetFolder: TARGET_FOLDER_DEFAULT, intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    })
    try {
      await this.deps.secretStore.setSecret(pending.userId, MAIL_IMPORT_SECRET_MODULE_ID, config.id, secret)
    } catch (error) {
      // An account without its refresh token would only ever show "sign in again": do not leave it behind.
      await this.deps.configStore.remove(pending.userId, config.id).catch((removeError: unknown) => {
        this.deps.logger.warn('Could not remove the mail account whose sign-in was not stored', { configId: config.id, reason: removeError instanceof Error ? removeError.message : String(removeError) })
      })
      throw new MailOAuthError('MAIL_OAUTH_FAILED', `The sign-in could not be stored, the account was not created: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.remember(pending.userId, config.id, tokens)
    return config
  }

  async getAccessToken(ownerId: string, config: MailImportConfig): Promise<string> {
    const key = `${ownerId}:${config.id}`
    return this.locks.runExclusive(key, async () => {
      const cached = this.accessTokens.get(key)
      if (cached && cached.expiresAt - REFRESH_MARGIN_MS > this.now()) return cached.token

      const provider = config.provider
      if (config.authKind !== 'oauth' || !provider) throw new MailAuthExpiredError()
      const refreshToken = parseStoredRefreshToken(await this.deps.secretStore.getSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, config.id))
      const credentials = await this.deps.providers.getCredentials(ownerId, provider)
      if (!refreshToken) throw new MailAuthExpiredError()
      if (!credentials) throw new MailOAuthError('MAIL_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')

      try {
        const tokens = await this.postToken(MAIL_OAUTH_PROVIDER_DEFS[provider].tokenUrl, {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
        })
        if (!tokens.access_token) throw new MailOAuthError('MAIL_OAUTH_FAILED', 'The provider returned no access token')
        // Providers may rotate the refresh token; keep the newest one.
        if (tokens.refresh_token && tokens.refresh_token !== refreshToken) {
          await this.deps.secretStore.setSecret(ownerId, MAIL_IMPORT_SECRET_MODULE_ID, config.id, JSON.stringify({ kind: 'oauth', refreshToken: tokens.refresh_token }))
        }
        this.remember(ownerId, config.id, tokens)
        return tokens.access_token
      } catch (error) {
        if (error instanceof MailAuthExpiredError) {
          this.accessTokens.delete(key)
          await this.deps.configStore.setNeedsReauth(ownerId, config.id, true).catch((setError: unknown) => {
            // The config may be gone; any other failure means the "sign in again" flag was not stored.
            this.deps.logger.warn('Could not flag the mail account for re-authentication', { ownerId, error: setError instanceof Error ? setError.message : String(setError) })
          })
        }
        throw error
      }
    })
  }

  forget(ownerId: string, configId: string): void {
    this.accessTokens.delete(`${ownerId}:${configId}`)
  }

  private remember(ownerId: string, configId: string, tokens: TokenResponse): void {
    if (!tokens.access_token) return
    this.accessTokens.set(`${ownerId}:${configId}`, {
      token: tokens.access_token,
      expiresAt: this.now() + (tokens.expires_in ?? 3600) * 1000,
    })
  }

  /** POSTs a token request. `invalid_grant` -> {@link MailAuthExpiredError}; anything else is a plain failure. */
  private async postToken(url: string, params: Record<string, string>): Promise<TokenResponse> {
    let response: Response
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      const reason = describeFetchFailure(error)
      this.deps.logger.warn('Mail OAuth token request failed', { reason })
      throw new MailOAuthError('MAIL_OAUTH_FAILED', `The provider could not be reached: ${reason}`)
    }
    let body: TokenResponse = {}
    try {
      body = (await response.json()) as TokenResponse
    } catch {
      /* non-JSON error body */
    }
    if (!response.ok) {
      if (body.error === 'invalid_grant') throw new MailAuthExpiredError()
      // Provider error codes are short identifiers; log only that, never the request.
      this.deps.logger.warn('Mail OAuth token request rejected', { status: response.status, error: body.error })
      // Only the short error code (e.g. invalid_client = wrong client secret); the free-text description stays out of responses.
      const detail = typeof body.error === 'string' ? body.error.replace(/[^\w.-]/g, '').slice(0, 60) : ''
      throw new MailOAuthError('MAIL_OAUTH_FAILED', `The provider rejected the request (HTTP ${response.status}${detail ? `, ${detail}` : ''})`)
    }
    return body
  }
}
