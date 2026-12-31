// MailNoteWriter — writes one converted mail as a Markdown note (+ attachments)
// into a vault. Mirrors the atomic temp-file-then-rename pattern of
// ../api/uploadRoutes.ts.

import fs from 'node:fs/promises'
import crypto from 'node:crypto'
import type { ILogger } from '../logger/index.js'
import type { IVaultManager } from '../vault/index.js'
import { validateFilePath } from '../vault/index.js'
import { generateUniqueFilename } from '../business/unique-filename.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { ConvertedMail } from './mail-to-markdown.js'

/** Synthetic actor identity used for realtime events published by the background import job (no browser session is involved). */
const MAIL_IMPORT_ACTOR = { userId: 'system:mail-import', username: 'Mail-Import' }

/** Combining diacritical marks (U+0300-U+036F) left behind by NFKD decomposition. */
const COMBINING_DIACRITICS_RE = /[̀-ͯ]/g
const FILESYSTEM_UNSAFE_CHARS_RE = /[/\\:*?"<>|]/g

function slugifySubject(subject: string): string {
  const slug = subject
    .normalize('NFKD')
    .replace(COMBINING_DIACRITICS_RE, '')
    .replace(FILESYSTEM_UNSAFE_CHARS_RE, '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80)
  return slug.length > 0 ? slug : 'Mail'
}

function formatDateForFilename(date: Date): string {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  const hh = String(date.getHours()).padStart(2, '0')
  const min = String(date.getMinutes()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd} ${hh}${min}`
}

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_ATTACHMENT_NAME = 200

/**
 * Attachment names come from the sender. A path separator, `..` or a control character would
 * make the write fail (or leave the attachment folder), and the mail would then fail on every
 * poll. Keep the plain name; a leading dot would hide the file, Windows rejects trailing dots,
 * spaces and device names (CON, NUL, ...), bidi controls fake the extension in a file list.
 * A too long name is shortened in the stem so the extension survives.
 */
export function safeAttachmentName(filename: string): string {
  const base = filename.split(/[/\\]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  let name = base.replace(/[\u0000-\u001f\u007f:*?"<>|\u202a-\u202e\u2066-\u2069]/g, '_').trim().replace(/^\.+/, '').replace(/[. ]+$/, '')
  if (name.length > MAX_ATTACHMENT_NAME) {
    const dot = name.lastIndexOf('.')
    const ext = dot > 0 && name.length - dot <= 20 ? name.slice(dot) : ''
    name = name.slice(0, MAX_ATTACHMENT_NAME - ext.length) + ext
  }
  if (name === '') return 'attachment'
  const stem = name.includes('.') ? name.slice(0, name.indexOf('.')) : name
  return WINDOWS_RESERVED_RE.test(stem) ? `_${name}` : name
}

async function writeFileAtomic(absolutePath: string, content: string | Buffer): Promise<void> {
  const tmpPath = `${absolutePath}.${crypto.randomBytes(8).toString('hex')}.tmp`
  await fs.writeFile(tmpPath, content)
  await fs.rename(tmpPath, absolutePath)
}

export interface IMailNoteWriter {
  /** Writes one mail into `targetFolder` of the vault. Returns the note's vault-relative path. */
  writeMail(vaultId: string, targetFolder: string, mail: ConvertedMail): Promise<string>
}

/**
 * Fire-and-forget timeline recorder for an imported mail note, injected only
 * when the `activity-timeline` feature is enabled. Same optional-hook shape as
 * the MCP/trashRoutes recorders — a failure never fails the import.
 */
export type RecordMailActivityHook = (vaultId: string, notePath: string) => void

/**
 * Link-index notification for an imported mail note, injected always (not
 * feature-gated): keeping the index in step with a second write path is a
 * correctness fix independent of the timeline (L1 — imported mails were
 * previously invisible to the graph).
 */
export type MailLinkIndexHook = (vaultId: string, notePath: string, content: string) => void

export class MailNoteWriter implements IMailNoteWriter {
  constructor(
    private readonly vaultManager: IVaultManager,
    private readonly logger: ILogger,
    private readonly eventBus?: IEventBus,
    private readonly accessControl?: IVaultAccessControl,
    private readonly recordActivity?: RecordMailActivityHook,
    private readonly linkIndexHook?: MailLinkIndexHook,
  ) {}

  async writeMail(vaultId: string, targetFolder: string, mail: ConvertedMail): Promise<string> {
    const vault = this.vaultManager.getVault(vaultId)
    if (!vault) {
      throw new Error(`Vault not found: ${vaultId}`)
    }

    const targetDirAbsolute = targetFolder ? validateFilePath(vault.info.path, targetFolder) : vault.info.path
    await fs.mkdir(targetDirAbsolute, { recursive: true })

    let existingNoteNames: string[] = []
    try {
      existingNoteNames = await fs.readdir(targetDirAbsolute)
    } catch {
      // Directory was just created — no conflicts possible
    }

    const desiredNoteName = `${formatDateForFilename(mail.date)} ${slugifySubject(mail.subject)}.md`
    const noteName = this.resolveUniqueName(desiredNoteName, existingNoteNames, vaultId, targetFolder || '/')
    const noteRelativePath = targetFolder ? `${targetFolder}/${noteName}` : noteName
    const noteAbsolutePath = validateFilePath(vault.info.path, noteRelativePath)

    let noteMarkdown = mail.markdown
    if (mail.attachments.length > 0) {
      const noteBaseName = noteName.slice(0, -'.md'.length)
      const embedLinks = await this.writeAttachments(vaultId, vault.info.path, targetFolder, noteBaseName, mail)
      noteMarkdown += `\n\n${embedLinks.join('\n')}\n`
    }

    await writeFileAtomic(noteAbsolutePath, noteMarkdown)

    this.logger.info('Mail imported as note', {
      vaultId, notePath: noteRelativePath, attachments: mail.attachments.length,
    })

    // The note exists now. A failing side effect must not fail the import: the caller would
    // not remember the Message-ID and the next run would write the same mail a second time.
    // Keep the link index in step with this (second) write path (L1). Markdown only.
    this.runSideEffect('link index', vaultId, noteRelativePath, () => {
      if (noteRelativePath.endsWith('.md')) this.linkIndexHook?.(vaultId, noteRelativePath, noteMarkdown)
    })
    // Record the import as a note.created timeline event (no-op unless activity-timeline is on).
    this.runSideEffect('activity', vaultId, noteRelativePath, () => this.recordActivity?.(vaultId, noteRelativePath))
    try {
      await this.publishVaultChange(vaultId, noteRelativePath)
    } catch (error) {
      this.logSideEffectFailure('vault:change', vaultId, noteRelativePath, error)
    }

    return noteRelativePath
  }

  private runSideEffect(what: string, vaultId: string, notePath: string, fn: () => void | Promise<void>): void {
    try {
      // A hook may be async (fire-and-forget): a rejected promise must not become an unhandled rejection.
      const result: unknown = fn()
      if (result instanceof Promise) {
        result.catch((error: unknown) => this.logSideEffectFailure(what, vaultId, notePath, error))
      }
    } catch (error) {
      this.logSideEffectFailure(what, vaultId, notePath, error)
    }
  }

  private logSideEffectFailure(what: string, vaultId: string, notePath: string, error: unknown): void {
    this.logger.warn('Mail-import: note written, but a follow-up step failed', {
      vaultId, notePath, step: what, reason: error instanceof Error ? error.message : String(error),
    })
  }

  /**
   * Publishes a vault:change event so open sessions refresh their file tree.
   * Unlike API-triggered changes, there's no browser session to exclude —
   * every user with access to the vault should be notified.
   */
  private async publishVaultChange(vaultId: string, filePath: string): Promise<void> {
    if (!this.eventBus) return

    const target = this.accessControl
      ? { kind: 'users' as const, userIds: await this.accessControl.getUsersWithAccess(vaultId) }
      : { kind: 'broadcast' as const }

    this.eventBus.publish({
      type: 'vault:change',
      payload: { vaultId, action: 'saved', path: filePath, ...MAIL_IMPORT_ACTOR },
      target,
    })
  }

  /** Writes attachments into a subfolder named after the mail's own note (`<targetFolder>/<noteBaseName>/`), keeping each mail's attachments separate, and returns their Obsidian-style embed links. */
  private async writeAttachments(vaultId: string, vaultPath: string, targetFolder: string, noteBaseName: string, mail: ConvertedMail): Promise<string[]> {
    const attachmentsRelativeDir = targetFolder ? `${targetFolder}/${noteBaseName}` : noteBaseName
    const attachmentsAbsoluteDir = validateFilePath(vaultPath, attachmentsRelativeDir)
    await fs.mkdir(attachmentsAbsoluteDir, { recursive: true })

    let existingNames: string[] = []
    try {
      existingNames = await fs.readdir(attachmentsAbsoluteDir)
    } catch {
      // Directory was just created — no conflicts possible
    }

    const embedLinks: string[] = []
    for (const attachment of mail.attachments) {
      const uniqueName = this.resolveUniqueName(safeAttachmentName(attachment.filename), existingNames, vaultId, attachmentsRelativeDir)
      existingNames.push(uniqueName)

      const attachmentAbsolutePath = validateFilePath(vaultPath, `${attachmentsRelativeDir}/${uniqueName}`)
      await writeFileAtomic(attachmentAbsolutePath, attachment.content)

      embedLinks.push(`![[${uniqueName}]]`)
    }

    return embedLinks
  }

  /**
   * Resolves a filename collision the same way uploads do (append `-1`,
   * `-2`, ... rather than overwrite), but also logs it: silent renames make
   * it look like content went missing when in fact a same-named file
   * already existed and a sibling was created instead.
   */
  private resolveUniqueName(desiredName: string, existingNames: string[], vaultId: string, location: string): string {
    const uniqueName = generateUniqueFilename(desiredName, existingNames)
    if (uniqueName !== desiredName) {
      this.logger.warn('Mail-import: filename collision, writing under a new name instead of overwriting', {
        vaultId, location, desiredName, writtenAs: uniqueName,
      })
    }
    return uniqueName
  }
}
