// CalendarOAuthService — signs calendar accounts in (OAuth 2.0 authorization code + PKCE S256)
// and keeps their access tokens fresh. The refresh token is stored encrypted (ModuleSecretStore,
// entry id = account id). Access tokens live in memory only. Only the provider answering
// `invalid_grant` means the sign-in is gone; any other failure is "unknown" and leaves the
// account alone.

import { createHash, randomBytes } from 'node:crypto'
import { KeyedMutex } from '../../shared/async-mutex.js'
import type { ILogger } from '../../logger/index.js'
import type { IModuleSecretStore } from '../../shared-secrets/index.js'
import { describeFetchFailure, readIdTokenEmail } from '../../mail-import/oauth/mail-oauth-service.js'
import type { ICalendarAccountStore } from '../account-store.js'
import { CalendarAuthExpiredError, CalendarOAuthError } from '../errors.js'
import type { ICalendarTokenSource } from '../calendar-service.js'
import type { CalendarAccount, CalendarProviderId } from '../types.js'
import type { ICalendarOAuthProviderStore } from './provider-settings-store.js'
import { CALENDAR_OAUTH_CALLBACK_PATH, CALENDAR_OAUTH_PROVIDER_DEFS, CALENDAR_SECRET_MODULE_ID } from './providers.js'
import type { CalendarOAuthStateStore } from './state-store.js'

/** Renew an access token this long before it expires. */
const REFRESH_MARGIN_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000

export interface ICalendarOAuthService extends ICalendarTokenSource {
  /** Builds the provider's authorization URL for a new or a re-sign-in. */
  start(input: { userId: string; provider: CalendarProviderId; reauthAccountId?: string | undefined }): Promise<string>
  /** Finishes a sign-in: exchanges the code and creates (or renews) the account. */
  complete(input: { userId: string; state: string; code: string }): Promise<CalendarAccount>
  /** Drops cached tokens and the stored refresh token of a removed account. */
  forget(ownerId: string, accountId: string): Promise<void>
  /** Providers whose OAuth app the user has set up (and a redirect address exists). */
  availableProviders(ownerId: string): Promise<{ provider: CalendarProviderId; configured: boolean }[]>
  /** The redirect URI the user must register at the provider, or null without a public address. */
  redirectUri(): Promise<string | null>
}

export interface CalendarOAuthServiceDeps {
  providers: ICalendarOAuthProviderStore
  states: CalendarOAuthStateStore
  accounts: ICalendarAccountStore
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

function parseStoredRefreshToken(raw: string | null): string | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as { refreshToken?: unknown }
    return typeof parsed.refreshToken === 'string' ? parsed.refreshToken : null
  } catch {
    return null
  }
}

export class CalendarOAuthService implements ICalendarOAuthService {
  private readonly accessTokens = new Map<string, { token: string; expiresAt: number }>()
  private readonly locks = new KeyedMutex()
  private readonly fetchFn: typeof fetch
  private readonly now: () => number

  constructor(private readonly deps: CalendarOAuthServiceDeps) {
    this.fetchFn = deps.fetchFn ?? fetch
    this.now = deps.now ?? Date.now
  }

  async redirectUri(): Promise<string | null> {
    const base = await this.deps.getRedirectBase()
    return base ? `${base}${CALENDAR_OAUTH_CALLBACK_PATH}` : null
  }

  async availableProviders(ownerId: string): Promise<{ provider: CalendarProviderId; configured: boolean }[]> {
    const hasRedirect = (await this.redirectUri()) !== null
    return [{ provider: 'google', configured: hasRedirect && (await this.deps.providers.getCredentials(ownerId, 'google')) !== null }]
  }

  async start(input: { userId: string; provider: CalendarProviderId; reauthAccountId?: string | undefined }): Promise<string> {
    const redirectUri = await this.redirectUri()
    const credentials = await this.deps.providers.getCredentials(input.userId, input.provider)
    if (!redirectUri || !credentials) {
      throw new CalendarOAuthError('CALENDAR_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')
    }
    if (input.reauthAccountId) {
      const existing = await this.deps.accounts.get(input.userId, input.reauthAccountId)
      if (!existing || existing.provider !== input.provider) {
        throw new CalendarOAuthError('CALENDAR_OAUTH_ACCOUNT_MISMATCH', 'Account not found for this provider')
      }
    }

    const codeVerifier = randomBytes(48).toString('base64url')
    const state = this.deps.states.issue({
      userId: input.userId, provider: input.provider, codeVerifier,
      reauthAccountId: input.reauthAccountId ?? null,
    })
    if (state === null) throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', 'Too many sign-ins in progress, try again later')

    const def = CALENDAR_OAUTH_PROVIDER_DEFS[input.provider]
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

  async complete(input: { userId: string; state: string; code: string }): Promise<CalendarAccount> {
    const pending = this.deps.states.consume(input.state)
    if (!pending || pending.userId !== input.userId) {
      throw new CalendarOAuthError('CALENDAR_OAUTH_STATE_INVALID', 'The sign-in expired or does not belong to you')
    }
    const redirectUri = await this.redirectUri()
    const credentials = await this.deps.providers.getCredentials(pending.userId, pending.provider)
    if (!redirectUri || !credentials) {
      throw new CalendarOAuthError('CALENDAR_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')
    }

    let tokens: TokenResponse
    try {
      tokens = await this.postToken(CALENDAR_OAUTH_PROVIDER_DEFS[pending.provider].tokenUrl, {
        grant_type: 'authorization_code',
        code: input.code,
        redirect_uri: redirectUri,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        code_verifier: pending.codeVerifier,
      })
    } catch (error) {
      // `invalid_grant` here means the one-time code was used or expired, not that an account lost access.
      if (error instanceof CalendarAuthExpiredError) {
        throw new CalendarOAuthError('CALENDAR_OAUTH_STATE_INVALID', 'The sign-in code is no longer valid, please start again')
      }
      throw error
    }
    if (!tokens.access_token || !tokens.refresh_token) {
      throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', 'The provider did not grant lasting access')
    }
    const address = readIdTokenEmail(tokens.id_token)
    if (!address) throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', 'The provider did not report an address')

    const secret = JSON.stringify({ refreshToken: tokens.refresh_token })

    if (pending.reauthAccountId) {
      const existing = await this.deps.accounts.get(pending.userId, pending.reauthAccountId)
      if (!existing || existing.name.toLowerCase() !== address.toLowerCase()) {
        throw new CalendarOAuthError('CALENDAR_OAUTH_ACCOUNT_MISMATCH', 'You signed in with a different address than this account uses')
      }
      await this.deps.secretStore.setSecret(pending.userId, CALENDAR_SECRET_MODULE_ID, existing.id, secret)
      this.remember(pending.userId, existing.id, tokens)
      return this.deps.accounts.setNeedsReauth(pending.userId, existing.id, false)
    }

    const duplicate = (await this.deps.accounts.listByOwner(pending.userId))
      .some((a) => a.provider === pending.provider && a.name.toLowerCase() === address.toLowerCase())
    if (duplicate) throw new CalendarOAuthError('CALENDAR_OAUTH_DUPLICATE', 'This account is already added')

    const account = await this.deps.accounts.create(pending.userId, { provider: pending.provider, name: address })
    try {
      await this.deps.secretStore.setSecret(pending.userId, CALENDAR_SECRET_MODULE_ID, account.id, secret)
    } catch (error) {
      // An account without its refresh token would only ever show "sign in again": do not leave it behind.
      await this.deps.accounts.remove(pending.userId, account.id).catch((removeError: unknown) => {
        this.deps.logger.warn('Could not remove the calendar account whose sign-in was not stored', { accountId: account.id, reason: removeError instanceof Error ? removeError.message : String(removeError) })
      })
      throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', `The sign-in could not be stored, the account was not created: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.remember(pending.userId, account.id, tokens)
    return account
  }

  async getAccessToken(ownerId: string, account: CalendarAccount): Promise<string> {
    const key = `${ownerId}:${account.id}`
    return this.locks.runExclusive(key, async () => {
      const cached = this.accessTokens.get(key)
      if (cached && cached.expiresAt - REFRESH_MARGIN_MS > this.now()) return cached.token

      const refreshToken = parseStoredRefreshToken(await this.deps.secretStore.getSecret(ownerId, CALENDAR_SECRET_MODULE_ID, account.id))
      const credentials = await this.deps.providers.getCredentials(ownerId, account.provider)
      if (!refreshToken) throw new CalendarAuthExpiredError()
      if (!credentials) throw new CalendarOAuthError('CALENDAR_OAUTH_NOT_CONFIGURED', 'This sign-in is not set up for your account')

      try {
        const tokens = await this.postToken(CALENDAR_OAUTH_PROVIDER_DEFS[account.provider].tokenUrl, {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
        })
        if (!tokens.access_token) throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', 'The provider returned no access token')
        // Providers may rotate the refresh token; keep the newest one.
        if (tokens.refresh_token && tokens.refresh_token !== refreshToken) {
          await this.deps.secretStore.setSecret(ownerId, CALENDAR_SECRET_MODULE_ID, account.id, JSON.stringify({ refreshToken: tokens.refresh_token }))
        }
        this.remember(ownerId, account.id, tokens)
        return tokens.access_token
      } catch (error) {
        if (error instanceof CalendarAuthExpiredError) {
          this.accessTokens.delete(key)
          await this.deps.accounts.setNeedsReauth(ownerId, account.id, true).catch((setError: unknown) => {
            // The account may be gone; any other failure means the "sign in again" flag was not stored.
            this.deps.logger.warn('Could not flag the calendar account for re-authentication', { ownerId, error: setError instanceof Error ? setError.message : String(setError) })
          })
        }
        throw error
      }
    })
  }

  async forget(ownerId: string, accountId: string): Promise<void> {
    this.accessTokens.delete(`${ownerId}:${accountId}`)
    await this.deps.secretStore.deleteSecret(ownerId, CALENDAR_SECRET_MODULE_ID, accountId)
  }

  private remember(ownerId: string, accountId: string, tokens: TokenResponse): void {
    if (!tokens.access_token) return
    this.accessTokens.set(`${ownerId}:${accountId}`, {
      token: tokens.access_token,
      expiresAt: this.now() + (tokens.expires_in ?? 3600) * 1000,
    })
  }

  /** POSTs a token request. `invalid_grant` -> {@link CalendarAuthExpiredError}; anything else is a plain failure. */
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
      this.deps.logger.warn('Calendar OAuth token request failed', { reason })
      throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', `The provider could not be reached: ${reason}`)
    }
    let body: TokenResponse = {}
    try {
      body = (await response.json()) as TokenResponse
    } catch {
      /* non-JSON error body */
    }
    if (!response.ok) {
      if (body.error === 'invalid_grant') throw new CalendarAuthExpiredError()
      // Provider error codes are short identifiers; log only that, never the request.
      this.deps.logger.warn('Calendar OAuth token request rejected', { status: response.status, error: body.error })
      // Only the short error code (e.g. invalid_client = wrong client secret); the free-text description stays out of responses.
      const detail = typeof body.error === 'string' ? body.error.replace(/[^\w.-]/g, '').slice(0, 60) : ''
      throw new CalendarOAuthError('CALENDAR_OAUTH_FAILED', `The provider rejected the request (HTTP ${response.status}${detail ? `, ${detail}` : ''})`)
    }
    return body
  }
}
