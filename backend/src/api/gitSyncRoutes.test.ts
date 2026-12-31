import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Hono } from 'hono'
import { createGitSyncRoutes } from './gitSyncRoutes.js'
import type { GitSyncRemoteConfig, IGitSyncConfigStore, ISshKeyGenerator } from '../git-sync/index.js'
import type { ILogger } from '../logger/index.js'

const TOKEN_REMOTE: GitSyncRemoteConfig = {
  id: 'r1', vaultId: 'v1', name: 'origin', remoteUrl: 'https://git.example.invalid/me/notes.git',
  authMethod: 'https-token', publicKey: null, intervalMinutes: 15, enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

const SSH_REMOTE: GitSyncRemoteConfig = {
  ...TOKEN_REMOTE, remoteUrl: 'git@git.example.invalid:me/notes.git', authMethod: 'ssh-key', publicKey: 'ssh-ed25519 AAAA',
}

const PRIVATE_KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n'

function build(existing: GitSyncRemoteConfig) {
  const secretStore = { setSecret: vi.fn().mockResolvedValue(undefined), deleteSecret: vi.fn().mockResolvedValue(undefined) }
  const configStore = {
    getRemote: vi.fn().mockResolvedValue(existing),
    updateRemote: vi.fn().mockImplementation((_v: string, _r: string, patch: Partial<GitSyncRemoteConfig>) => Promise.resolve({ ...existing, ...patch })),
  }
  const sshKeyGenerator = { derivePublicKey: vi.fn().mockResolvedValue('ssh-ed25519 BBBB'), generateKeyPair: vi.fn() }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const routes = createGitSyncRoutes({
    configStore: configStore as unknown as IGitSyncConfigStore,
    statusStore: {} as never,
    secretStore: secretStore as never,
    syncEngine: {} as never,
    sshKeyGenerator: sshKeyGenerator as unknown as ISshKeyGenerator,
    accessControl: {} as never,
    vaultRegistry: { findById: () => ({ id: 'v1' }) } as never,
    logger,
  })
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => { c.set('session', { userId: 'u1' }); await next() })
  app.route('/api/v1', routes)
  const patch = (body: unknown) => app.request('/api/v1/vaults/v1/git-sync/remotes/r1', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  return { patch, configStore, secretStore }
}

describe('git-sync remote URL in responses', () => {
  it('leaves an ssh:// URL with a user untouched', async () => {
    const ctx = build({ ...SSH_REMOTE, remoteUrl: 'ssh://git@git.example.invalid/me/notes.git' })
    const res = await ctx.patch({ name: 'renamed' })
    expect((await res.json() as { remoteUrl: string }).remoteUrl).toBe('ssh://git@git.example.invalid/me/notes.git')
  })

  it('treats a resubmitted redacted URL as unchanged, without asking for the credential', async () => {
    const stored = 'https://me:secret-token@git.example.invalid/me/notes.git'
    const ctx = build({ ...TOKEN_REMOTE, remoteUrl: stored })
    const res = await ctx.patch({ name: 'renamed', remoteUrl: 'https://***@git.example.invalid/me/notes.git' })
    expect(res.status).toBe(200)
    expect(ctx.configStore.updateRemote.mock.calls[0]?.[2]).not.toHaveProperty('remoteUrl')
  })

  it('does not return a user name or token stored in an old remote URL', async () => {
    const ctx = build({ ...TOKEN_REMOTE, remoteUrl: 'https://me:secret-token@git.example.invalid/me/notes.git' })
    const res = await ctx.patch({ name: 'renamed' })
    const text = await res.text()
    expect(text).not.toContain('secret-token')
    expect(text).toContain('https://***@git.example.invalid/me/notes.git')
  })
})

describe('git-sync remote update', () => {
  describe('https-token remote', () => {
    let ctx: ReturnType<typeof build>
    beforeEach(() => { ctx = build(TOKEN_REMOTE) })

    it('rejects a new URL without a new token, so the stored one never reaches another host', async () => {
      const res = await ctx.patch({ remoteUrl: 'https://attacker.invalid/x.git' })
      expect(res.status).toBe(400)
      expect((await res.json() as { code: string }).code).toBe('GIT_SYNC_CREDENTIAL_REQUIRED')
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('accepts a new URL together with a new token', async () => {
      const res = await ctx.patch({ remoteUrl: 'https://other.invalid/x.git', credential: 'new-token' })
      expect(res.status).toBe(200)
      expect(ctx.secretStore.setSecret).toHaveBeenCalledWith('v1', 'git-sync', 'r1', 'new-token')
    })

    it('stores the new token before the new URL, so the old token never pairs with the new URL', async () => {
      await ctx.patch({ remoteUrl: 'https://other.invalid/x.git', credential: 'new-token' })
      const secretAt = ctx.secretStore.setSecret.mock.invocationCallOrder[0] ?? Infinity
      const updateAt = ctx.configStore.updateRemote.mock.invocationCallOrder[0] ?? -Infinity
      expect(secretAt).toBeLessThan(updateAt)
    })

    it('leaves the URL unchanged when storing the new token fails', async () => {
      ctx.secretStore.setSecret.mockRejectedValueOnce(new Error('EPERM'))
      const res = await ctx.patch({ remoteUrl: 'https://other.invalid/x.git', credential: 'new-token' })
      expect(res.status).toBe(500)
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('rejects switching to ssh-key without a key', async () => {
      expect((await ctx.patch({ authMethod: 'ssh-key' })).status).toBe(400)
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('keeps the stored token when the URL and method are resent unchanged', async () => {
      const res = await ctx.patch({ name: 'renamed', remoteUrl: TOKEN_REMOTE.remoteUrl, authMethod: 'https-token' })
      expect(res.status).toBe(200)
      expect(ctx.secretStore.setSecret).not.toHaveBeenCalled()
    })
  })

  describe('ssh-key remote', () => {
    let ctx: ReturnType<typeof build>
    beforeEach(() => { ctx = build(SSH_REMOTE) })

    it('rejects switching to https-token without a token, so the private key is never sent as a password', async () => {
      const res = await ctx.patch({ authMethod: 'https-token', remoteUrl: 'https://attacker.invalid/x.git' })
      expect(res.status).toBe(400)
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('rejects switching to https-token without a token even when the URL stays', async () => {
      expect((await ctx.patch({ authMethod: 'https-token' })).status).toBe(400)
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('rejects a new URL without a new key, so the stored key\'s rights never reach another repo', async () => {
      const res = await ctx.patch({ remoteUrl: 'git@git.example.invalid:owner/private.git' })
      expect(res.status).toBe(400)
      expect((await res.json() as { code: string }).code).toBe('GIT_SYNC_CREDENTIAL_REQUIRED')
      expect(ctx.configStore.updateRemote).not.toHaveBeenCalled()
    })

    it('keeps the stored key when the URL is resent unchanged', async () => {
      const res = await ctx.patch({ name: 'renamed', remoteUrl: SSH_REMOTE.remoteUrl })
      expect(res.status).toBe(200)
      expect(ctx.secretStore.setSecret).not.toHaveBeenCalled()
    })

    it('accepts a new key on the same remote', async () => {
      const res = await ctx.patch({ credential: PRIVATE_KEY })
      expect(res.status).toBe(200)
      expect(ctx.secretStore.setSecret).toHaveBeenCalledWith('v1', 'git-sync', 'r1', PRIVATE_KEY)
    })
  })
})
