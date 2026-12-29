// Mail-Import module barrel export

export type { MailImportConfig, MailImportResult, MailImportRunStatus, MailImportStatusMap } from './types.js'

export { MailImportConfigNotFoundError, MailImportConfigLimitExceededError, MailImportTargetVaultError, ImapConnectionError, MailCredentialMissingError, MailAuthExpiredError, MailOAuthError } from './errors.js'

export {
  mailImportSelectionSchema,
  createMailImportConfigSchema,
  updateMailImportConfigSchema,
  mailImportConfigIdParamSchema,
  mailListQuerySchema,
  mailMessageQuerySchema,
  mailAttachmentQuerySchema,
} from './validation.js'
export type { CreateMailImportConfigInput, UpdateMailImportConfigInput } from './validation.js'

export { MailImportConfigStore, MAX_CONFIGS_PER_OWNER } from './config-store.js'
export type { IMailImportConfigStore, CreateOAuthConfigInput } from './config-store.js'

export { MailImportStatusStore } from './status-store.js'
export type { IMailImportStatusStore } from './status-store.js'

export { ImapClient } from './imap-client.js'
export type { IImapClient, IImapConnection, ImapAccountConfig, ImapConnectionConfig, FetchedMessage, MailboxTreeNode, MailSummary, MailListOptions, MailListPage } from './imap-client.js'

export { convertMailToMarkdown } from './mail-to-markdown.js'
export type { ConvertedMail, ConvertedAttachment } from './mail-to-markdown.js'

export { MailNoteWriter } from './note-writer.js'
export type { IMailNoteWriter } from './note-writer.js'

export { MailImportEngine, MAIL_IMPORT_SECRET_MODULE_ID } from './import-engine.js'
export type { IMailImportEngine, MailImportRunOutcome, MailImportItemResult, ImportSelectionOptions } from './import-engine.js'

export { MailImportScheduler } from './mail-import-scheduler.js'

export { migrateMailImportToOwners } from './migrate-to-owner.js'
export type { MailImportMigrationDeps } from './migrate-to-owner.js'

export { MailImportOwnerData } from './owner-data.js'
export type { IMailImportOwnerData } from './owner-data.js'

export { MailCredentialResolver } from './credential-resolver.js'
export type { IMailCredentialResolver } from './credential-resolver.js'

export { parseMailDetail, extractMailAttachment } from './mail-reader.js'
export type { MailDetail, MailAttachmentInfo, MailAttachmentContent } from './mail-reader.js'

export { ImportedMessageStore, MAX_REMEMBERED_MESSAGES } from './imported-message-store.js'
export type { IImportedMessageStore } from './imported-message-store.js'

export { MailOAuthService, readIdTokenEmail } from './oauth/mail-oauth-service.js'
export type { IMailOAuthService } from './oauth/mail-oauth-service.js'
export { MailOAuthProviderStore } from './oauth/provider-settings-store.js'
export type { IMailOAuthProviderStore } from './oauth/provider-settings-store.js'
export { MailOAuthStateStore } from './oauth/oauth-state-store.js'
export { MAIL_OAUTH_PROVIDERS, MAIL_OAUTH_PROVIDER_DEFS, MAIL_OAUTH_CALLBACK_PATH, isMailOAuthProvider } from './oauth/providers.js'
export type { MailOAuthProvider } from './oauth/providers.js'
