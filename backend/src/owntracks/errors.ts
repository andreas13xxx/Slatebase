// ─── OwnTracks — errors ──────────────────────────────────────────────────────

/** A setting is not allowed. The message says why and is safe to show. */
export class OwnTracksConfigError extends Error {
  readonly code = 'VALIDATION_ERROR'

  constructor(message: string) {
    super(message)
    this.name = 'OwnTracksConfigError'
  }
}
