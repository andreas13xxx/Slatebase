// ─── Timeline — errors ───────────────────────────────────────────────────────

export class TimelineTooLargeError extends Error {
  public readonly code = 'TIMELINE_TOO_LARGE'

  constructor(public readonly maxBytes: number) {
    super(`Die Datei ist größer als ${Math.round(maxBytes / (1024 * 1024))} MB`)
    this.name = 'TimelineTooLargeError'
  }
}

export class TimelineTooManyDaysError extends Error {
  public readonly code = 'TIMELINE_TOO_MANY_DAYS'

  constructor(days: number, max: number) {
    super(`Die Datei enthält ${days} Tage, erlaubt sind höchstens ${max} pro Import. Bitte teile den Export auf.`)
    this.name = 'TimelineTooManyDaysError'
  }
}

export class TimelineConfigError extends Error {
  public readonly code = 'VALIDATION_ERROR'

  constructor(message: string) {
    super(message)
    this.name = 'TimelineConfigError'
  }
}
