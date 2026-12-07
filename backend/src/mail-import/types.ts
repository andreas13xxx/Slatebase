// Mail-Import Types

export interface MailImportConfig {
  id: string
  vaultId: string
  name: string
  host: string
  port: number
  secure: boolean
  username: string
  /** IMAP folder to poll, e.g. "INBOX". */
  mailbox: string
  /** Vault-relative folder notes are written into. Empty string = vault root. */
  targetFolder: string
  intervalMinutes: number
  enabled: boolean
  /** How the account signs in. Absent = password (accounts created before OAuth existed). */
  authKind?: 'password' | 'oauth'
  /** Set for OAuth accounts: which provider issued the sign-in. */
  provider?: 'google' | 'microsoft'
  /** True once the provider refused the stored sign-in; the user has to sign in again. */
  needsReauth?: boolean
  createdAt: string
  updatedAt: string
}

export type MailImportResult = 'success' | 'error'

export interface MailImportRunStatus {
  configId: string
  lastRunAt: string | null
  lastResult: MailImportResult | null
  lastError: string | null
  /** Unread messages found in the mailbox on the last run (before any per-message failures). */
  lastFoundCount: number
  lastImportedCount: number
}

export type MailImportStatusMap = Record<string, MailImportRunStatus>
