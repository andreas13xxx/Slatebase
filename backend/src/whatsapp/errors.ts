// ─── WhatsApp — errors ───────────────────────────────────────────────────────

/** A setting or request is not allowed. The message says why and is safe to show. */
export class WhatsAppConfigError extends Error {
  readonly code = 'VALIDATION_ERROR'

  constructor(message: string) {
    super(message)
    this.name = 'WhatsAppConfigError'
  }
}

/** The chosen target vault does not exist or is not the user's. Same answer for both. */
export class WhatsAppVaultNotFoundError extends Error {
  readonly code = 'VAULT_NOT_FOUND'

  constructor() {
    super('Vault nicht gefunden. Wähle einen eigenen Vault als Ziel.')
    this.name = 'WhatsAppVaultNotFoundError'
  }
}

/** The phone is not connected, so nothing can be sent. */
export class WhatsAppNotConnectedError extends Error {
  readonly code = 'WHATSAPP_NOT_CONNECTED'

  constructor() {
    super('WhatsApp ist nicht verbunden. Verbinde das Telefon in den Einstellungen.')
    this.name = 'WhatsAppNotConnectedError'
  }
}

/** A stored medium cannot be fetched (expired, the phone is offline, or it was never kept). */
export class WhatsAppMediaUnavailableError extends Error {
  readonly code = 'MEDIA_UNAVAILABLE'

  constructor(message = 'Das Medium ist nicht mehr abrufbar. Vielleicht ist das Telefon aus oder die Datei zu alt.') {
    super(message)
    this.name = 'WhatsAppMediaUnavailableError'
  }
}

/** Too many reactions in a short time. */
export class WhatsAppRateLimitedError extends Error {
  readonly code = 'RATE_LIMITED'

  constructor() {
    super('Zu viele Reaktionen: höchstens 10 pro Minute, damit WhatsApp es nicht als Spam wertet. Warte einen Moment.')
    this.name = 'WhatsAppRateLimitedError'
  }
}

/** The message is not stored in the chat. */
export class WhatsAppMessageNotFoundError extends Error {
  readonly code = 'MESSAGE_NOT_FOUND'

  constructor() {
    super('Nachricht nicht gefunden (sie ist nicht mehr gespeichert)')
    this.name = 'WhatsAppMessageNotFoundError'
  }
}

/** The chat is not known. */
export class WhatsAppChatNotFoundError extends Error {
  readonly code = 'CHAT_NOT_FOUND'

  constructor() {
    super('Chat nicht gefunden')
    this.name = 'WhatsAppChatNotFoundError'
  }
}
