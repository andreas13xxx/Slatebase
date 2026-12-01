/**
 * OAuth discovery metadata for the MCP endpoint (public, no authentication).
 *
 * - GET /.well-known/oauth-protected-resource            (RFC 9728)
 * - GET /.well-known/oauth-protected-resource/api/v1/mcp (path-suffix probe, same document)
 * - GET /.well-known/oauth-authorization-server          (RFC 8414)
 *
 * All answer 404 while OAuth is unavailable (feature off or no valid issuer).
 */

import { Hono } from 'hono'
import type { Context } from 'hono'
import type { OAuthUrls } from '../oauth/issuer.js'
import { MCP_RESOURCE_PATH } from '../oauth/issuer.js'
import { SUPPORTED_SCOPES } from '../oauth/types.js'

export interface OAuthMetadataDeps {
  getUrls: () => Promise<OAuthUrls | null>
}

function notFound(c: Context): Response {
  return c.json({ code: 'NOT_FOUND', message: 'Not found', timestamp: new Date().toISOString() }, 404)
}

export function createOAuthMetadataRoutes(deps: OAuthMetadataDeps): Hono {
  const app = new Hono()

  const protectedResource = async (c: Context): Promise<Response> => {
    const urls = await deps.getUrls()
    if (urls === null) return notFound(c)
    return c.json({
      resource: urls.resource,
      authorization_servers: [urls.issuer],
      scopes_supported: SUPPORTED_SCOPES,
      bearer_methods_supported: ['header'],
      resource_name: 'Slatebase',
    })
  }

  app.get('/.well-known/oauth-protected-resource', protectedResource)
  app.get(`/.well-known/oauth-protected-resource${MCP_RESOURCE_PATH}`, protectedResource)

  app.get('/.well-known/oauth-authorization-server', async (c) => {
    const urls = await deps.getUrls()
    if (urls === null) return notFound(c)
    return c.json({
      issuer: urls.issuer,
      authorization_endpoint: urls.authorizationEndpoint,
      token_endpoint: urls.tokenEndpoint,
      registration_endpoint: urls.registrationEndpoint,
      revocation_endpoint: urls.revocationEndpoint,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: SUPPORTED_SCOPES,
      // Redirects carry `iss` (RFC 9207) so a client can tell which server answered.
      authorization_response_iss_parameter_supported: true,
    })
  })

  return app
}
