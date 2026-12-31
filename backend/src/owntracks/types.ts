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

/** One position of a track. */
export interface TrackPoint {
  lat: number
  lon: number
}

/** Means of transport a way is estimated to have been made with (see `transport.ts`). */
export type TransportMode = 'walk' | 'bike' | 'car' | 'transit' | 'train' | 'plane'

/** The way between two stays (or from/to the edge of the day). Times in epoch ms. */
export interface Leg {
  type: 'leg'
  start: number
  end: number
  distanceM: number
  /** Estimated means of transport; absent when the way is too short or has no usable time. */
  mode?: TransportMode | undefined
  /** The points of the way in order (thinned to {@link MAX_LEG_POINTS}), for drawing it on the map. */
  path?: Array<{ lat: number; lon: number }> | undefined
}

/** Most points kept per way; a longer way is thinned evenly, first and last point stay. */
export const MAX_LEG_POINTS = 200

export type DaySegment = Stay | Leg

/** Settings of one user. The day files go to the user's own vault named in `vaultId`. */
export interface OwnTracksConfig {
  /** Own vault the places are written to; `null` until one is chosen. */
  vaultId: string | null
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
  /** Look up names for stays the app did not name (sends the coordinates to the geocoder of the Timeline settings). */
  placeNames: boolean
  /** Draw the ways on the day's map (a `.geojson` file next to the day file). */
  routes: boolean
}

export const DEFAULT_OWNTRACKS_CONFIG: OwnTracksConfig = {
  vaultId: null,
  folder: 'OwnTracks',
  dailyNote: true,
  minStayMinutes: 10,
  maxAccuracyM: 100,
  timezone: 'Europe/Berlin',
  placeNames: false,
  routes: true,
}

/** The settings with what a client needs to know about the token (never the token). */
export interface OwnTracksConfigView extends OwnTracksConfig {
  tokenSet: boolean
  /** Id the phone's address ends with (`/owntracks/<feedId>`): the user's own id. */
  feedId: string
}

/** Why a point was not stored, as counted in the status. */
export type DropReason = RejectReason | 'duplicate' | 'limit'

/** What {@link IOwnTracksService.ingest} did with a request body. */
export type IngestResult = 'stored' | 'ignored' | DropReason

/**
 * Persistence of the settings. They belong to the vault's owner and name the target vault. The
 * vault-keyed calls answer for the owner's settings only while that vault is the target, otherwise
 * with the defaults.
 */
export interface IOwnTracksConfigStore {
  /** Settings the engine uses for writing into `vaultId`. */
  get(vaultId: string): Promise<OwnTracksConfig>
  patch(vaultId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfig>
  getByOwner(ownerId: string): Promise<OwnTracksConfig>
  patchByOwner(ownerId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfig>
  /** Takes the target vault away from the user who chose `vaultId`. Returns how many users had it. */
  clearVault(vaultId: string): Promise<number>
  /** Removes the settings of a deleted user. */
  removeOwner(ownerId: string): Promise<void>
  /** Stores settings unless the user has some. Returns false when they existed. */
  importIfAbsent(ownerId: string, config: OwnTracksConfig): Promise<boolean>
}

/** The raw points of a vault, one file per day. */
export interface IPointStore {
  /** Appends a point. `duplicate` when device and time are already there, `limit` when the day is full. */
  append(vaultId: string, date: string, point: OwnTracksPoint): Promise<'stored' | 'duplicate' | 'limit'>
  /** All points of a day and the number of lines that could not be read. A day without a file is empty. */
  read(vaultId: string, date: string): Promise<{ points: OwnTracksPoint[]; unreadable: number }>
  /** The days that have a file with raw points, oldest first. */
  listDates(vaultId: string): Promise<string[]>
  /** Number of stored points of a day. */
  count(vaultId: string, date: string): Promise<number>
}

/** The token hash of a user, kept encrypted and apart from the vault's own keychain. */
export interface IOwnTracksSecrets {
  getTokenHash(ownerId: string): Promise<string | null>
  setTokenHash(ownerId: string, hash: string): Promise<void>
  deleteTokenHash(ownerId: string): Promise<void>
}

/** What the service needs from the vault. Failures other than "does not exist" throw. */
export interface IOwnTracksVaultAccess {
  /** Text of a file, or `null` when it does not exist. */
  readText(vaultId: string, filePath: string): Promise<string | null>
  /** Writes a file (versions, atomic write). */
  writeText(vaultId: string, filePath: string, content: string): Promise<void>
}

/** Side effects the composition root wires in. All optional, all best-effort. */
export interface OwnTracksHooks {
  /** A markdown file was written (link index). */
  fileWritten?: (vaultId: string, filePath: string, content: string) => void
  /** Files of the vault changed without a user (`vault:change`). */
  changed?: (vaultId: string, filePaths: string[]) => void
}

/** One request the feed received lately, with what became of it. Kept in memory only. */
export interface OwnTracksRecentMessage {
  /** Epoch ms of receipt. */
  receivedAt: number
  device: string | null
  result: IngestResult
  /** The request body as JSON text, cut at {@link RECENT_RAW_MAX_CHARS}. */
  raw: string
  /** True when `raw` was cut. */
  truncated: boolean
}

/** Longest raw body text kept per recent message. */
export const RECENT_RAW_MAX_CHARS = 4000
/** How many recent messages are kept per vault. */
export const RECENT_MAX = 50

/** A place the module knows by name: a spot, a radius and a label. */
export interface KnownPlace {
  id: string
  lat: number
  lon: number
  /** Meters around the spot in which a stay counts as being here. */
  radius: number
  name: string
  /** The owner has checked the place. Places the name service added by itself start unconfirmed. */
  confirmed: boolean
}

/** What a place is made from. Without `confirmed` a place is unconfirmed. */
export type KnownPlaceInput = Omit<KnownPlace, 'id' | 'confirmed'> & { confirmed?: boolean | undefined }

export const MAX_KNOWN_PLACES = 5000
export const MAX_PLACE_NAME_LENGTH = 160
export const PLACE_RADIUS_RANGE = { min: 10, max: 2000 } as const
/** Radius of a place that was added by a lookup. */
export const DEFAULT_PLACE_RADIUS_M = 50

/** Persistence of the known places. */
export interface IKnownPlaceStore {
  list(vaultId: string): Promise<KnownPlace[]>
  /** Adds a place; `null` when it is invalid or the list is full. */
  add(vaultId: string, input: KnownPlaceInput): Promise<KnownPlace | null>
  /** Adds the places no existing place covers yet. */
  addMany(vaultId: string, inputs: KnownPlaceInput[]): Promise<void>
  update(vaultId: string, id: string, input: KnownPlaceInput): Promise<KnownPlace | null>
  remove(vaultId: string, id: string): Promise<boolean>
}

/** A spot the phone stayed at that no known place covers yet (only coordinates, maybe a name from elsewhere). */
export interface OwnTracksSpot {
  lat: number
  lon: number
  /** How many stays were seen here. */
  visits: number
  /** Total time spent here, in ms. */
  ms: number
  /** The name most of the stays carry, or `null` when there is none. */
  name: string | null
  /** Latest day with a stay here (`YYYY-MM-DD`). */
  lastDate: string
}

/** One answer of the name service for a spot or a search. */
export interface OwnTracksSuggestion {
  name: string
  lat: number
  lon: number
}

export interface IOwnTracksService {
  /** Spots of all days that no known place covers, most time first. */
  listSpots(vaultId: string): Promise<OwnTracksSpot[]>
  /** Names the name service offers near a spot; `query` narrows them (OpenStreetMap needs one for more than one answer). */
  lookupPlaces(vaultId: string, lat: number, lon: number, query?: string): Promise<OwnTracksSuggestion[]>
  /** The known places, most recent additions last. */
  listPlaces(vaultId: string): Promise<KnownPlace[]>
  addPlace(vaultId: string, input: KnownPlaceInput): Promise<KnownPlace>
  updatePlace(vaultId: string, id: string, input: KnownPlaceInput): Promise<KnownPlace>
  removePlace(vaultId: string, id: string): Promise<void>
  /** Starts writing every day again from the raw points (in the background). Rejects when it already runs. */
  startRewriteAll(vaultId: string): Promise<{ total: number }>
  /** Settings of a user, with whether a token exists. */
  getConfig(ownerId: string): Promise<OwnTracksConfigView>
  /** Changes settings; `vaultId` must be a vault the user owns (or `null`). */
  setConfig(ownerId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfigView>
  /** Makes a new token (the old one stops working) and returns it. This is the only time it is readable. */
  createToken(ownerId: string): Promise<string>
  removeToken(ownerId: string): Promise<void>
  /** True when the token is the user's current one. */
  verifyToken(ownerId: string, token: string): Promise<boolean>
  /** The user an address of the feed belongs to: a user id, or (old addresses) the id of one of their vaults. `null` when unknown. */
  ownerOfFeedId(id: string): string | null
  /** The own vault the user's places go to. Throws {@link OwnTracksConfigError} when none is chosen or it is not theirs. */
  targetOf(ownerId: string): Promise<string>
  /** Reads one request body, stores the point, plans the file write. Never throws for bad input. */
  ingest(vaultId: string, body: unknown, device: string | undefined): Promise<IngestResult>
  getStatus(vaultId: string): Promise<OwnTracksStatus>
  /** The latest received requests, newest first, with raw body and result. */
  getRecent(vaultId: string): OwnTracksRecentMessage[]
}

/** Counters and the last problem of one vault. Memory only. */
export interface OwnTracksStatus {
  lastPointAt: number | null
  lastDevice: string | null
  pointsToday: number
  rejected: Record<RejectReason | 'duplicate' | 'limit', number>
  /** Why the last write of a day file or daily note did not happen. */
  lastError: string | null
  /** The run that writes every day again, or `null` when none ran since the start. */
  rewrite: { running: boolean; done: number; total: number } | null
}
