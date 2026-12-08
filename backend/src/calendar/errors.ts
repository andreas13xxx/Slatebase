// Calendar errors

export class CalendarAccountNotFoundError extends Error {
  public readonly code = 'CALENDAR_ACCOUNT_NOT_FOUND'

  constructor(vaultId: string, accountId: string) {
    super(`Calendar account "${accountId}" not found for vault "${vaultId}"`)
    this.name = 'CalendarAccountNotFoundError'
  }
}

export class CalendarAccountLimitError extends Error {
  public readonly code = 'CALENDAR_ACCOUNT_LIMIT_EXCEEDED'

  constructor(vaultId: string, max: number) {
    super(`Vault "${vaultId}" has reached the maximum of ${max} calendar accounts`)
    this.name = 'CalendarAccountLimitError'
  }
}

/** The provider refused the stored refresh token: the owner has to sign in again. */
export class CalendarAuthExpiredError extends Error {
  public readonly code = 'CALENDAR_REAUTH_REQUIRED'

  constructor() {
    super('Sign-in expired, please sign in again')
    this.name = 'CalendarAuthExpiredError'
  }
}

/** The provider could not be read. `message` states the concrete reason. */
export class CalendarProviderError extends Error {
  public readonly code = 'CALENDAR_PROVIDER_FAILED'

  constructor(message: string) {
    super(message)
    this.name = 'CalendarProviderError'
  }
}

/** The requested time window is invalid or too large. */
export class CalendarRangeError extends Error {
  public readonly code = 'CALENDAR_RANGE_INVALID'

  constructor(message: string) {
    super(message)
    this.name = 'CalendarRangeError'
  }
}

/** A calendar OAuth step failed for a reason the user can act on. */
export class CalendarOAuthError extends Error {
  constructor(
    public readonly code: 'CALENDAR_OAUTH_NOT_CONFIGURED' | 'CALENDAR_OAUTH_STATE_INVALID' | 'CALENDAR_OAUTH_FAILED' | 'CALENDAR_OAUTH_DUPLICATE' | 'CALENDAR_OAUTH_ACCOUNT_MISMATCH',
    message: string,
  ) {
    super(message)
    this.name = 'CalendarOAuthError'
  }
}
