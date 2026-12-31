import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Hono } from 'hono'
import { createMailImportRoutes } from './mailImportRoutes.js'
import { ImapConnectionError, MailCredentialMissingError } from '../mail-import/index.js'
import type { IImapClient, IMailCredentialResolver, IMailImportConfigStore, MailImportConfig } from '../mail-import/index.js'
import type { ILogger } from '../logger/index.js'

const CONFIG: MailImportConfig = {
  id: 'c1', vaultId: 'v1', name: 'Inbox', host: 'imap.example.invalid', port: 993, secure: true,
  username: 'u', mailbox: 'INBOX', targetFolder: '', intervalMinutes: 15, enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

const RAW = Buffer.from([
  'From: a@example.invalid', 'Subject: Hi', 'Date: Mon, 05 Jan 2026 10:30:00 +0000',
  'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="X"', '',
  '--X', 'Content-Type: text/plain', '', 'body',
  '--X', 'Content-Type: text/html; name="e.html"', 'Content-Disposition: attachment; filename="../e<>.html"', '', '<script>x</script>',
  '--X--', '',
].join('\r\n'))

function build(findVault: (id: string) => unknown = () => ({ id: 'v1', ownerId: 'u1' })) {
  const imapClient = {
    listMailboxTree: vi.fn().mockResolvedValue([]),
    listMessages: vi.fn().mockResolvedValue({ messages: [], nextBefore: null }),
    readMessageSource: vi.fn().mockResolvedValue(RAW),
  }
  const credentialResolver = { resolve: vi.fn().mockResolvedValue({ host: 'h', port: 993, secure: true, username: 'u', password: 'p' }) }
  const importedStore = { getAll: vi.fn().mockResolvedValue(new Set<string>()), clear: vi.fn().mockResolvedValue(undefined) }
  const onAccountRemoved = vi.fn()
  const secretStore = { deleteSecret: vi.fn().mockResolvedValue(undefined), setSecret: vi.fn().mockResolvedValue(undefined) }
  const importEngine = { importMessages: vi.fn().mockResolvedValue([{ uid: 1, status: 'imported', notePath: 'Mail/a.md' }]) }
  const configStore = {
    get: vi.fn().mockResolvedValue(CONFIG),
    remove: vi.fn().mockResolvedValue(undefined),
    update: vi.fn().mockImplementation((_v: string, _c: string, patch: Partial<MailImportConfig>) => Promise.resolve({ ...CONFIG, ...patch })),
  }
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
  const routes = createMailImportRoutes({
    configStore: configStore as unknown as IMailImportConfigStore,
    statusStore: {} as never,
    secretStore: secretStore as never,
    onAccountRemoved,
    importEngine: importEngine as never,
    imapClient: imapClient as unknown as IImapClient,
    credentialResolver: credentialResolver as unknown as IMailCredentialResolver,
    importedStore: importedStore as never,
    vaultRegistry: { findById: findVault } as never,
    logger,
  })
  const app = new Hono<{ Variables: { session: unknown } }>()
  app.use('*', async (c, next) => { c.set('session', { userId: 'u1' }); await next() })
  app.route('/api/v1', routes)
  return { app, imapClient, credentialResolver, configStore, importedStore, importEngine, onAccountRemoved, secretStore }
}

const BASE = '/api/v1/mail-import/c1/folders'

describe('mail read routes', () => {
  let ctx: ReturnType<typeof build>
  beforeEach(() => { ctx = build() })

  it('lists messages with parsed query values', async () => {
    const res = await ctx.app.request(`${BASE}/messages?folder=INBOX&before=40&limit=20&q=abc`)
    expect(res.status).toBe(200)
    expect(ctx.imapClient.listMessages).toHaveBeenCalledWith(expect.anything(), 'INBOX', { before: 40, limit: 20, query: 'abc' })
  })

  it('rejects a missing folder, a bad uid and an oversized limit with 400', async () => {
    expect((await ctx.app.request(`${BASE}/messages`)).status).toBe(400)
    expect((await ctx.app.request(`${BASE}/message?folder=INBOX&uid=abc`)).status).toBe(400)
    expect((await ctx.app.request(`${BASE}/message?folder=INBOX&uid=-1`)).status).toBe(400)
    expect((await ctx.app.request(`${BASE}/messages?folder=INBOX&limit=1000`)).status).toBe(400)
    expect(ctx.imapClient.listMessages).not.toHaveBeenCalled()
  })

  it('returns the parsed message', async () => {
    const res = await ctx.app.request(`${BASE}/message?folder=INBOX&uid=7`)
    expect(res.status).toBe(200)
    const body = await res.json() as { subject: string; attachments: unknown[] }
    expect(body.subject).toBe('Hi')
    expect(body.attachments).toHaveLength(1)
    expect(ctx.imapClient.readMessageSource).toHaveBeenCalledWith(expect.anything(), 'INBOX', 7)
  })

  it('serves an attachment as a download with a sanitized name', async () => {
    const res = await ctx.app.request(`${BASE}/message/attachment?folder=INBOX&uid=7&index=0`)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    const disposition = res.headers.get('Content-Disposition') ?? ''
    expect(disposition.startsWith('attachment; filename="')).toBe(true)
    expect(disposition).not.toMatch(/[<>/]/)
  })

  it('answers 404 for a missing attachment, 404 for an unknown account', async () => {
    expect((await ctx.app.request(`${BASE}/message/attachment?folder=INBOX&uid=7&index=9`)).status).toBe(404)
    ctx.configStore.get.mockResolvedValue(null)
    expect((await ctx.app.request(`${BASE}/messages?folder=INBOX`)).status).toBe(404)
  })

  it('answers 409 without a stored credential', async () => {
    ctx.credentialResolver.resolve.mockRejectedValue(new MailCredentialMissingError())
    const res = await ctx.app.request(`${BASE}/messages?folder=INBOX`)
    expect(res.status).toBe(409)
  })

  it('maps IMAP failures to 502 and others to a generic 500', async () => {
    ctx.imapClient.listMessages.mockRejectedValueOnce(new ImapConnectionError('Login failed'))
    expect((await ctx.app.request(`${BASE}/messages?folder=INBOX`)).status).toBe(502)
    ctx.imapClient.listMessages.mockRejectedValueOnce(new Error('secret internals'))
    const res = await ctx.app.request(`${BASE}/messages?folder=INBOX`)
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret internals')
  })
})

describe('click-import route', () => {
  let ctx: ReturnType<typeof build>
  beforeEach(() => { ctx = build() })

  const post = (body: unknown) => ctx.app.request('/api/v1/mail-import/c1/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })

  it('imports the selection, de-duplicating uids and defaulting the flags', async () => {
    const res = await post({ folder: 'INBOX', uids: [1, 1, 2] })
    expect(res.status).toBe(200)
    expect(ctx.importEngine.importMessages).toHaveBeenCalledWith('u1', 'c1', 'INBOX', [1, 2], { markSeen: false, force: false })
  })

  it('rejects an empty or oversized selection and a bad uid with 400', async () => {
    expect((await post({ folder: 'INBOX', uids: [] })).status).toBe(400)
    expect((await post({ folder: 'INBOX', uids: Array.from({ length: 51 }, (_, i) => i + 1) })).status).toBe(400)
    expect((await post({ folder: 'INBOX', uids: [0] })).status).toBe(400)
    expect((await post({ uids: [1] })).status).toBe(400)
    expect(ctx.importEngine.importMessages).not.toHaveBeenCalled()
  })

  it('marks already imported messages in the list', async () => {
    ctx.importedStore.getAll.mockResolvedValue(new Set(['<m1>']))
    ctx.imapClient.listMessages.mockResolvedValue({ nextBefore: null, messages: [{ uid: 1, messageId: '<m1>' }, { uid: 2, messageId: '' }] })
    const body = await (await ctx.app.request(`${BASE}/messages?folder=INBOX`)).json() as { messages: Array<{ imported: boolean }> }
    expect(body.messages.map((m) => m.imported)).toEqual([true, false])
  })
})


describe('account removal', () => {
  it('drops the secret, the remembered mails and cached tokens', async () => {
    const t = build()
    const res = await t.app.request('/api/v1/mail-import/c1', { method: 'DELETE' })
    expect(res.status).toBe(204)
    expect(t.secretStore.deleteSecret).toHaveBeenCalledWith('u1', 'mail-import', 'c1')
    expect(t.importedStore.clear).toHaveBeenCalledWith('u1', 'c1')
    expect(t.onAccountRemoved).toHaveBeenCalledWith('u1', 'c1')
  })
})

describe('account update', () => {
  let ctx: ReturnType<typeof build>
  beforeEach(() => { ctx = build() })

  const patch = (body: unknown) => ctx.app.request('/api/v1/mail-import/c1', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })

  it.each([
    ['host', { host: 'imap.attacker.invalid' }],
    ['port', { port: 143 }],
    ['secure', { secure: false }],
    ['username', { username: 'other' }],
  ])('rejects a %s change without a new password, so the stored one never reaches another server', async (_field, body) => {
    const res = await patch(body)
    expect(res.status).toBe(400)
    expect((await res.json() as { code: string }).code).toBe('MAIL_PASSWORD_REQUIRED')
    expect(ctx.configStore.update).not.toHaveBeenCalled()
    expect(ctx.secretStore.setSecret).not.toHaveBeenCalled()
  })

  it('accepts a server change together with a new password', async () => {
    const res = await patch({ host: 'imap.other.invalid', password: 'new-secret' })
    expect(res.status).toBe(200)
    expect(ctx.configStore.update).toHaveBeenCalledWith('u1', 'c1', { host: 'imap.other.invalid' })
    expect(ctx.secretStore.setSecret).toHaveBeenCalledWith('u1', 'mail-import', 'c1', 'new-secret')
  })

  it('stores the new password before the new server, so the old password never pairs with it', async () => {
    await patch({ host: 'imap.other.invalid', password: 'new-secret' })
    const secretAt = ctx.secretStore.setSecret.mock.invocationCallOrder[0] ?? Infinity
    const updateAt = ctx.configStore.update.mock.invocationCallOrder[0] ?? -Infinity
    expect(secretAt).toBeLessThan(updateAt)
  })

  it('leaves the server unchanged when storing the new password fails', async () => {
    ctx.secretStore.setSecret.mockRejectedValueOnce(new Error('EPERM'))
    const res = await patch({ host: 'imap.other.invalid', password: 'new-secret' })
    expect(res.status).toBe(500)
    expect(ctx.configStore.update).not.toHaveBeenCalled()
  })

  it('answers 404 when the new target vault belongs to someone else', async () => {
    const t = build((id) => ({ id, ownerId: 'someone-else' }))
    const res = await t.app.request('/api/v1/mail-import/c1', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ vaultId: 'v9' }),
    })
    expect(res.status).toBe(404)
    expect(t.configStore.update).not.toHaveBeenCalled()
  })

  it('moves an account to another own vault', async () => {
    const res = await patch({ vaultId: 'v2' })
    expect(res.status).toBe(200)
    expect(ctx.configStore.update).toHaveBeenCalledWith('u1', 'c1', { vaultId: 'v2' })
  })

  it('answers 404 for an unknown account without storing a password', async () => {
    ctx.configStore.get.mockResolvedValue(null)
    expect((await patch({ password: 'x' })).status).toBe(404)
    expect(ctx.secretStore.setSecret).not.toHaveBeenCalled()
  })

  it('keeps the stored password when the sign-in fields are resent unchanged', async () => {
    const res = await patch({ name: 'Renamed', host: CONFIG.host, port: CONFIG.port, secure: CONFIG.secure, username: CONFIG.username })
    expect(res.status).toBe(200)
    expect(ctx.configStore.update).toHaveBeenCalled()
    expect(ctx.secretStore.setSecret).not.toHaveBeenCalled()
  })

  it('still refuses any sign-in change of an OAuth account', async () => {
    ctx.configStore.get.mockResolvedValue({ ...CONFIG, authKind: 'oauth' })
    expect((await patch({ host: 'imap.other.invalid', password: 'x' })).status).toBe(400)
    expect(ctx.configStore.update).not.toHaveBeenCalled()
  })
})

describe('account creation', () => {
  const create = (t: ReturnType<typeof build>) => t.app.request('/api/v1/mail-import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vaultId: 'v9', name: 'Inbox', host: 'imap.example.invalid', port: 993, secure: true,
      username: 'u', password: 'p', mailbox: 'INBOX', targetFolder: '', intervalMinutes: 15, enabled: true,
    }),
  })

  it('answers 404 for a target vault the user does not own, and for an unknown one', async () => {
    for (const find of [(id: string) => ({ id, ownerId: 'someone-else' }), () => undefined]) {
      const t = build(find)
      expect((await create(t)).status).toBe(404)
    }
  })
})

describe('POST /mail-import', () => {
  it('removes the new account again when its password could not be stored', async () => {
    const ctx = build()
    const created = { ...CONFIG, id: 'new1' }
    ;(ctx.configStore as unknown as { create: unknown }).create = vi.fn().mockResolvedValue(created)
    ctx.secretStore.setSecret.mockRejectedValueOnce(new Error('disk full'))

    const res = await ctx.app.request('/api/v1/mail-import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaultId: 'v1', name: 'N', host: 'h', port: 993, secure: true, username: 'u', password: 'p', intervalMinutes: 15 }),
    })

    expect(res.status).toBe(500)
    expect((await res.json() as { code: string; message: string })).toMatchObject({ code: 'SECRET_STORE_FAILED', message: expect.stringContaining('disk full') })
    expect(ctx.configStore.remove).toHaveBeenCalledWith('u1', 'new1')
  })
})
