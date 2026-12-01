// ─── OAuth Data Models (MCP authorization server) ────────────────────────────

/** Scopes a grant can carry. `offline_access` is accepted but carries no extra right. */
export type OAuthScope = 'mcp:read' | 'mcp:write'

/** All scopes advertised in the metadata (includes `offline_access`, which Claude appends). */
export const SUPPORTED_SCOPES: readonly string[] = ['mcp:read', 'mcp:write', 'offline_access']

/** Registered public client (RFC 7591). Stored under `data/mcp/oauth/clients/<clientId>.json`. */
export interface OAuthClient {
  clientId: string
  /** Self-declared by the client, never verified. */
  name: string
  redirectUris: string[]
  createdAt: string
  /** ISO timestamp of the last approved grant, or null if never approved (cleanup candidate). */
  lastGrantAt: string | null
}

/**
 * One user's approval of one client. Survives token renewals: only the token
 * hashes change, `grantId` stays. Stored under `data/mcp/oauth/grants/<grantId>.json`.
 */
export interface OAuthGrant {
  grantId: string
  userId: string
  clientId: string
  scope: OAuthScope[]
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
  /** SHA-256 hex of the current access token. */
  accessHash: string
  accessExpiresAt: string
  /** SHA-256 hex of the current refresh token. */
  refreshHash: string
  refreshExpiresAt: string
  /** The last few rotated-out refresh hashes, to recognise a replayed (stolen) token. */
  previousRefreshHashes: string[]
  /**
   * When the refresh token was last rotated. A rotated-out token presented again within a few
   * seconds is a client retry (answered `invalid_grant`); later it is treated as theft and the
   * grant is revoked.
   */
  lastRotatedAt: string | null
}

/** Public view of a grant for the "connected apps" list. */
export interface OAuthGrantInfo {
  grantId: string
  clientName: string
  /** Host of the first redirect URI, shown so users can judge the unverified client name. */
  redirectHost: string
  scope: OAuthScope[]
  createdAt: string
  lastUsedAt: string | null
}

/** A validated authorization request waiting for the user's decision. */
export interface AuthorizationRequest {
  clientId: string
  redirectUri: string
  scope: OAuthScope[]
  state: string | null
  codeChallenge: string
}

/** What the consent page needs to render. */
export interface AuthorizationRequestView {
  clientName: string
  redirectHost: string
  requestedScope: OAuthScope[]
}

/** Result of a token request (RFC 6749 §5.1). */
export interface OAuthTokenResponse {
  access_token: string
  refresh_token: string
  token_type: 'Bearer'
  expires_in: number
  scope: string
}
