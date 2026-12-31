import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MailNoteWriter, safeAttachmentName } from './note-writer.js'
import { VaultManager } from '../vault/index.js'
import type { ConvertedMail } from './mail-to-markdown.js'

function createMockLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as import('../logger/index.js').ILogger
}

const MAIL_DATE = new Date('2026-01-05T10:30:00.000Z')

/** Mirrors note-writer's own local-time filename formatting, so the expected
 * filename in each test is independent of the machine's timezone. */
function expectedDatePrefix(date: Date): string {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}${min}`
}

function makeMail(overrides: Partial<ConvertedMail> = {}): ConvertedMail {
  return {
    markdown: '---\nsubject: "Test"\n---\nHello\n',
    attachments: [],
    subject: 'Test',
    date: MAIL_DATE,
    messageId: '<test@example.invalid>',
    ...overrides,
  }
}

describe('MailNoteWriter', () => {
  let vaultPath: string
  let vaultManager: VaultManager
  let writer: MailNoteWriter
  let logger: ReturnType<typeof createMockLogger>

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'mail-note-writer-vault-'))
    vaultManager = new VaultManager(createMockLogger())
    vaultManager.addVault({
      info: { id: 'vault-1', name: 'Vault', path: vaultPath, status: 'loaded' },
    })
    logger = createMockLogger()
    writer = new MailNoteWriter(vaultManager, logger)
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('writes a note into the target folder, creating it if needed', async () => {
    const relativePath = await writer.writeMail('vault-1', 'Mail', makeMail())
    expect(relativePath).toBe(`Mail/${expectedDatePrefix(MAIL_DATE)} Test.md`)

    const content = await readFile(join(vaultPath, relativePath), 'utf-8')
    expect(content).toContain('Hello')
  })

  it('writes to the vault root when targetFolder is empty', async () => {
    const relativePath = await writer.writeMail('vault-1', '', makeMail())
    expect(relativePath).toBe(`${expectedDatePrefix(MAIL_DATE)} Test.md`)
  })

  it('de-duplicates note filenames on repeated imports with the same subject/date, and logs the collision', async () => {
    const first = await writer.writeMail('vault-1', 'Mail', makeMail())
    const second = await writer.writeMail('vault-1', 'Mail', makeMail())
    expect(first).not.toBe(second)
    expect(second).toBe(`Mail/${expectedDatePrefix(MAIL_DATE)} Test-1.md`)

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('filename collision'),
      expect.objectContaining({
        vaultId: 'vault-1',
        desiredName: `${expectedDatePrefix(MAIL_DATE)} Test.md`,
        writtenAs: `${expectedDatePrefix(MAIL_DATE)} Test-1.md`,
      }),
    )
  })

  it("writes attachments into a subfolder named after the mail's note and embeds them as wikilinks", async () => {
    const mail = makeMail({
      attachments: [{ filename: 'invoice.pdf', content: Buffer.from('pdf-bytes'), contentType: 'application/pdf' }],
    })
    const relativePath = await writer.writeMail('vault-1', 'Mail', mail)

    const note = await readFile(join(vaultPath, relativePath), 'utf-8')
    expect(note).toContain('![[invoice.pdf]]')

    const noteBaseName = `${expectedDatePrefix(MAIL_DATE)} Test`
    const attachmentContent = await readFile(join(vaultPath, 'Mail', noteBaseName, 'invoice.pdf'), 'utf-8')
    expect(attachmentContent).toBe('pdf-bytes')
  })

  it("keeps each mail's attachments in its own subfolder, separate from other mails", async () => {
    const mail = makeMail({
      attachments: [{ filename: 'invoice.pdf', content: Buffer.from('first'), contentType: 'application/pdf' }],
    })
    await writer.writeMail('vault-1', 'Mail', mail)
    vi.mocked(logger.warn).mockClear()
    const secondRelativePath = await writer.writeMail('vault-1', 'Mail', {
      ...mail,
      attachments: [{ filename: 'invoice.pdf', content: Buffer.from('second'), contentType: 'application/pdf' }],
    })

    const firstNoteBaseName = `${expectedDatePrefix(MAIL_DATE)} Test`
    const secondNoteBaseName = `${expectedDatePrefix(MAIL_DATE)} Test-1`
    expect(secondRelativePath).toBe(`Mail/${secondNoteBaseName}.md`)

    const firstAttachmentContent = await readFile(join(vaultPath, 'Mail', firstNoteBaseName, 'invoice.pdf'), 'utf-8')
    const secondAttachmentContent = await readFile(join(vaultPath, 'Mail', secondNoteBaseName, 'invoice.pdf'), 'utf-8')
    expect(firstAttachmentContent).toBe('first')
    expect(secondAttachmentContent).toBe('second')

    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('filename collision'),
      expect.objectContaining({ desiredName: 'invoice.pdf' }),
    )
  })

  it('de-duplicates attachment filenames within the same mail, and logs the collision', async () => {
    const mail = makeMail({
      attachments: [
        { filename: 'invoice.pdf', content: Buffer.from('first'), contentType: 'application/pdf' },
        { filename: 'invoice.pdf', content: Buffer.from('second'), contentType: 'application/pdf' },
      ],
    })
    await writer.writeMail('vault-1', 'Mail', mail)

    const noteBaseName = `${expectedDatePrefix(MAIL_DATE)} Test`
    const files = await readdir(join(vaultPath, 'Mail', noteBaseName))
    expect(files.sort()).toEqual(['invoice-1.pdf', 'invoice.pdf'])

    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('filename collision'),
      expect.objectContaining({ vaultId: 'vault-1', desiredName: 'invoice.pdf', writtenAs: 'invoice-1.pdf' }),
    )
  })

  it('sanitizes filesystem-unsafe characters in the subject', async () => {
    const mail = makeMail({ subject: 'Re: Invoice/Order #42 "urgent"' })
    const relativePath = await writer.writeMail('vault-1', '', mail)
    expect(relativePath).toBe(`${expectedDatePrefix(MAIL_DATE)} Re InvoiceOrder #42 urgent.md`)
  })
})

describe('MailNoteWriter — activity + link-index hooks (L1)', () => {
  let vaultPath: string
  let vaultManager: VaultManager

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'mail-note-writer-hooks-'))
    vaultManager = new VaultManager(createMockLogger())
    vaultManager.addVault({ info: { id: 'vault-1', name: 'Vault', path: vaultPath, status: 'loaded' } })
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('fires recordActivity and linkIndexHook once for a .md import', async () => {
    const recordActivity = vi.fn()
    const linkIndexHook = vi.fn()
    const writer = new MailNoteWriter(vaultManager, createMockLogger(), undefined, undefined, recordActivity, linkIndexHook)

    const relativePath = await writer.writeMail('vault-1', 'Mail', makeMail())

    expect(recordActivity).toHaveBeenCalledTimes(1)
    expect(recordActivity).toHaveBeenCalledWith('vault-1', relativePath)
    expect(linkIndexHook).toHaveBeenCalledTimes(1)
    expect(linkIndexHook).toHaveBeenCalledWith('vault-1', relativePath, expect.stringContaining('Hello'))
  })

  it('works when the hooks are not provided (both optional)', async () => {
    const writer = new MailNoteWriter(vaultManager, createMockLogger())
    await expect(writer.writeMail('vault-1', 'Mail', makeMail())).resolves.toBeDefined()
  })
  it('still returns the path when the link index, activity or vault:change step throws', async () => {
    const eventBus = { publish: vi.fn(() => { throw new Error('bus down') }) } as unknown as import('../realtime/types.js').IEventBus
    const throwing = () => { throw new Error('hook failed') }
    const logger = createMockLogger()
    const failing = new MailNoteWriter(vaultManager, logger, eventBus, undefined, throwing, throwing)

    const relativePath = await failing.writeMail('vault-1', 'Mail', makeMail())

    expect(relativePath).toContain('Test.md')
    // The failures are named in the log, not swallowed silently.
    expect(logger.warn).toHaveBeenCalledWith(
      'Mail-import: note written, but a follow-up step failed',
      expect.objectContaining({ step: 'link index', reason: 'hook failed' }),
    )
    expect(logger.warn).toHaveBeenCalledWith(
      'Mail-import: note written, but a follow-up step failed',
      expect.objectContaining({ step: 'activity', reason: 'hook failed' }),
    )
    expect(logger.warn).toHaveBeenCalledWith(
      'Mail-import: note written, but a follow-up step failed',
      expect.objectContaining({ step: 'vault:change', reason: 'bus down' }),
    )
  })

  it('keeps an attachment whose name carries a path or control characters inside the attachment folder', async () => {
    const mail = makeMail({
      attachments: [
        { filename: '../../evil.txt', content: Buffer.from('a'), contentType: 'text/plain' },
        { filename: 'sub/dir/report.pdf', content: Buffer.from('b'), contentType: 'application/pdf' },
        { filename: '..', content: Buffer.from('c'), contentType: 'text/plain' },
      ],
    })
    const writer = new MailNoteWriter(vaultManager, createMockLogger())
    const relativePath = await writer.writeMail('vault-1', 'Mail', mail)
    const folder = join(vaultPath, relativePath.slice(0, -'.md'.length))
    expect((await readdir(folder)).sort()).toEqual(['attachment', 'evil.txt', 'report.pdf'])
    expect(safeAttachmentName('a\u0000b:c.txt')).toBe('a_b_c.txt')
  })

  it('logs a rejected promise from an async activity hook instead of leaving it unhandled', async () => {
    const logger = createMockLogger()
    const asyncHook = (async () => { throw new Error('store full') }) as unknown as () => void
    const w = new MailNoteWriter(vaultManager, logger, undefined, undefined, asyncHook)
    await w.writeMail('vault-1', 'Mail', makeMail())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(logger.warn).toHaveBeenCalledWith(
      'Mail-import: note written, but a follow-up step failed',
      expect.objectContaining({ step: 'activity', reason: 'store full' }),
    )
  })

  it('makes attachment names safe for Windows and keeps the extension of long names', () => {
    expect(safeAttachmentName('report.')).toBe('report')
    expect(safeAttachmentName('name . ')).toBe('name')
    expect(safeAttachmentName('CON')).toBe('_CON')
    expect(safeAttachmentName('nul.txt')).toBe('_nul.txt')
    expect(safeAttachmentName('console.txt')).toBe('console.txt')
    expect(safeAttachmentName('invoice\u202Egnp.exe')).toBe('invoice_gnp.exe')
    const long = `${'a'.repeat(300)}.pdf`
    const shortened = safeAttachmentName(long)
    expect(shortened).toHaveLength(200)
    expect(shortened.endsWith('.pdf')).toBe(true)
  })
})
