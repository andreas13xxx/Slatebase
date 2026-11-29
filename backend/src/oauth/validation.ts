// Input rules for the OAuth endpoints: redirect URIs, scopes, PKCE and request bodies.

import { createHash, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { OAuthScope } from './types.js'

// ─── Redirect URIs ───────────────────────────────────────────────────────────

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Maximum redirect URIs per client and maximum length of one. */
export const MAX_REDIRECT_URIS = 5
export const MAX_REDIRECT_URI_LENGTH = 2048

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname)
}

/**
 * A redirect URI may be `https://…`, or `http://` on a loopback host (native clients such as
 * Claude Code, RFC 8252). No fragment, no credentials, no other scheme.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  if (raw.length === 0 || raw.length > MAX_REDIRECT_URI_LENGTH) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.hash !== '' || raw.includes('#')) return false
  if (url.username !== '' || url.password !== '') return false
  if (url.protocol === 'https:') return true
  return url.protocol === 'http:' && isLoopbackHost(url.hostname)
}

/**
 * Compares a presented redirect URI with the registered ones. The match is an exact string
 * comparison; the only leniency is the port of a loopback `http` URI, which native clients
 * choose at random per run (RFC 8252 §7.3).
 */
export function redirectUriMatches(registered: readonly string[], presented: string): boolean {
  if (registered.includes(presented)) return true
  let candidate: URL
  try {
    candidate = new URL(presented)
  } catch {
    return false
  }
  if (candidate.protocol !== 'http:' || !isLoopbackHost(candidate.hostname)) return false
  return registered.some((entry) => {
    let reg: URL
    try {
      reg = new URL(entry)
    } catch {
      return false
    }
    return (
      reg.protocol === 'http:' &&
      reg.hostname === candidate.hostname &&
      reg.pathname === candidate.pathname &&
      reg.search === candidate.search
    )
  })
}

/** Host shown on the consent page next to the unverified client name. */
export function redirectHostOf(redirectUri: string): string {
  try {
    return new URL(redirectUri).host
  } catch {
    return ''
  }
}

// ─── Scopes ──────────────────────────────────────────────────────────────────

/**
 * Parses a space-separated scope string into known scopes. `offline_access` and unknown values
 * are ignored (RFC 6749 lets a server grant less than requested). `mcp:write` implies `mcp:read`.
 * An empty result defaults to read-only.
 */
export function parseRequestedScope(raw: string | undefined): OAuthScope[] {
  const wanted = new Set((raw ?? '').split(/\s+/).filter((s) => s !== ''))
  const scope: OAuthScope[] = []
  if (wanted.has('mcp:read') || wanted.has('mcp:write')) scope.push('mcp:read')
  if (wanted.has('mcp:write')) scope.push('mcp:write')
  return scope.length > 0 ? scope : ['mcp:read']
}

/** Normalizes a granted scope list: only known values, `mcp:read` always present. */
export function normalizeGrantedScope(values: readonly string[]): OAuthScope[] {
  const scope: OAuthScope[] = ['mcp:read']
  if (values.includes('mcp:write')) scope.push('mcp:write')
  return scope
}

// ─── PKCE ────────────────────────────────────────────────────────────────────

const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9\-_]{43}$/

export function isValidCodeChallenge(value: string): boolean {
  return CODE_CHALLENGE_PATTERN.test(value)
}

/** S256 check: BASE64URL(SHA256(verifier)) must equal the stored challenge (constant time). */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!CODE_VERIFIER_PATTERN.test(verifier)) return false
  const computed = Buffer.from(createHash('sha256').update(verifier).digest('base64url'))
  const expected = Buffer.from(challenge)
  return computed.length === expected.length && timingSafeEqual(computed, expected)
}

// ─── Request bodies ──────────────────────────────────────────────────────────

export const registerBodySchema = z.object({
  // Optional in RFC 7591; an unnamed app is shown as "MCP client" on the consent page.
  client_name: z.string().trim().min(1).max(100).default('MCP client'),
  redirect_uris: z.array(z.string().max(MAX_REDIRECT_URI_LENGTH)).min(1).max(MAX_REDIRECT_URIS),
  token_endpoint_auth_method: z.string().max(64).optional(),
  grant_types: z.array(z.string().max(64)).max(10).optional(),
  response_types: z.array(z.string().max(64)).max(10).optional(),
  scope: z.string().max(512).optional(),
})

/** Query/body parameters of an authorization request (RFC 6749 §4.1.1 + PKCE + RFC 8707). */
export const authorizeParamsSchema = z.object({
  client_id: z.string().min(1).max(128),
  redirect_uri: z.string().min(1).max(MAX_REDIRECT_URI_LENGTH),
  response_type: z.string().max(32),
  code_challenge: z.string().max(128),
  code_challenge_method: z.string().max(16),
  scope: z.string().max(512).optional(),
  state: z.string().max(2048).optional(),
  resource: z.string().max(2048).optional(),
})
export type AuthorizeParams = z.infer<typeof authorizeParamsSchema>

export const decisionBodySchema = authorizeParamsSchema.extend({
  approve: z.boolean(),
  /** Scopes the user ticked on the consent page; `mcp:read` is always implied. */
  granted_scope: z.array(z.string().max(64)).max(10).optional(),
})
export type DecisionBody = z.infer<typeof decisionBodySchema>

export const tokenBodySchema = z.object({
  grant_type: z.string().max(64),
  code: z.string().max(256).optional(),
  redirect_uri: z.string().max(MAX_REDIRECT_URI_LENGTH).optional(),
  code_verifier: z.string().max(256).optional(),
  client_id: z.string().max(128).optional(),
  refresh_token: z.string().max(256).optional(),
  scope: z.string().max(512).optional(),
  resource: z.string().max(2048).optional(),
})
export type TokenBody = z.infer<typeof tokenBodySchema>

export const revokeBodySchema = z.object({
  token: z.string().min(1).max(256),
  token_type_hint: z.string().max(32).optional(),
  client_id: z.string().max(128).optional(),
})
