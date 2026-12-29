// ─── OwnTracks — errors ──────────────────────────────────────────────────────

/** A setting is not allowed. The message says why and is safe to show. */
export class OwnTracksConfigError extends Error {
  readonly code = 'VALIDATION_ERROR'

  constructor(message: string) {
    super(message)
    this.name = 'OwnTracksConfigError'
  }
}

/** The chosen target vault does not exist or is not the user's. Same answer for both. */
export class OwnTracksVaultNotFoundError extends Error {
  readonly code = 'VAULT_NOT_FOUND'

  constructor() {
    super('Vault nicht gefunden. Wähle einen eigenen Vault als Ziel.')
    this.name = 'OwnTracksVaultNotFoundError'
  }
}
