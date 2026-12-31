// ─── Timeline — types ────────────────────────────────────────────────────────

/** Where place names come from. `none` sends nothing to a third party. */
export type TimelineGeocoder = 'none' | 'osm' | 'google'

/** Timeline settings of one user. */
export interface TimelineConfig {
  /** Vault the day files go to; it must be owned by the user. `null` until one is chosen. */
  vaultId: string | null
  /** Folder in that vault the day files go to (no leading or trailing slash, no hidden segment). */
  targetFolder: string
  geocoder: TimelineGeocoder
  /** Also write a `.geojson` route file next to each day. */
  routes: boolean
}

export const DEFAULT_TIMELINE_CONFIG: TimelineConfig = {
  vaultId: null,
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
  /** Days whose route file could not be written (the day file itself is fine). Retried by the next import. */
  routesSkipped?: SkippedDay[] | undefined
  /** Set when the overview was not written, with the reason (e.g. a note of the user's own is there). */
  overviewSkipped?: string | undefined
}

/** Place names already looked up. */
export interface IPlaceCache {
  load(vaultId: string): Promise<Record<string, string>>
  merge(vaultId: string, additions: Record<string, string>): Promise<void>
}

/** The Google Places key of a user, kept encrypted and apart from any vault's keychain. */
export interface ITimelineSecrets {
  getGoogleKey(ownerId: string): Promise<string | null>
  setGoogleKey(ownerId: string, key: string): Promise<void>
  deleteGoogleKey(ownerId: string): Promise<void>
}

/** Progress of naming the places of a user's timeline. */
export interface NamingStatus {
  state: 'idle' | 'running' | 'done' | 'error'
  /** Places looked up or found in the cache. */
  done: number
  total: number
  /** Places that could not be looked up this time. */
  failed: number
  /** Day files that got names. */
  filesChanged: number
  /** Why the run ended early. */
  error?: string
}

/** The settings with what a client needs to know about the key (never the key). */
export interface TimelineConfigView extends TimelineConfig {
  googleKeySet: boolean
}

/** Persistence of the settings, one record per user. */
export interface ITimelineConfigStore {
  get(ownerId: string): Promise<TimelineConfig>
  patch(ownerId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig>
  /** Users that have settings saved. */
  listOwnerIds(): Promise<string[]>
  /** Takes the target vault away from every user who chose `vaultId`; returns how many. */
  clearVault(vaultId: string): Promise<number>
  /** Removes the settings of a user. */
  removeOwner(ownerId: string): Promise<void>
  /** Stores settings moved over from the old per-vault layout, unless the user has some. Returns whether they were stored. */
  importIfAbsent(ownerId: string, config: TimelineConfig): Promise<boolean>
}

/** Tells whether a vault belongs to a user: the only vaults a timeline may write into. */
export type OwnsVault = (ownerId: string, vaultId: string) => boolean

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
  /** Names were written into day files (`vault:change`; nobody is left out, since no one's client knows). */
  namesApplied?: (vaultId: string, folder: string, files: number) => void
  /** An import finished and changed files (activity, `vault:change`). */
  imported?: (vaultId: string, result: TimelineImportResult, folder: string, actor: TimelineActor) => void
}

export interface ITimelineService {
  getConfig(ownerId: string): Promise<TimelineConfigView>
  /**
   * Saves a partial update and returns the new config.
   *
   * @throws TimelineVaultNotFoundError — the chosen vault does not exist or is not the user's own
   */
  setConfig(ownerId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfigView>
  /** Checks a Google Places key with a real request and stores it encrypted. */
  setGoogleKey(ownerId: string, key: string): Promise<void>
  /** Removes the key (and switches naming off if Google was chosen). */
  removeGoogleKey(ownerId: string): Promise<void>
  /** Progress of naming the places of the user's timeline. */
  getNamingStatus(ownerId: string): NamingStatus
  /** Starts naming the unnamed places in the background. */
  startNaming(ownerId: string): Promise<NamingStatus>
  /**
   * Reads a Google export (parsed JSON) and writes or merges one file per day.
   *
   * @throws TimelineFormatError — the data is not a readable export
   * @throws TimelineTooManyDaysError — more than {@link MAX_IMPORT_DAYS} days
   * @throws TimelineConfigError — no target vault chosen
   * @throws TimelineVaultNotFoundError — the target vault is not the user's own (any more)
   */
  importExport(ownerId: string, json: unknown, actor: TimelineActor): Promise<TimelineImportResult>
}
