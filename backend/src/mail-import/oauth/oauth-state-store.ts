// In-memory store for pending mail OAuth sign-ins: `state` -> who started it and
// the PKCE verifier. Single use, 10 minutes, never persisted (same idea as the
// MCP authorization-code store). The verifier never leaves the server.

import { randomBytes } from 'node:crypto'
import type { MailOAuthProvider } from './providers.js'

const STATE_TTL_MS = 10 * 60_000
const MAX_PENDING = 500

export interface PendingMailOAuth {
  userId: string
  vaultId: string
  provider: MailOAuthProvider
  codeVerifier: string
  /** Set when an existing account signs in again instead of a new one being added. */
  reauthConfigId: string | null
}

export class MailOAuthStateStore {
  private readonly entries = new Map<string, { data: PendingMailOAuth; expiresAt: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  /** Returns a fresh `state` value, or null when too many sign-ins are pending. */
  issue(data: PendingMailOAuth): string | null {
    this.sweep()
    if (this.entries.size >= MAX_PENDING) return null
    const state = randomBytes(32).toString('base64url')
    this.entries.set(state, { data, expiresAt: this.now() + STATE_TTL_MS })
    return state
  }

  /** Removes and returns the entry (so a state works exactly once), or null when unknown or expired. */
  consume(state: string): PendingMailOAuth | null {
    const entry = this.entries.get(state)
    if (!entry) return null
    this.entries.delete(state)
    return entry.expiresAt > this.now() ? entry.data : null
  }

  private sweep(): void {
    const now = this.now()
    for (const [state, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(state)
    }
  }
}
