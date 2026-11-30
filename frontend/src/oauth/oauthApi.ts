/**
 * Calls of the MCP OAuth consent page and the "connected apps" list. They use the signed-in
 * session (cookie + CSRF header); the MCP client's own calls (register, token) never go through
 * the browser.
 *
 * @module oauth/oauthApi
 */

/** The authorization parameters the consent page passes on unchanged (the server re-validates them). */
export interface AuthorizeParams {
  client_id: string
  redirect_uri: string
  response_type: string
  code_challenge: string
  code_challenge_method: string
  scope?: string
  state?: string
  resource?: string
}

/** What the consent page shows. */
export interface AuthorizationView {
  clientName: string
  redirectHost: string
  requestedScope: OAuthScope[]
}

export type OAuthScope = 'mcp:read' | 'mcp:write'

export interface OAuthGrantInfo {
  grantId: string
  clientName: string
  redirectHost: string
  scope: OAuthScope[]
  createdAt: string
  lastUsedAt: string | null
}

/** Error from the OAuth endpoints. `redirectTo` is set when the client may be told about it. */
export interface OAuthApiError {
  code: string
  message: string
  redirectTo: string | null
}

async function toError(response: Response): Promise<OAuthApiError> {
  let body: { error?: string; error_description?: string; code?: string; message?: string; redirectTo?: string | null } = {}
  try {
    body = (await response.json()) as typeof body
  } catch {
    // no JSON body
  }
  return {
    code: body.error ?? body.code ?? 'INTERNAL_ERROR',
    message: body.error_description ?? body.message ?? `Request failed with status ${String(response.status)}`,
    redirectTo: typeof body.redirectTo === 'string' ? body.redirectTo : null,
  }
}

export function createOAuthApi(getCsrfToken: () => string | null) {
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {}
    const csrf = getCsrfToken()
    if (csrf !== null && method !== 'GET') headers['X-CSRF-Token'] = csrf
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const init: RequestInit = { method, headers }
    if (body !== undefined) init.body = JSON.stringify(body)
    const response = await fetch(path, init)
    if (!response.ok) throw await toError(response)
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  }

  return {
    /** Validates the request on the server and returns what the consent page shows. */
    getAuthorizationView: (params: AuthorizeParams) =>
      call<AuthorizationView>('GET', `/api/v1/oauth/authorize/request?${new URLSearchParams(params as unknown as Record<string, string>).toString()}`),
    /** Sends the decision; the server answers with the URL to send the browser to. */
    decide: (params: AuthorizeParams, approve: boolean, grantedScope: OAuthScope[]) =>
      call<{ redirectTo: string }>('POST', '/api/v1/oauth/authorize/decision', {
        ...params,
        approve,
        ...(approve ? { granted_scope: grantedScope } : {}),
      }),
    listGrants: () => call<{ grants: OAuthGrantInfo[]; available: boolean }>('GET', '/api/v1/oauth/grants'),
    revokeGrant: (grantId: string) => call<void>('DELETE', `/api/v1/oauth/grants/${encodeURIComponent(grantId)}`),
  }
}

export type OAuthApi = ReturnType<typeof createOAuthApi>
