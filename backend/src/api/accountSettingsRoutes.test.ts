// Admin account settings — the MCP OAuth issuer URL.

import { Hono } from 'hono'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { DEFAULT_ACCOUNT_SETTINGS } from '../account/settings-store.js'
import type { AccountSettings, IAccountSettingsStore } from '../account/settings-store.js'
import { createAccountSettingsRoutes } from './accountSettingsRoutes.js'

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const ALLOWED = ['https://slate.example.org', 'http://localhost:5173']

type TestEnv = { Variables: { session: unknown; clientIp: string } }

describe('PUT /admin/account-settings — oauthIssuerUrl', () => {
  let stored: AccountSettings
  let onOAuthIssuerChanged: Mock<() => Promise<number>>
  let audit: Mock
  let app: Hono<TestEnv>

  const body = (extra: Record<string, unknown> = {}) => ({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ smtp: DEFAULT_ACCOUNT_SETTINGS.smtp, mailBaseUrl: '', passkeyRpId: '', ...extra }),
  })

  beforeEach(() => {
    stored = { ...DEFAULT_ACCOUNT_SETTINGS }
    onOAuthIssuerChanged = vi.fn().mockResolvedValue(3)
    audit = vi.fn().mockResolvedValue(undefined)
    const settings: IAccountSettingsStore = {
      get: async () => stored,
      update: async (next) => { stored = next },
      getSmtpPassword: async () => null,
      hasSmtpPassword: async () => false,
    }
    app = new Hono<TestEnv>()
    app.use('*', async (c, next) => {
      c.set('session', { userId: 'admin-1', role: 'admin', sessionId: 's' })
      c.set('clientIp', '10.0.0.1')
      await next()
    })
    app.route('/', createAccountSettingsRoutes({
      settings,
      mailService: {} as never,
      getAllowedOrigins: () => ALLOWED,
      logger: logger as never,
      auditService: { log: audit } as never,
      onOAuthIssuerChanged,
    }))
  })

  it('stores a normalized, allowed issuer, revokes existing grants and audits the count', async () => {
    const res = await app.request('/admin/account-settings', body({ oauthIssuerUrl: 'https://slate.example.org/' }))
    expect(res.status).toBe(200)
    expect(stored.oauthIssuerUrl).toBe('https://slate.example.org')
    expect(await res.json()).toMatchObject({ resolvedOAuthIssuer: 'https://slate.example.org' })
    expect(onOAuthIssuerChanged).toHaveBeenCalledOnce()
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ target: 'oauth-issuer', details: expect.stringContaining('"revokedGrants":3') }))
  })

  it('rejects an origin that is not allowed, and an insecure one', async () => {
    for (const url of ['https://evil.example.com', 'http://slate.example.org', 'garbage']) {
      const res = await app.request('/admin/account-settings', body({ oauthIssuerUrl: url }))
      expect(res.status).toBe(400)
    }
    expect(stored.oauthIssuerUrl).toBe('')
    expect(onOAuthIssuerChanged).not.toHaveBeenCalled()
  })

  it('keeps the stored value when an older client omits the field, and does not revoke', async () => {
    stored = { ...stored, oauthIssuerUrl: 'https://slate.example.org' }
    const res = await app.request('/admin/account-settings', body())
    expect(res.status).toBe(200)
    expect(stored.oauthIssuerUrl).toBe('https://slate.example.org')
    expect(onOAuthIssuerChanged).not.toHaveBeenCalled()
  })

  it('does not revoke when the value is unchanged, but does when it is cleared', async () => {
    stored = { ...stored, oauthIssuerUrl: 'https://slate.example.org' }
    await app.request('/admin/account-settings', body({ oauthIssuerUrl: 'https://slate.example.org' }))
    expect(onOAuthIssuerChanged).not.toHaveBeenCalled()
    await app.request('/admin/account-settings', body({ oauthIssuerUrl: '' }))
    expect(stored.oauthIssuerUrl).toBe('')
    expect(onOAuthIssuerChanged).toHaveBeenCalledOnce()
  })
})
