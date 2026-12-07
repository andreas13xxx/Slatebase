// ─── Timeline — types ────────────────────────────────────────────────────────

/** Where place names come from. `none` sends nothing to a third party. */
export type TimelineGeocoder = 'none' | 'osm' | 'google'

/** Per-vault timeline settings. */
export interface TimelineConfig {
  /** Vault folder the day files go to (no leading or trailing slash, no hidden segment). */
  targetFolder: string
  geocoder: TimelineGeocoder
  /** Also write a `.geojson` route file next to each day. */
  routes: boolean
}

export const DEFAULT_TIMELINE_CONFIG: TimelineConfig = {
  targetFolder: 'Timeline',
  geocoder: 'none',
  routes: false,
}

/** A day the import left alone, with the reason. */
export interface SkippedDay {
  date: string
  reason: string
}

/** Outcome of one import. */
export interface TimelineImportResult {
  daysCreated: number
  daysUpdated: number
  daysUnchanged: number
  daysSkipped: SkippedDay[]
  entriesAdded: number
  /** Entries already present (same kind, at least half covered) or deleted by hand. */
  entriesSkipped: number
  /** Rows of the upload that could not be used (first 50). */
  rowsInvalid: Array<{ row: number; reason: string }>
  rowsInvalidTotal: number
  /** `timelinePath` rows, left out on purpose. */
  rowsIgnored: number
}

/** Persistence of the settings. */
export interface ITimelineConfigStore {
  get(vaultId: string): Promise<TimelineConfig>
  patch(vaultId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig>
}

/** What the service needs from the vault. Failures other than "does not exist" throw. */
export interface ITimelineVaultAccess {
  /** Text of a file, or `null` when it does not exist. */
  readText(vaultId: string, filePath: string): Promise<string | null>
  /** Writes a file (versions, atomic write). */
  writeText(vaultId: string, filePath: string, content: string): Promise<void>
  /** Vault paths of all files below a folder (recursive). Empty if the folder does not exist. */
  listFiles(vaultId: string, folder: string): Promise<string[]>
}

/** Who runs an import (for the activity entry and for leaving the writer out of `vault:change`). */
export interface TimelineActor {
  userId: string
  username: string
}

/** Side effects the composition root wires in. All optional, all best-effort. */
export interface TimelineHooks {
  /** A markdown file was written (link index). */
  fileWritten?: (vaultId: string, filePath: string, content: string) => void
  /** An import finished and changed files (activity, `vault:change`). */
  imported?: (vaultId: string, result: TimelineImportResult, folder: string, actor: TimelineActor) => void
}

export interface ITimelineService {
  getConfig(vaultId: string): Promise<TimelineConfig>
  /** Saves a partial update and returns the new config. */
  setConfig(vaultId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig>
  /**
   * Reads a Google export (parsed JSON) and writes or merges one file per day.
   *
   * @throws TimelineFormatError — the data is not a readable export
   * @throws TimelineTooManyDaysError — more than {@link MAX_IMPORT_DAYS} days
   */
  importExport(vaultId: string, json: unknown, actor: TimelineActor): Promise<TimelineImportResult>
}
