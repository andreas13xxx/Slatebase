// Mail-Import Errors

export class MailImportConfigNotFoundError extends Error {
  public readonly code = 'MAIL_IMPORT_CONFIG_NOT_FOUND'

  constructor(ownerId: string, configId: string) {
    super(`Mail-import config "${configId}" not found for user "${ownerId}"`)
    this.name = 'MailImportConfigNotFoundError'
  }
}

export class MailImportConfigLimitExceededError extends Error {
  public readonly code = 'MAIL_IMPORT_CONFIG_LIMIT_EXCEEDED'

  constructor(ownerId: string, max: number) {
    super(`User "${ownerId}" has reached the maximum of ${max} mail-import configs`)
    this.name = 'MailImportConfigLimitExceededError'
  }
}

/** Thrown when connecting to or authenticating against the IMAP server fails. */
export class ImapConnectionError extends Error {
  public readonly code = 'IMAP_CONNECTION_FAILED'

  constructor(message: string) {
    super(message)
    this.name = 'ImapConnectionError'
  }
}

/** Thrown when an account has no stored credential. */
export class MailCredentialMissingError extends Error {
  public readonly code = 'NO_CREDENTIAL'

  constructor() {
    super('No password stored for this account')
    this.name = 'MailCredentialMissingError'
  }
}

/** The provider refused the stored refresh token: the user has to sign in again. */
export class MailAuthExpiredError extends Error {
  public readonly code = 'MAIL_REAUTH_REQUIRED'

  constructor() {
    super('Sign-in expired, please sign in again')
    this.name = 'MailAuthExpiredError'
  }
}

/** A mail OAuth step failed for a reason the user can act on. */
export class MailOAuthError extends Error {
  constructor(
    public readonly code: 'MAIL_OAUTH_NOT_CONFIGURED' | 'MAIL_OAUTH_STATE_INVALID' | 'MAIL_OAUTH_FAILED' | 'MAIL_OAUTH_DUPLICATE' | 'MAIL_OAUTH_ACCOUNT_MISMATCH',
    message: string,
  ) {
    super(message)
    this.name = 'MailOAuthError'
  }
}

/** Thrown when an account's target vault is gone or no longer belongs to the account's owner. */
export class MailImportTargetVaultError extends Error {
  public readonly code = 'MAIL_IMPORT_TARGET_VAULT_INVALID'

  constructor(vaultId: string) {
    super(`The target vault "${vaultId}" no longer exists or no longer belongs to you`)
    this.name = 'MailImportTargetVaultError'
  }
}
