// In-memory store for authorization codes (single-use, short-lived, never persisted).
//
// Same idea as SseTicketStore. A redeemed code is remembered until it would have expired so a
// second redemption can be recognised and the grant created from the first one revoked
// (RFC 6749 §4.1.2: "the authorization server SHOULD revoke the tokens previously issued").

import { randomBytes } from 'node:crypto'
import type { OAuthScope } from './types.js'
import { hashToken } from './oauth-store.js'

const CODE_TTL_MS = 60_000
const MAX_CODES = 1000

export interface AuthorizationCodeData {
  clientId: string
  redirectUri: string
  userId: string
  scope: OAuthScope[]
  codeChallenge: string
}

export type RedeemResult =
  | { status: 'ok'; data: AuthorizationCodeData }
  | { status: 'used'; grantId: string | null }
  | { status: 'unknown' }

interface Entry {
  data: AuthorizationCodeData
  expiresAt: number
  used: boolean
  grantId: string | null
}

export class AuthorizationCodeStore {
  private readonly entries = new Map<string, Entry>()

  constructor(private readonly now: () => number = Date.now) {}

  /** Issues a code (256 bit, returned once). Returns null when too many are outstanding. */
  issue(data: AuthorizationCodeData): string | null {
    this.sweep()
    if (this.entries.size >= MAX_CODES) return null
    const code = randomBytes(32).toString('base64url')
    this.entries.set(hashToken(code), { data, expiresAt: this.now() + CODE_TTL_MS, used: false, grantId: null })
    return code
  }

  /** Consumes a code. A second call for the same code answers `used`. */
  redeem(code: string): RedeemResult {
    const entry = this.entries.get(hashToken(code))
    if (entry === undefined || entry.expiresAt <= this.now()) return { status: 'unknown' }
    if (entry.used) return { status: 'used', grantId: entry.grantId }
    entry.used = true
    return { status: 'ok', data: entry.data }
  }

  /** Records which grant a redeemed code produced, for double-redemption revocation. */
  attachGrant(code: string, grantId: string): void {
    const entry = this.entries.get(hashToken(code))
    if (entry !== undefined) entry.grantId = grantId
  }

  get size(): number {
    return this.entries.size
  }

  private sweep(): void {
    const now = this.now()
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key)
    }
  }
}
