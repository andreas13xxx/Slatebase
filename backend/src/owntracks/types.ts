// ─── OwnTracks — types ───────────────────────────────────────────────────────

/** One position the phone app reported. */
export interface OwnTracksPoint {
  /** Seconds since 1970 (UTC), as the device wrote it. */
  tst: number
  lat: number
  lon: number
  /** Accuracy in meters, when the device told. */
  acc?: number | undefined
  /** Name of the device (HTTP user name, else the app's tracker id). */
  device: string
  /** Names of the OwnTracks regions the device was in. */
  regions?: string[] | undefined
}

/** Why a message was not stored. */
export type RejectReason = 'invalid' | 'future' | 'accuracy'

/** What {@link parseMessage} makes of one request body. */
export type ParsedMessage =
  | { kind: 'point'; point: OwnTracksPoint }
  /** A message type Slatebase does not use (or a transition without a position). Not an error. */
  | { kind: 'ignored' }
  | { kind: 'rejected'; reason: RejectReason }

/** A stay: the device stayed within a small radius for at least the minimum time. Times in epoch ms. */
export interface Stay {
  type: 'stay'
  start: number
  end: number
  lat: number
  lon: number
  name?: string | undefined
}

/** The way between two stays (or from/to the edge of the day). Times in epoch ms. */
export interface Leg {
  type: 'leg'
  start: number
  end: number
  distanceM: number
}

export type DaySegment = Stay | Leg

/** Per-vault settings. */
export interface OwnTracksConfig {
  /** Vault folder the day files go to (no leading or trailing slash, no hidden segment). */
  folder: string
  /** Also write the places into the daily note. */
  dailyNote: boolean
  /** Shortest stay that counts, in minutes. */
  minStayMinutes: number
  /** Worst accuracy in meters that is still stored. */
  maxAccuracyM: number
  /** IANA zone that decides which day a point belongs to. */
  timezone: string
}

export const DEFAULT_OWNTRACKS_CONFIG: OwnTracksConfig = {
  folder: 'OwnTracks',
  dailyNote: true,
  minStayMinutes: 10,
  maxAccuracyM: 100,
  timezone: 'Europe/Berlin',
}

/** Counters and the last problem of one vault. Memory only. */
export interface OwnTracksStatus {
  lastPointAt: number | null
  lastDevice: string | null
  pointsToday: number
  rejected: Record<RejectReason | 'duplicate' | 'limit', number>
  /** Why the last write of a day file or daily note did not happen. */
  lastError: string | null
}
