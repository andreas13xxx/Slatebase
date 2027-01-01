import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, chmod, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OrphanAccountSweep } from './orphan-account-sweep.js'
import { CalendarAccountStore } from '../calendar/account-store.js'
import { MailImportConfigStore } from '../mail-import/config-store.js'
import { MailImportStatusStore } from '../mail-import/status-store.js'
import { ImportedMessageStore } from '../mail-import/imported-message-store.js'
import { ModuleSecretStore } from '../shared-secrets/secret-store.js'
import type { IModuleSecretKeyManager } from '../shared-secrets/secret-key-manager.js'
import type { ILogger } from '../logger/index.js'

const OWNER = 'user1'
const NOW = Date.parse('2027-01-01T12:00:00Z')
const OLD = '2026-12-01T00:00:00.000Z'
const FRESH = new Date(NOW - 60_000).toISOString()

function createMockKeyManager(): IModuleSecretKeyManager {
  return { encrypt: (v: string) => ({ iv: 'iv', ciphertext: Buffer.from(v).toString('base64') }), decrypt: (_iv: string, c: string) => Buffer.from(c, 'base64').toString() } as unknown as IModuleSecretKeyManager
}

function createMockLogger() {
  const lines: Array<{ level: string; message: string; meta?: object }> = []
  const log = (level: string) => (message: string, meta?: object) => { lines.push({ level, message, ...(meta ? { meta } : {}) }) }
  const logger: ILogger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error') }
  return { logger, lines }
}

describe('OrphanAccountSweep', () => {
  let dir: string
  let calendar: CalendarAccountStore
  let mail: MailImportConfigStore
  let status: MailImportStatusStore
  let imported: ImportedMessageStore
  let secrets: ModuleSecretStore
  let mock: ReturnType<typeof createMockLogger>

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'orphan-sweep-'))
    calendar = new CalendarAccountStore(dir)
    mail = new MailImportConfigStore(dir)
    status = new MailImportStatusStore(dir)
    imported = new ImportedMessageStore(dir)
    secrets = new ModuleSecretStore(dir, createMockKeyManager())
    mock = createMockLogger()
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  function sweep(): OrphanAccountSweep {
    return new OrphanAccountSweep({
      calendarAccounts: calendar, mailConfigs: mail, mailStatuses: status, mailImported: imported, secrets,
      calendarSecretModuleId: 'calendar', mailSecretModuleId: 'mail-import', logger: mock.logger, now: () => NOW,
    })
  }

  async function addCalendar(id: string, createdAt: string, withSecret: boolean): Promise<void> {
    await calendar.importAccounts(OWNER, [{ id, ownerId: OWNER, provider: 'google', name: id, needsReauth: false, createdAt }])
    if (withSecret) await secrets.setSecret(OWNER, 'calendar', id, '{"refreshToken":"x"}')
  }

  async function addMail(id: string, createdAt: string, withSecret: boolean): Promise<void> {
    const config = await mail.create(OWNER, { vaultId: 'vault1', name: id, host: 'h', port: 993, secure: true, username: 'u', password: 'p', mailbox: 'INBOX', targetFolder: 'Mail', intervalMinutes: 15, enabled: true } as never)
    // The store assigns a random id and the current time: rewrite both so the test controls them.
    await mail.removeConfigs(OWNER, [config.id])
    await mail.importConfigs(OWNER, [{ ...config, id, createdAt }])
    if (withSecret) await secrets.setSecret(OWNER, 'mail-import', id, 'pw')
  }

  it('removes a calendar account without a secret, keeps one with a secret, and logs it without secrets', async () => {
    await addCalendar('orphan', OLD, false)
    await addCalendar('valid', OLD, true)
    const result = await sweep().run()
    expect(result.calendarAccounts).toBe(1)
    expect((await calendar.listByOwner(OWNER)).map((a) => a.id)).toEqual(['valid'])
    const removal = mock.lines.find((l) => l.message.startsWith('Orphan account removed'))
    expect(removal?.meta).toMatchObject({ module: 'calendar', ownerId: OWNER, accountId: 'orphan' })
    expect(JSON.stringify(mock.lines)).not.toContain('refreshToken')
  })

  it('removes a mail account without a secret (with its status), keeps a valid one, and logs the vault', async () => {
    await addMail('orphan', OLD, false)
    await addMail('valid', OLD, true)
    await status.setStatus(OWNER, { configId: 'orphan' } as never)
    await status.setStatus(OWNER, { configId: 'valid' } as never)
    const result = await sweep().run()
    expect(result.mailAccounts).toBe(1)
    expect(result.statuses).toBe(1)
    expect((await mail.listByOwner(OWNER)).map((c) => c.id)).toEqual(['valid'])
    expect(await status.getStatus(OWNER, 'orphan')).toBeNull()
    expect(await status.getStatus(OWNER, 'valid')).not.toBeNull()
    expect(mock.lines.find((l) => l.message.startsWith('Orphan account removed'))?.meta).toMatchObject({ module: 'mail-import', vaultId: 'vault1', accountId: 'orphan' })
  })

  it('removes a secret and a status whose account is gone', async () => {
    await addCalendar('valid', OLD, true)
    await secrets.setSecret(OWNER, 'calendar', 'ghost', 'x')
    await addMail('valid', OLD, true)
    await secrets.setSecret(OWNER, 'mail-import', 'ghost', 'x')
    await status.setStatus(OWNER, { configId: 'ghost' } as never)
    const result = await sweep().run()
    expect(result.secrets).toBe(2)
    expect(result.statuses).toBe(1)
    expect(await secrets.listSecrets(OWNER, 'calendar')).toEqual(['valid'])
    expect(await secrets.listSecrets(OWNER, 'mail-import')).toEqual(['valid'])
  })

  it('keeps a fresh account whose secret is not stored yet (create in progress)', async () => {
    await addCalendar('fresh', FRESH, false)
    await addMail('fresh', FRESH, false)
    const result = await sweep().run()
    expect(result.calendarAccounts + result.mailAccounts).toBe(0)
    expect(await calendar.listByOwner(OWNER)).toHaveLength(1)
    expect(await mail.listByOwner(OWNER)).toHaveLength(1)
  })

  it('keeps an account with an unparsable creation time', async () => {
    await addCalendar('odd', 'not-a-date', false)
    await sweep().run()
    expect(await calendar.listByOwner(OWNER)).toHaveLength(1)
  })

  it('removes nothing when the secrets file is broken JSON, and warns with the reason', async () => {
    await addCalendar('a', OLD, false)
    await mkdir(join(dir, 'module-secrets', OWNER, 'calendar'), { recursive: true })
    await writeFile(join(dir, 'module-secrets', OWNER, 'calendar', 'secrets.json'), '{broken')
    const result = await sweep().run()
    expect(result.calendarAccounts).toBe(0)
    expect(result.skippedOwners).toBe(1)
    expect(await calendar.listByOwner(OWNER)).toHaveLength(1)
    const warning = mock.lines.find((l) => l.level === 'warn')
    expect(warning?.meta).toMatchObject({ file: 'secrets file', state: 'corrupt' })
  })

  it('removes nothing when the account file is broken JSON (never counts as "no accounts")', async () => {
    await secrets.setSecret(OWNER, 'calendar', 'a', 'x')
    await mkdir(join(dir, 'calendar', 'accounts'), { recursive: true })
    await writeFile(join(dir, 'calendar', 'accounts', `${OWNER}.json`), '{broken')
    const result = await sweep().run()
    expect(result.secrets).toBe(0)
    expect(await secrets.listSecrets(OWNER, 'calendar')).toEqual(['a'])
    expect(mock.lines.some((l) => l.level === 'warn' && (l.meta as { state?: string })?.state === 'corrupt')).toBe(true)
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('removes nothing when the secrets file cannot be read (EACCES)', async () => {
    await addMail('a', OLD, true)
    const file = join(dir, 'module-secrets', OWNER, 'mail-import', 'secrets.json')
    await chmod(file, 0o000)
    try {
      const result = await sweep().run()
      expect(result.mailAccounts).toBe(0)
      expect(result.skippedOwners).toBe(1)
      expect(await mail.listByOwner(OWNER)).toHaveLength(1)
      expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ state: 'unreadable' })
    } finally {
      await chmod(file, 0o600)
    }
    expect(existsSync(file)).toBe(true)
  })

  function accountsFile(kind: 'calendar' | 'mail'): string {
    return kind === 'calendar' ? join(dir, 'calendar', 'accounts', `${OWNER}.json`) : join(dir, 'mail-import', 'config', `${OWNER}.json`)
  }

  const canChmod = process.platform !== 'win32' && process.getuid?.() !== 0

  it('keeps everything when the module-secrets root is missing (volume not mounted, partial restore)', async () => {
    await addCalendar('a', OLD, false)
    await addCalendar('b', OLD, false)
    // no module-secrets directory at all
    const result = await sweep().run()
    expect(result.calendarAccounts).toBe(0)
    expect(result.skippedOwners).toBe(1)
    expect(await calendar.listByOwner(OWNER)).toHaveLength(2)
    expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ file: 'secrets root', state: 'missing' })
  })

  it('keeps all accounts of an owner when every one would be removed, and warns with the count', async () => {
    await addCalendar('a', OLD, false)
    await secrets.setSecret('someone-else', 'calendar', 'x', 'x') // the root exists
    const result = await sweep().run()
    expect(result.calendarAccounts).toBe(0)
    expect(result.guardedOwners).toBe(1)
    expect(await calendar.listByOwner(OWNER)).toHaveLength(1)
    expect(mock.lines.find((l) => l.message.includes('every one of them'))?.meta).toMatchObject({ ownerId: OWNER, accounts: 1 })
  })

  it('keeps all accounts of the module when every account of every owner would be removed', async () => {
    await calendar.importAccounts(OWNER, [{ id: 'a', ownerId: OWNER, provider: 'google', name: 'a', needsReauth: false, createdAt: OLD }])
    await calendar.importAccounts('user2', [{ id: 'b', ownerId: 'user2', provider: 'google', name: 'b', needsReauth: false, createdAt: OLD }])
    await secrets.setSecret('someone-else', 'calendar', 'x', 'x')
    const result = await sweep().run()
    expect(result.calendarAccounts).toBe(0)
    expect(result.guardedOwners).toBe(2)
    expect(await calendar.listByOwner(OWNER)).toHaveLength(1)
    expect(await calendar.listByOwner('user2')).toHaveLength(1)
    expect(mock.lines.find((l) => l.message.includes('every account of this module'))?.meta).toMatchObject({ accounts: 2 })
  })

  it('re-checks the secret inside the lock: an account whose secret appeared meanwhile is kept', async () => {
    await addCalendar('valid', OLD, true)
    await addCalendar('late', OLD, false)
    const real = secrets.inspectSecretIds.bind(secrets)
    let calls = 0
    const racing = {
      inspectRoot: () => secrets.inspectRoot(),
      deleteSecret: (o: string, m: string, e: string) => secrets.deleteSecret(o, m, e),
      inspectSecretIds: async (o: string, m: string) => {
        // 1st call is the plan, 2nd the re-check: the secret shows up in between.
        if (++calls === 2) await secrets.setSecret(OWNER, 'calendar', 'late', 'x')
        return real(o, m)
      },
    }
    const result = await new OrphanAccountSweep({
      calendarAccounts: calendar, mailConfigs: mail, mailStatuses: status, mailImported: imported, secrets: racing,
      calendarSecretModuleId: 'calendar', mailSecretModuleId: 'mail-import', logger: mock.logger, now: () => NOW,
    }).run()
    expect(result.calendarAccounts).toBe(0)
    expect((await calendar.listByOwner(OWNER)).map((a) => a.id).sort()).toEqual(['late', 'valid'])
  })

  it('logs the removal and goes on when clearing the import memory fails', async () => {
    await addMail('orphan', OLD, false)
    await addMail('valid', OLD, true)
    const result = await new OrphanAccountSweep({
      calendarAccounts: calendar, mailConfigs: mail, mailStatuses: status,
      mailImported: { clear: async () => { throw new Error('disk busy') } },
      secrets, calendarSecretModuleId: 'calendar', mailSecretModuleId: 'mail-import', logger: mock.logger, now: () => NOW,
    }).run()
    expect(result.mailAccounts).toBe(1)
    expect(mock.lines.some((l) => l.message.startsWith('Orphan account removed'))).toBe(true)
    expect(mock.lines.find((l) => l.level === 'warn' && l.message.includes('mport memory'))?.meta).toMatchObject({ reason: 'disk busy' })
  })

  it('skips an owner whose mail account file is broken JSON', async () => {
    await addMail('a', OLD, false)
    await writeFile(accountsFile('mail'), '{broken')
    const result = await sweep().run()
    expect(result.skippedOwners).toBe(1)
    expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ file: 'account file', state: 'corrupt' })
  })

  it('skips an owner whose account file parses but has the wrong shape, naming the reason', async () => {
    await secrets.setSecret(OWNER, 'calendar', 'a', 'x')
    await mkdir(join(dir, 'calendar', 'accounts'), { recursive: true })
    await writeFile(accountsFile('calendar'), '{"not":"a list"}')
    const result = await sweep().run()
    expect(result.secrets).toBe(0)
    expect(await secrets.listSecrets(OWNER, 'calendar')).toEqual(['a'])
    expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ reason: 'content rejected by validation' })
  })

  it('keeps the statuses when the status file is corrupt', async () => {
    await addMail('valid', OLD, true)
    await mkdir(join(dir, 'mail-import', 'status'), { recursive: true })
    await writeFile(join(dir, 'mail-import', 'status', `${OWNER}.json`), '{broken')
    const result = await sweep().run()
    expect(result.statuses).toBe(0)
    expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ file: 'status file', state: 'corrupt' })
    expect(await readFile(join(dir, 'mail-import', 'status', `${OWNER}.json`), 'utf-8')).toBe('{broken')
  })

  it.skipIf(!canChmod)('keeps the statuses when the status file cannot be read', async () => {
    await addMail('valid', OLD, true)
    await status.setStatus(OWNER, { configId: 'ghost' } as never)
    const file = join(dir, 'mail-import', 'status', `${OWNER}.json`)
    await chmod(file, 0o000)
    try {
      const result = await sweep().run()
      expect(result.statuses).toBe(0)
      expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ file: 'status file', state: 'unreadable' })
    } finally {
      await chmod(file, 0o600)
    }
  })

  it.skipIf(!canChmod)('keeps calendar accounts when the account file cannot be read (EACCES)', async () => {
    await addCalendar('a', OLD, true)
    await secrets.setSecret(OWNER, 'calendar', 'ghost', 'x')
    await chmod(accountsFile('calendar'), 0o000)
    try {
      const result = await sweep().run()
      expect(result.secrets).toBe(0)
      expect(result.skippedOwners).toBe(1)
      expect(mock.lines.find((l) => l.level === 'warn')?.meta).toMatchObject({ file: 'account file', state: 'unreadable' })
    } finally {
      await chmod(accountsFile('calendar'), 0o600)
    }
    expect(await secrets.listSecrets(OWNER, 'calendar')).toContain('ghost')
  })

  it.skipIf(!canChmod)('lists no owners, with a warning, when the account directory cannot be listed', async () => {
    await addCalendar('a', OLD, false)
    const accountsDir = join(dir, 'calendar', 'accounts')
    await chmod(accountsDir, 0o000)
    try {
      const warned = createMockLogger()
      expect(await new CalendarAccountStore(dir, warned.logger).listOwnerIds()).toEqual([])
      expect(warned.lines.find((l) => l.level === 'warn')?.message).toContain('could not be listed')
    } finally {
      await chmod(accountsDir, 0o700)
    }
  })

  it('does nothing on an empty data directory', async () => {
    expect(await sweep().run()).toEqual({ calendarAccounts: 0, mailAccounts: 0, secrets: 0, statuses: 0, skippedOwners: 0, guardedOwners: 0 })
  })

})
