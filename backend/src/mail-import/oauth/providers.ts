// Fixed descriptions of the mail providers that can sign in with OAuth.
// Endpoints, scopes and IMAP servers are code, not configuration: a vault owner
// supplies only the client id and secret of an app they registered with the provider.

export const MAIL_OAUTH_PROVIDERS = ['google', 'microsoft'] as const
export type MailOAuthProvider = (typeof MAIL_OAUTH_PROVIDERS)[number]

export interface MailOAuthProviderDef {
  authUrl: string
  tokenUrl: string
  scopes: readonly string[]
  /** Extra query parameters on the authorization request. */
  authParams: Readonly<Record<string, string>>
  imap: { host: string; port: number; secure: boolean }
}

export const MAIL_OAUTH_PROVIDER_DEFS: Readonly<Record<MailOAuthProvider, MailOAuthProviderDef>> = {
  google: {
    authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUrl: 'https://oauth2.googleapis.com/token',
    // IMAP access to Gmail is only granted for this one (restricted) scope.
    scopes: ['https://mail.google.com/', 'openid', 'email'],
    // `offline` + `consent` make Google hand out a refresh token every time.
    authParams: { access_type: 'offline', prompt: 'consent' },
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
  },
  microsoft: {
    authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scopes: ['https://outlook.office.com/IMAP.AccessAsUser.All', 'offline_access', 'openid', 'email'],
    authParams: { prompt: 'select_account' },
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
  },
}

export function isMailOAuthProvider(value: unknown): value is MailOAuthProvider {
  return typeof value === 'string' && (MAIL_OAUTH_PROVIDERS as readonly string[]).includes(value)
}

/** Path of the SPA page the provider redirects back to. */
export const MAIL_OAUTH_CALLBACK_PATH = '/mail-oauth/callback'
