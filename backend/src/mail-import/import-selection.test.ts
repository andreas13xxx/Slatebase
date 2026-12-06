import { describe, it, expect, vi } from 'vitest'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MailImportEngine } from './import-engine.js'
import { MailCredentialResolver } from './credential-resolver.js'
import { ImportedMessageStore, MAX_REMEMBERED_MESSAGES } from './imported-message-store.js'
import type { IMailImportConfigStore } from './config-store.js'
import type { IMailImportStatusStore } from './status-store.js'
import type { IImapClient, IImapConnection } from './imap-client.js'
import type { IMailNoteWriter } from './note-writer.js'
import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { MailImportConfig } from './types.js'
import { MailCredentialMissingError } from './errors.js'

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as import('../logger/index.js').ILogger

const CONFIG: MailImportConfig = {
  id: 'c1', vaultId: 'v1', name: 'Inbox', host: 'h', port: 993, secure: true, username: 'u',
  mailbox: 'INBOX', targetFolder: 'Mail', intervalMinutes: 15, enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

function raw(subject: string, messageId: string): Buffer {
  return Buffer.from([
    'From: a@example.invalid', 'To: b@example.invalid', `Subject: ${subject}`,
    `Message-ID: ${messageId}`, 'Date: Mon, 05 Jan 2026 10:30:00 +0000',
    'Content-Type: text/plain', '', 'body', '',
  ].join('\r\n'))
}

function setup(sources: Record<number, Buffer>, opts: { password?: string | null; known?: string[] } = {}) {
  const marked: number[] = []
  const connection: IImapConnection = {
    listUnseenUids: async () => [],
    fetchMessage: async (uid) => {
      const s = sources[uid]
      if (!s) throw new Error(`no message ${uid}`)
      return s
    },
    markAsRead: async (uid) => { marked.push(uid) },
    close: vi.fn(async () => {}),
  }
  const connect = vi.fn(async () => connection)
  const stored = new Set(opts.known ?? [])
  const importedStore = {
    getAll: vi.fn(async () => new Set(stored)),
    addMany: vi.fn(async (_v: string, _c: string, ids: string[]) => { ids.forEach((id) => stored.add(id)) }),
    clear: vi.fn(async () => { stored.clear() }),
  }
  const writeMail = vi.fn(async () => 'Mail/note.md')
  const engine = new MailImportEngine(
    { get: async () => CONFIG } as unknown as IMailImportConfigStore,
    { setStatus: async () => {} } as unknown as IMailImportStatusStore,
    new MailCredentialResolver({ getSecret: async () => (opts.password === undefined ? 'pw' : opts.password) } as unknown as IModuleSecretStore),
    { connect } as unknown as IImapClient,
    { writeMail } as unknown as IMailNoteWriter,
    logger,
    importedStore,
  )
  return { engine, connect, marked, importedStore, writeMail, connection }
}

describe('MailImportEngine.importMessages', () => {
  it('imports the chosen uids from the chosen folder and remembers their ids', async () => {
    const t = setup({ 5: raw('A', '<a@x>'), 6: raw('B', '<b@x>') })
    const results = await t.engine.importMessages('v1', 'c1', 'Archive', [5, 6], { markSeen: false, force: false })

    expect(results.map((r) => r.status)).toEqual(['imported', 'imported'])
    expect(t.connect).toHaveBeenCalledWith(expect.objectContaining({ mailbox: 'Archive' }))
    expect(t.marked).toEqual([])
    expect(t.importedStore.addMany).toHaveBeenCalledWith('v1', 'c1', ['<a@x>', '<b@x>'])
    expect(t.connection.close).toHaveBeenCalledTimes(1)
  })

  it('skips an already imported mail unless forced', async () => {
    const t = setup({ 5: raw('A', '<a@x>') }, { known: ['<a@x>'] })
    expect((await t.engine.importMessages('v1', 'c1', 'INBOX', [5], { markSeen: false, force: false }))[0]?.status).toBe('duplicate')
    expect(t.writeMail).not.toHaveBeenCalled()
    expect((await t.engine.importMessages('v1', 'c1', 'INBOX', [5], { markSeen: false, force: true }))[0]?.status).toBe('imported')
    expect(t.writeMail).toHaveBeenCalledTimes(1)
  })

  it('marks seen only when asked and only after the note is written', async () => {
    const t = setup({ 5: raw('A', '<a@x>') })
    await t.engine.importMessages('v1', 'c1', 'INBOX', [5], { markSeen: true, force: false })
    expect(t.marked).toEqual([5])
  })

  it('isolates one failing message and reports it', async () => {
    const t = setup({ 5: raw('A', '<a@x>'), 7: raw('C', '<c@x>') })
    const results = await t.engine.importMessages('v1', 'c1', 'INBOX', [5, 6, 7], { markSeen: false, force: false })
    expect(results.map((r) => r.status)).toEqual(['imported', 'error', 'imported'])
    expect(results[1]?.error).toContain('no message 6')
    expect(t.importedStore.addMany).toHaveBeenCalledWith('v1', 'c1', ['<a@x>', '<c@x>'])
  })

  it('does not remember a mail whose note could not be written', async () => {
    const t = setup({ 5: raw('A', '<a@x>') })
    t.writeMail.mockRejectedValueOnce(new Error('disk full'))
    const results = await t.engine.importMessages('v1', 'c1', 'INBOX', [5], { markSeen: true, force: false })
    expect(results[0]).toMatchObject({ status: 'error', error: 'disk full' })
    expect(t.marked).toEqual([])
    expect(t.importedStore.addMany).toHaveBeenCalledWith('v1', 'c1', [])
  })

  it('fails without a stored credential', async () => {
    const t = setup({}, { password: null })
    await expect(t.engine.importMessages('v1', 'c1', 'INBOX', [1], { markSeen: false, force: false })).rejects.toThrow(MailCredentialMissingError)
  })
})

describe('duplicates across paths', () => {
  it('two selected copies of one mail produce one note', async () => {
    const t = setup({ 5: raw('A', '<same@x>'), 6: raw('A copy', '<same@x>') })
    const results = await t.engine.importMessages('v1', 'c1', 'INBOX', [5, 6], { markSeen: false, force: false })
    expect(results.map((r) => r.status)).toEqual(['imported', 'duplicate'])
    expect(t.writeMail).toHaveBeenCalledTimes(1)
  })

  it('still remembers written mails when closing the connection fails', async () => {
    const t = setup({ 5: raw('A', '<a@x>') })
    t.connection.close = vi.fn(async () => { throw new Error('socket closed') })
    const results = await t.engine.importMessages('v1', 'c1', 'INBOX', [5], { markSeen: false, force: false })
    expect(results[0]?.status).toBe('imported')
    expect(t.importedStore.addMany).toHaveBeenCalledWith('v1', 'c1', ['<a@x>'])
  })

  it('the poll import does not write a mail again that a click already imported, but stops it coming back', async () => {
    const t = setup({ 5: raw('A', '<a@x>'), 6: raw('B', '<b@x>') }, { known: ['<a@x>'] })
    t.connection.listUnseenUids = async () => [5, 6]
    const outcome = await t.engine.runOne('v1', 'c1')
    expect(outcome).toMatchObject({ result: 'success', foundCount: 2, importedCount: 1 })
    expect(t.writeMail).toHaveBeenCalledTimes(1)
    expect(t.marked).toEqual([5, 6])
    expect(t.importedStore.addMany).toHaveBeenCalledWith('v1', 'c1', ['<b@x>'])
  })
})

describe('ImportedMessageStore', () => {
  it('persists ids per account and ignores empty ones', async () => {
    const store = new ImportedMessageStore(await mkdtemp(join(tmpdir(), 'imported-')))
    await store.addMany('v1', 'c1', ['<a>', '', '<b>'])
    await store.addMany('v1', 'c2', ['<z>'])
    expect([...(await store.getAll('v1', 'c1'))]).toEqual(['<a>', '<b>'])
    expect([...(await store.getAll('v1', 'c2'))]).toEqual(['<z>'])
    expect((await store.getAll('v1', '../../etc')).size).toBe(0)
  })

  it('forgets an account on clear', async () => {
    const store = new ImportedMessageStore(await mkdtemp(join(tmpdir(), 'imported-')))
    await store.addMany('v1', 'c1', ['<a>'])
    await store.clear('v1', 'c1')
    expect((await store.getAll('v1', 'c1')).size).toBe(0)
  })

  it('keeps only the newest ids beyond the cap', async () => {
    const store = new ImportedMessageStore(await mkdtemp(join(tmpdir(), 'imported-')))
    const ids = Array.from({ length: MAX_REMEMBERED_MESSAGES + 5 }, (_, i) => `<${i}>`)
    await store.addMany('v1', 'c1', ids)
    const all = await store.getAll('v1', 'c1')
    expect(all.size).toBe(MAX_REMEMBERED_MESSAGES)
    expect(all.has('<0>')).toBe(false)
    expect(all.has(`<${MAX_REMEMBERED_MESSAGES + 4}>`)).toBe(true)
  })
})
