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
import { MailImportConfigNotFoundError } from './errors.js'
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
  runOne(vaultId: string, configId: string): Promise<MailImportRunOutcome>
  /** Imports the given messages of one folder (a click-import from the mail view). */
  importMessages(vaultId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions): Promise<MailImportItemResult[]>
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
  ) {}

  /** Serialized per config so a manual trigger can't overlap a scheduled run for the same account. */
  async runOne(vaultId: string, configId: string): Promise<MailImportRunOutcome> {
    return this.locks.runExclusive(configId, () => this.runOneUnlocked(vaultId, configId))
  }

  async importMessages(
    vaultId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions,
  ): Promise<MailImportItemResult[]> {
    return this.locks.runExclusive(configId, () => this.importMessagesUnlocked(vaultId, configId, folder, uids, options))
  }

  private async importMessagesUnlocked(
    vaultId: string, configId: string, folder: string, uids: number[], options: ImportSelectionOptions,
  ): Promise<MailImportItemResult[]> {
    const config = await this.configStore.get(vaultId, configId)
    if (!config) {
      throw new MailImportConfigNotFoundError(vaultId, configId)
    }
    const account = await this.credentials.resolve(vaultId, config)

    const known = options.force || !this.importedStore ? new Set<string>() : await this.importedStore.getAll(vaultId, configId)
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
          const notePath = await this.noteWriter.writeMail(vaultId, config.targetFolder, mail)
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
          this.logger.error('Mail click-import failed for one message', { vaultId, configId, uid, message })
          results.push({ uid, status: 'error', error: message })
        }
      }
    } finally {
      // Remember what was written even when closing the connection fails.
      try {
        await this.importedStore?.addMany(vaultId, configId, newIds)
      } finally {
        await connection.close().catch(() => { /* the notes are written; a dead connection changes nothing */ })
      }
    }
    return results
  }

  private async runOneUnlocked(vaultId: string, configId: string): Promise<MailImportRunOutcome> {
    const config = await this.configStore.get(vaultId, configId)
    if (!config) {
      throw new MailImportConfigNotFoundError(vaultId, configId)
    }

    let importedCount = 0
    let foundCount = 0
    const failures: string[] = []

    try {
      const account = await this.credentials.resolve(vaultId, config)
      const connection = await this.imapClient.connect({ ...account, mailbox: config.mailbox })

      const known = this.importedStore ? await this.importedStore.getAll(vaultId, configId) : new Set<string>()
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
            await this.noteWriter.writeMail(vaultId, config.targetFolder, mail)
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
              vaultId, configId, uid, message,
            })
            failures.push(`UID ${uid}: ${message}`)
          }
        }
      } finally {
        try {
          await this.importedStore?.addMany(vaultId, configId, newIds)
        } finally {
          await connection.close()
        }
      }

      if (failures.length > 0) {
        const sample = failures.slice(0, MAX_ERROR_SAMPLES).join('; ')
        const suffix = failures.length > MAX_ERROR_SAMPLES ? ` (+${failures.length - MAX_ERROR_SAMPLES} more)` : ''
        return this.finish(vaultId, configId, { result: 'error', importedCount, foundCount, error: `${failures.length} of ${failures.length + importedCount} message(s) failed: ${sample}${suffix}` })
      }

      this.logger.info('Mail-import run succeeded', { vaultId, configId, importedCount, foundCount })
      return this.finish(vaultId, configId, { result: 'success', importedCount, foundCount })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Mail-import run failed', { vaultId, configId, message, importedCount, foundCount })
      return this.finish(vaultId, configId, { result: 'error', error: message, importedCount, foundCount })
    }
  }

  private async finish(vaultId: string, configId: string, outcome: MailImportRunOutcome): Promise<MailImportRunOutcome> {
    await this.statusStore.setStatus(vaultId, {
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
