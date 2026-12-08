// A vault's own OAuth app (client id + secret) is the owner's alone: even a collaborator with write
// access gets 403 on reading or changing it, for both calendar and mail.

import { describe, it, expect, vi } from 'vitest'
import { Hono } from 'hono'
import { createCalendarRoutes } from './calendarRoutes.js'
import { createMailOAuthRoutes } from './mailOAuthRoutes.js'
import { createVaultAuthorizationMiddleware } from './vault-authorization-middleware.js'
import { VaultAccessDeniedError } from '../business/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger

// 'owner' passes everything; 'writer' holds write access but is not the owner.
const accessControl = {
  checkReadAccess: async () => undefined,
  checkWriteAccess: async () => undefined,
  checkOwnerAccess: async (_vaultId: string, userId: string) => { if (userId !== 'owner') throw new VaultAccessDeniedError('v1', userId, 'owner') },
} as unknown as IVaultAccessControl

const vaultRegistry = { findById: (id: string) => (id === 'v1' ? { id } : null) } as never
const providers = {
  view: vi.fn(async (_v: string, provider: string) => ({ provider, clientId: 'id', secretSet: true })),
  set: vi.fn().mockResolvedValue(undefined),
}
const oauth = {
  availableProviders: vi.fn().mockResolvedValue([{ provider: 'google', configured: true }]),
  redirectUri: vi.fn().mockResolvedValue('https://slate.example.invalid/cb'),
}

function build(userId: string) {
  const app = new Hono()
  app.use('*', async (c, next) => { c.set('session' as never, { userId, username: userId, role: 'user', sessionId: 's' } as never); await next() })
  app.use('/api/v1/vaults/:vaultId/*', createVaultAuthorizationMiddleware({ vaultRegistry, accessControl }))
  app.route('/api/v1', createCalendarRoutes({ service: {} as never, oauth: oauth as never, providers: providers as never, vaultRegistry, logger }))
  app.route('/api/v1', createMailOAuthRoutes({ service: oauth as never, providers: providers as never, vaultRegistry, logger }))
  return app
}

const put = (app: Hono, path: string) => app.request(`/api/v1${path}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId: 'x', clientSecret: 's' }),
})

describe.each(['calendar-oauth', 'mail-oauth'])('/vaults/:vaultId/%s/providers', (segment) => {
  it('answers 403 to a non-owner on read and write, and never calls the store', async () => {
    providers.set.mockClear()
    const app = build('writer')
    expect((await app.request(`/api/v1/vaults/v1/${segment}/providers`)).status).toBe(403)
    expect((await put(app, `/vaults/v1/${segment}/providers/google`)).status).toBe(403)
    expect(providers.set).not.toHaveBeenCalled()
  })

  it('lets the owner read and write, without the secret in any response', async () => {
    const app = build('owner')
    const read = await app.request(`/api/v1/vaults/v1/${segment}/providers`)
    expect(read.status).toBe(200)
    expect(JSON.stringify(await read.json())).not.toMatch(/clientSecret/)
    const write = await put(app, `/vaults/v1/${segment}/providers/google`)
    expect(write.status).toBe(200)
    expect(JSON.stringify(await write.json())).not.toMatch(/clientSecret|"s"/)
  })
})
