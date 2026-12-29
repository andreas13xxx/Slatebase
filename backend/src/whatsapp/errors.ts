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

/** The chat is not known. */
export class WhatsAppChatNotFoundError extends Error {
  readonly code = 'CHAT_NOT_FOUND'

  constructor() {
    super('Chat nicht gefunden')
    this.name = 'WhatsAppChatNotFoundError'
  }
}
