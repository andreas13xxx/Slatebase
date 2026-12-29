// In-memory store for pending calendar OAuth sign-ins: `state` -> who started it and the PKCE
// verifier. Single use, 10 minutes, never persisted. The verifier never leaves the server.

import { randomBytes } from 'node:crypto'
import type { CalendarProviderId } from '../types.js'

const STATE_TTL_MS = 10 * 60_000
const MAX_PENDING = 500

export interface PendingCalendarOAuth {
  /** The signed-in user; calendar accounts belong to this user. */
  userId: string
  provider: CalendarProviderId
  codeVerifier: string
  /** Set when an existing account signs in again instead of a new one being added. */
  reauthAccountId: string | null
}

export class CalendarOAuthStateStore {
  private readonly entries = new Map<string, { data: PendingCalendarOAuth; expiresAt: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  /** Returns a fresh `state` value, or null when too many sign-ins are pending. */
  issue(data: PendingCalendarOAuth): string | null {
    this.sweep()
    if (this.entries.size >= MAX_PENDING) return null
    const state = randomBytes(32).toString('base64url')
    this.entries.set(state, { data, expiresAt: this.now() + STATE_TTL_MS })
    return state
  }

  /** Removes and returns the entry (a state works exactly once), or null when unknown or expired. */
  consume(state: string): PendingCalendarOAuth | null {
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
