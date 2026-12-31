// MailImportEngine — runs one IMAP poll cycle for one mail-import config:
// connect, list currently-unseen messages in the configured mailbox,
// convert + write each as a note, then mark it \Seen on the server. Dedup
// therefore lives on the IMAP server itself (the \Seen flag), not in local
// config state — a message only gets marked \Seen once it has been fully
// imported, so a failure mid-run leaves it unseen for the next run, and a
// message already imported is never fetched again.
//
// Each message is isolated: one failing message is logged and skipped
// rather than aborting the whole run, since there's no ordering dependency
// forcing sequential retry (unlike the old UID-watermark design).

import { KeyedMutex } from '../shared/async-mutex.js'
import type { ILogger } from '../logger/index.js'
import type { IMailCredentialResolver } from './credential-resolver.js'
import type { IMailImportConfigStore } from './config-store.js'
import type { IMailImportStatusStore } from './status-store.js'
import type { IImapClient } from './imap-client.js'
import type { IMailNoteWriter } from './note-writer.js'
import { convertMailToMarkdown } from './mail-to-markdown.js'
import { MailImportConfigNotFoundError, MailImportTargetVaultError } from './errors.js'
import type { IImportedMessageStore } from './imported-message-store.js'
import type { MailImportResult } from './types.js'

export const MAIL_IMPORT_SECRET_MODULE_ID = 'mail-import'
const MAX_ERROR_SAMPLES = 5

export interface MailImportRunOutcome {
  result: MailImportResult
  error?: string
  /** Unread messages found in the mailbox this run (before any per-message failures). */
  foundCount: number
  importedCount: number
}

export interface MailImportItemResult {
  uid: number
  status: 'imported' | 'duplicate' | 'error'
  /** Vault path of the written note (status `imported`). */
  notePath?: string
  error?: string
}

export interface ImportSelectionOptions {
  /** Also set \\Seen on the server after a successful import. */
  markSeen: boolean
  /** Import even when the Message-ID was imported before. */
  force: boolean
}

export interface IMailImportEngine {
  runOne(ownerId: string, configId: string): Promise<MailImportRunOutcome>
  /** Imports the given messages of one folder (a click-import from the mail view). */
  importMessages(ownerId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions): Promise<MailImportItemResult[]>
}

export class MailImportEngine implements IMailImportEngine {
  private readonly locks = new KeyedMutex()

  constructor(
    private readonly configStore: IMailImportConfigStore,
    private readonly statusStore: IMailImportStatusStore,
    private readonly credentials: IMailCredentialResolver,
    private readonly imapClient: IImapClient,
    private readonly noteWriter: IMailNoteWriter,
    private readonly logger: ILogger,
    private readonly importedStore?: IImportedMessageStore,
    /** True while `vaultId` still belongs to `ownerId`; without it every target vault is accepted (tests). */
    private readonly ownsVault?: (ownerId: string, vaultId: string) => boolean,
  ) {}

  /** An account may only write into a vault of its owner; a transferred or deleted vault stops the import. */
  private assertTargetVault(ownerId: string, vaultId: string): void {
    if (this.ownsVault && !this.ownsVault(ownerId, vaultId)) throw new MailImportTargetVaultError(vaultId)
  }

  /** Serialized per config so a manual trigger can't overlap a scheduled run for the same account. */
  async runOne(ownerId: string, configId: string): Promise<MailImportRunOutcome> {
    return this.locks.runExclusive(configId, () => this.runOneUnlocked(ownerId, configId))
  }

  async importMessages(
    ownerId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions,
  ): Promise<MailImportItemResult[]> {
    return this.locks.runExclusive(configId, () => this.importMessagesUnlocked(ownerId, configId, folder, uids, options))
  }

  private async importMessagesUnlocked(
    ownerId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions,
  ): Promise<MailImportItemResult[]> {
    const config = await this.configStore.get(ownerId, configId)
    if (!config) {
      throw new MailImportConfigNotFoundError(ownerId, configId)
    }
    this.assertTargetVault(ownerId, config.vaultId)
    const account = await this.credentials.resolve(ownerId, config)

    const known = options.force || !this.importedStore ? new Set<string>() : await this.importedStore.getAll(ownerId, configId)
    const results: MailImportItemResult[] = []
    const newIds: string[] = []

    const connection = await this.imapClient.connect({ ...account, mailbox: folder })
    try {
      for (const uid of uids) {
        try {
          const source = await connection.fetchMessage(uid)
          const mail = await convertMailToMarkdown(source)
          if (mail.messageId && known.has(mail.messageId)) {
            results.push({ uid, status: 'duplicate' })
            continue
          }
          const notePath = await this.noteWriter.writeMail(config.vaultId, config.targetFolder, mail)
          // Remember before the optional flag change: the note exists either way. Also for
          // the rest of this batch, so two selected copies of one mail yield one note.
          if (mail.messageId) {
            known.add(mail.messageId)
            newIds.push(mail.messageId)
          }
          if (options.markSeen) await connection.markAsRead(uid)
          results.push({ uid, status: 'imported', notePath })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          this.logger.error('Mail click-import failed for one message', { ownerId, configId, uid, message })
          results.push({ uid, status: 'error', error: message })
        }
      }
    } finally {
      // Remember what was written even when closing the connection fails.
      try {
        await this.importedStore?.addMany(ownerId, configId, newIds)
      } finally {
        await connection.close().catch(() => { /* the notes are written; a dead connection changes nothing */ })
      }
    }
    return results
  }

  private async runOneUnlocked(ownerId: string, configId: string): Promise<MailImportRunOutcome> {
    const config = await this.configStore.get(ownerId, configId)
    if (!config) {
      throw new MailImportConfigNotFoundError(ownerId, configId)
    }

    let importedCount = 0
    let foundCount = 0
    const failures: string[] = []

    try {
      this.assertTargetVault(ownerId, config.vaultId)
      const account = await this.credentials.resolve(ownerId, config)
      const connection = await this.imapClient.connect({ ...account, mailbox: config.mailbox })

      const known = this.importedStore ? await this.importedStore.getAll(ownerId, configId) : new Set<string>()
      const newIds: string[] = []
      try {
        const uids = await connection.listUnseenUids()
        foundCount = uids.length

        for (const uid of uids) {
          try {
            const source = await connection.fetchMessage(uid)
            const mail = await convertMailToMarkdown(source)
            if (mail.messageId && known.has(mail.messageId)) {
              // Already imported by a click (which leaves the mail unseen unless asked
              // otherwise): do not write a second note, just stop it from coming back.
              await connection.markAsRead(uid)
              continue
            }
            await this.noteWriter.writeMail(config.vaultId, config.targetFolder, mail)
            if (mail.messageId) {
              known.add(mail.messageId)
              newIds.push(mail.messageId)
            }
            // Mark read only after the note (and any attachments) are safely
            // written — a crash before this point leaves the message unseen,
            // so it's retried rather than lost.
            await connection.markAsRead(uid)
            importedCount++
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            this.logger.error('Mail-import failed for one message, leaving it unseen for retry', {
              ownerId, configId, uid, message,
            })
            failures.push(`UID ${uid}: ${message}`)
          }
        }
      } finally {
        try {
          await this.importedStore?.addMany(ownerId, configId, newIds)
        } finally {
          // The notes are written; a connection that will not close cleanly must not turn the run into an error.
          await connection.close().catch((closeError: unknown) => {
            this.logger.warn('Mail-import: closing the IMAP connection failed', { ownerId, configId, reason: closeError instanceof Error ? closeError.message : String(closeError) })
          })
        }
      }

      if (failures.length > 0) {
        const sample = failures.slice(0, MAX_ERROR_SAMPLES).join('; ')
        const suffix = failures.length > MAX_ERROR_SAMPLES ? ` (+${failures.length - MAX_ERROR_SAMPLES} more)` : ''
        return this.finish(ownerId, configId, { result: 'error', importedCount, foundCount, error: `${failures.length} of ${failures.length + importedCount} message(s) failed: ${sample}${suffix}` })
      }

      this.logger.info('Mail-import run succeeded', { ownerId, configId, importedCount, foundCount })
      return this.finish(ownerId, configId, { result: 'success', importedCount, foundCount })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Mail-import run failed', { ownerId, configId, message, importedCount, foundCount })
      return this.finish(ownerId, configId, { result: 'error', error: message, importedCount, foundCount })
    }
  }

  private async finish(ownerId: string, configId: string, outcome: MailImportRunOutcome): Promise<MailImportRunOutcome> {
    await this.statusStore.setStatus(ownerId, {
      configId,
      lastRunAt: new Date().toISOString(),
      lastResult: outcome.result,
      lastError: outcome.error ?? null,
      lastFoundCount: outcome.foundCount,
      lastImportedCount: outcome.importedCount,
    })
    return outcome
  }
}
