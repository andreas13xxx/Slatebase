/**
 * Types of the Timeline feature (Google Maps location history as one markdown file per day).
 * Pure data: no file access. Backend and the later edit view use the same code.
 *
 * @module timeline/types
 */

/** Kind of a timeline entry: a stay at a place or a trip between two places. */
export type TimelineEntryKind = 'visit' | 'trip'

/** Means of transport of a trip. */
export type TimelineMode =
  | 'car' | 'walk' | 'bike' | 'train' | 'bus' | 'plane' | 'metro' | 'tram' | 'ferry' | 'moto' | 'other'

/** Meaning of a visited place as far as Google tells. */
export type TimelineSemantic = 'home' | 'work' | 'other'

/** A WGS84 point. */
export interface TimelinePoint {
  lat: number
  lon: number
}

/** One row of a day: a visit or a trip. */
export interface TimelineEntry {
  kind: TimelineEntryKind
  /** ISO time with offset, local zone of the timeline (seconds kept for sorting only). */
  start: string
  end: string
  /** Epoch milliseconds of `start` and `end`. */
  startMs: number
  endMs: number
  /** Local `HH:mm` of the start, used to sort a day. */
  sortKey: string
  /** Visit: the place point. */
  point?: TimelinePoint
  /** Visit: what Google calls the place. */
  semantic?: TimelineSemantic
  /** Visit: place name. Empty while unknown. */
  name?: string
  /** Trip: means of transport. */
  mode?: TimelineMode
  /** Trip: length in meters. */
  distanceM?: number
  from?: TimelinePoint
  to?: TimelinePoint
  /** Changed by hand (`✎`): an import never overwrites it. */
  edited: boolean
  /** The original markdown row. Set for entries read from a file; written back unchanged. */
  raw?: string
}

/** Result of reading a Google export. */
export interface ParsedGoogleTimeline {
  entries: TimelineEntry[]
  /** Rows that could not be used, with the reason (1-based row number). */
  invalid: Array<{ row: number; reason: string }>
  /** Rows deliberately skipped (`timelinePath`). */
  ignored: number
}

/** A day file split into the parts Slatebase manages and the text it leaves alone. */
export interface ParsedDay {
  /** `YYYY-MM-DD`. */
  date: string
  entries: TimelineEntry[]
  /** Keys of entries the user deleted by hand. */
  tombstones: string[]
  /** Frontmatter lines other than the keys Slatebase manages. */
  extraFrontmatter: string[]
  /** Text from the end of the frontmatter to the table. */
  head: string
  /** Text after the table without the map block and the tombstone lines. */
  tail: string
}

/** Result of merging incoming entries into a day. */
export interface MergeResult {
  entries: TimelineEntry[]
  added: number
  skipped: number
}

/** One line of the overview file. */
export interface DaySummary {
  date: string
  km: number
  places: number
  /** Kilometers per means of transport. */
  byMode: Partial<Record<TimelineMode, number>>
  /** Named or located stays: `[label, minutes, point]`. */
  stays: Array<{ label: string; minutes: number; point?: TimelinePoint }>
}
