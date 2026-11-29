// Issuer resolution for the MCP OAuth server.
//
// The issuer comes from an admin setting and must be one of `allowedOrigins`
// (HTTPS, or plain HTTP on localhost). It is never derived from a request, so a
// forged Host or X-Forwarded-Host header cannot steer metadata or redirects.

import { isSecureOrigin, normalizeOrigin } from '../account/origin.js'
import type { IAccountSettingsStore } from '../account/settings-store.js'
import type { IFeatureToggleService } from '../feature-toggle/types.js'

/** Path of the MCP endpoint, appended to the issuer to form the OAuth `resource`. */
export const MCP_RESOURCE_PATH = '/api/v1/mcp'

/** Returns the normalized issuer, or null if the setting is empty, insecure or not an allowed origin. */
export function resolveOAuthIssuer(oauthIssuerUrl: string, allowedOrigins: readonly string[]): string | null {
  const value = oauthIssuerUrl.trim()
  if (value === '') return null
  const origin = normalizeOrigin(value)
  if (origin === null || !isSecureOrigin(origin)) return null
  const allowed = allowedOrigins.map((o) => normalizeOrigin(o)).filter((o): o is string => o !== null)
  return allowed.includes(origin) ? origin : null
}

/** Absolute URLs derived from an issuer. */
export interface OAuthUrls {
  issuer: string
  resource: string
  protectedResourceMetadata: string
  authorizationEndpoint: string
  tokenEndpoint: string
  registrationEndpoint: string
  revocationEndpoint: string
}

export function buildOAuthUrls(issuer: string): OAuthUrls {
  return {
    issuer,
    resource: `${issuer}${MCP_RESOURCE_PATH}`,
    protectedResourceMetadata: `${issuer}/.well-known/oauth-protected-resource`,
    authorizationEndpoint: `${issuer}/connect`,
    tokenEndpoint: `${issuer}/api/v1/oauth/token`,
    registrationEndpoint: `${issuer}/api/v1/oauth/register`,
    revocationEndpoint: `${issuer}/api/v1/oauth/revoke`,
  }
}

export interface OAuthAvailabilityDeps {
  featureToggleService: Pick<IFeatureToggleService, 'isEnabled'>
  settings: Pick<IAccountSettingsStore, 'get'>
  getAllowedOrigins: () => readonly string[]
}

/**
 * Returns a function that resolves the OAuth URLs while OAuth is usable —
 * `mcp` and `mcp-oauth` on and a valid issuer configured — and null otherwise.
 * Every OAuth route and the MCP 401 header go through it, so "usable" has one definition.
 */
export function createOAuthAvailability(deps: OAuthAvailabilityDeps): () => Promise<OAuthUrls | null> {
  return async () => {
    if (!deps.featureToggleService.isEnabled('mcp') || !deps.featureToggleService.isEnabled('mcp-oauth')) return null
    const { oauthIssuerUrl } = await deps.settings.get()
    const issuer = resolveOAuthIssuer(oauthIssuerUrl, deps.getAllowedOrigins())
    return issuer === null ? null : buildOAuthUrls(issuer)
  }
}
