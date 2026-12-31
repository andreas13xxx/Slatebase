/**
 * OwnTracksService — takes the points a phone sends, keeps them, and writes the day file and the daily
 * note from them.
 *
 * The raw points are stored at once and are the truth; the markdown is derived from them. Writing is
 * planned, not done per request: the first point of a day starts a timer, and when it fires the whole day
 * is analyzed and written once. A file that cannot be read, or a note that is not ours, is left alone and
 * the reason goes into the status.
 */

import { KeyedMutex } from '../shared/async-mutex.js'
import { GeocoderAuthError, GeocoderQuotaError, GeocoderTransientError, formatPlace } from '../timeline/geocoder.js'
import type { IGeocoder } from '../timeline/geocoder.js'
import type { IPlaceCache } from '../timeline/types.js'
import { findKnownPlace } from './place-store.js'
import { analyzeDay, frameDay, haversineM, lastPointOf } from './analyze.js'
import { OwnTracksConfigError, OwnTracksVaultNotFoundError } from './errors.js'
import { parseMessage } from './parse.js'
import { MAX_NUMBERED_PIN, PIN_MARK, pinFilePath, pinFileText } from './marker-icons.js'
import { DAY_END, DAY_START, addDays, applyDailyBlock, buildRoutes, isKnownZone, isOwnTracksDayFile, renderDailyBlock, renderDayFile, replaceBetween, updateHeader, zoneDayBounds, zoneParts } from './render.js'
import { datesOf, emptySummary, newOverviewFile, overviewPath, periodsOf, renderOverviewBlock, summarizeDay } from './overview.js'
import type { DaySummary, Period } from './overview.js'
import { generateToken, hashToken, tokenMatches } from './token.js'
import type {
  DaySegment,
  Stay,
  DropReason,
  IOwnTracksConfigStore,
  IOwnTracksSecrets,
  IOwnTracksService,
  IOwnTracksVaultAccess,
  IKnownPlaceStore,
  IPointStore,
  KnownPlace,
  KnownPlaceInput,
  OwnTracksSpot,
  OwnTracksSuggestion,
  IngestResult,
  OwnTracksConfig,
  OwnTracksConfigView,
  OwnTracksHooks,
  OwnTracksRecentMessage,
  OwnTracksStatus,
} from './types.js'
import { DEFAULT_PLACE_RADIUS_M, RECENT_MAX, RECENT_RAW_MAX_CHARS } from './types.js'
import { ACCURACY_RANGE, MIN_STAY_RANGE, checkFolder } from './validation.js'

/** Longest token accepted for comparison; a real one has 43 characters. */
const MAX_TOKEN_LENGTH = 200
/** How long writes of one day are collected before the file is written. */
const DEFAULT_DEBOUNCE_MS = 60_000

/**
 * How often an overview is written at most while points keep coming: the week once an hour, month and
 * year once a day. They are read from the raw points, so a wait costs no data; the next write (or a
 * shutdown) catches up.
 */
const OVERVIEW_INTERVAL_MS: Record<Period['kind'], number> = { week: 3_600_000, month: 86_400_000, year: 86_400_000 }

/** What a day write does about the overviews: write them if due, always, or not at all. */
type OverviewMode = 'throttled' | 'now' | 'skip'

interface PendingOverview { period: Period; timer: ReturnType<typeof setTimeout> }

export interface OwnTracksServiceDeps {
  config: IOwnTracksConfigStore
  /** Owner of a vault, or `null` when it is unknown. */
  ownerOfVault: (vaultId: string) => string | null
  /** True when the vault exists and belongs to the user. */
  ownsVault: (ownerId: string, vaultId: string) => boolean
  points: IPointStore
  secrets: IOwnTracksSecrets
  vault: IOwnTracksVaultAccess
  /** Vault path of the daily note of a day, or `null` when none can be named. */
  dailyNotePath: (vaultId: string, date: string) => Promise<string | null>
  hooks?: OwnTracksHooks
  /** Clock in epoch ms (tests pass their own). */
  now?: () => number
  debounceMs?: number
  /**
   * Place names for stays the app did not name. The geocoder is the one of the vault's Timeline
   * settings, the cache is Timeline's (a spot is asked for once, whoever asks first).
   */
  placeNames?: {
    getGeocoder: (vaultId: string) => Promise<{ kind: 'osm' | 'google'; geocoder: IGeocoder } | null>
    cache: IPlaceCache
  }
  /** The places known by name; checked before any lookup, and new lookups are added to it. */
  places?: IKnownPlaceStore
  /**
   * Makes sure the numbered pin types exist in the Leaflet plugin's settings of the vault, so the
   * markers show the number of their table row. Called before a day is written.
   */
  numberedPins?: (vaultId: string) => Promise<void>
  /** False while the feature is switched off: waiting timers then write nothing. Without it the module is always on. */
  isActive?: () => boolean
  /** Called for something the module did that the owner may not expect (not an error). */
  onWarn?: (vaultId: string, message: string) => void
  /** Called when writing a day failed in a way that is not a plain "leave it alone". */
  onError?: (vaultId: string, error: unknown) => void
}

interface StatusState {
  lastPointAt: number | null
  lastDevice: string | null
  rejected: Record<DropReason, number>
  /** Problems by source (`day:<date>`, `names`, `overviews`, ...): a later success of one source must not hide the failure of another. */
  errors: Map<string, string>
  rewrite: { running: boolean; done: number; total: number } | null
}

const newStatus = (): StatusState => ({
  lastPointAt: null,
  lastDevice: null,
  rejected: { invalid: 0, future: 0, accuracy: 0, duplicate: 0, limit: 0 },
  errors: new Map(),
  rewrite: null,
})

/** Vault path of a day file. */
export function dayFilePath(folder: string, date: string): string {
  return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`
}

/** Cache key of a spot, as Timeline writes it (`osm:50.1464,8.4936`). */
function placeKeyOf(kind: string, lat: number, lon: number): string {
  return `${kind}:${lat.toFixed(4)},${lon.toFixed(4)}`
}

interface RewriteArea { lat: number; lon: number; radius: number }
const areaOf = (p: KnownPlace): RewriteArea => ({ lat: p.lat, lon: p.lon, radius: p.radius })

/** Stays closer than this to each other are one spot in the spot list. */
const SPOT_CLUSTER_M = 75
/** Most spots listed. */
const MAX_SPOTS = 2000

const EMPTY_ROUTES = JSON.stringify({ type: 'FeatureCollection', features: [] })

export class OwnTracksService implements IOwnTracksService {
  private readonly locks = new KeyedMutex()
  /** Days whose place names are being looked up right now. */
  private readonly naming = new Set<string>()
  /** The last queued rewrite per vault; the next one starts after it. */
  private readonly rewriteTail = new Map<string, Promise<void>>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** When each overview was written last (`vault|period`); lost on restart, so the first write then goes through. */
  private readonly overviewWrittenAt = new Map<string, number>()
  /** Overviews that are due later, one timer each. */
  private readonly overviewPending = new Map<string, PendingOverview>()
  private readonly status = new Map<string, StatusState>()
  private readonly recent = new Map<string, OwnTracksRecentMessage[]>()
  /** Summaries of past days for the overviews; a stored point or a changed setting drops the entry. */
  private readonly summaries = new Map<string, DaySummary>()
  /** Counts dropped summaries, so a summary read while a point arrived is not kept (it may be stale). */
  private summaryDrops = 0
  private readonly now: () => number
  private readonly debounceMs: number

  constructor(private readonly deps: OwnTracksServiceDeps) {
    this.now = deps.now ?? Date.now
    this.debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS
  }

  // ─── Settings and token ────────────────────────────────────────────────────

  async getConfig(ownerId: string): Promise<OwnTracksConfigView> {
    const config = await this.deps.config.getByOwner(ownerId)
    return { ...config, tokenSet: (await this.deps.secrets.getTokenHash(ownerId)) !== null, feedId: ownerId }
  }

  async setConfig(ownerId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfigView> {
    const next: Partial<OwnTracksConfig> = {}
    if (patch.vaultId !== undefined) {
      if (patch.vaultId !== null && !this.deps.ownsVault(ownerId, patch.vaultId)) {
        throw new OwnTracksVaultNotFoundError()
      }
      next.vaultId = patch.vaultId
    }
    if (patch.folder !== undefined) {
      const checked = checkFolder(patch.folder)
      if (!checked.ok) throw new OwnTracksConfigError(checked.reason)
      next.folder = checked.folder
    }
    if (patch.dailyNote !== undefined) next.dailyNote = patch.dailyNote
    if (patch.minStayMinutes !== undefined) {
      const { min, max } = MIN_STAY_RANGE
      if (!Number.isInteger(patch.minStayMinutes) || patch.minStayMinutes < min || patch.minStayMinutes > max) {
        throw new OwnTracksConfigError(`Die Mindestdauer muss zwischen ${min} und ${max} Minuten liegen`)
      }
      next.minStayMinutes = patch.minStayMinutes
    }
    if (patch.maxAccuracyM !== undefined) {
      const { min, max } = ACCURACY_RANGE
      if (!Number.isInteger(patch.maxAccuracyM) || patch.maxAccuracyM < min || patch.maxAccuracyM > max) {
        throw new OwnTracksConfigError(`Die Genauigkeit muss zwischen ${min} und ${max} Metern liegen`)
      }
      next.maxAccuracyM = patch.maxAccuracyM
    }
    if (patch.timezone !== undefined) {
      if (!isKnownZone(patch.timezone)) throw new OwnTracksConfigError(`Die Zeitzone "${patch.timezone}" ist nicht bekannt`)
      next.timezone = patch.timezone
    }
    if (patch.placeNames !== undefined) next.placeNames = patch.placeNames
    if (patch.routes !== undefined) next.routes = patch.routes
    const before = await this.deps.config.getByOwner(ownerId)
    await this.deps.config.patchByOwner(ownerId, next)
    this.summaryDrops += 1
    for (const vaultId of [before.vaultId, next.vaultId]) {
      if (typeof vaultId !== 'string') continue
      for (const key of [...this.summaries.keys()]) if (key.startsWith(`${vaultId}|`)) this.summaries.delete(key)
    }
    return this.getConfig(ownerId)
  }

  async targetOf(ownerId: string): Promise<string> {
    const { vaultId } = await this.deps.config.getByOwner(ownerId)
    if (vaultId === null) throw new OwnTracksConfigError('Wähle zuerst einen eigenen Vault als Ziel.')
    // The vault may have been given away since: it is the user's target only while they own it.
    if (!this.deps.ownsVault(ownerId, vaultId)) throw new OwnTracksVaultNotFoundError()
    return vaultId
  }

  ownerOfFeedId(id: string): string | null {
    if (/^[0-9a-f]{12}$/.test(id)) return this.deps.ownerOfVault(id)
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ? id : null
  }

  async createToken(ownerId: string): Promise<string> {
    const token = generateToken()
    await this.deps.secrets.setTokenHash(ownerId, hashToken(token))
    return token
  }

  async removeToken(ownerId: string): Promise<void> {
    await this.deps.secrets.deleteTokenHash(ownerId)
  }

  async verifyToken(ownerId: string, token: string): Promise<boolean> {
    if (token === '' || token.length > MAX_TOKEN_LENGTH) return false
    const stored = await this.deps.secrets.getTokenHash(ownerId)
    return stored !== null && tokenMatches(token, stored)
  }

  // ─── Receiving ─────────────────────────────────────────────────────────────

  async ingest(vaultId: string, body: unknown, device: string | undefined): Promise<IngestResult> {
    const result = await this.process(vaultId, body, device)
    this.remember(vaultId, body, device, result)
    return result
  }

  getRecent(vaultId: string): OwnTracksRecentMessage[] {
    return [...(this.recent.get(vaultId) ?? [])]
  }

  /** Keeps the request for the settings page, so a rejection can be explained from the raw body. */
  private remember(vaultId: string, body: unknown, device: string | undefined, result: IngestResult): void {
    let text: string
    try {
      text = typeof body === 'string' ? body : (JSON.stringify(body) ?? '')
    } catch {
      text = String(body)
    }
    const truncated = text.length > RECENT_RAW_MAX_CHARS
    const list = this.recent.get(vaultId) ?? []
    list.unshift({
      receivedAt: this.now(),
      device: device ?? null,
      result,
      raw: truncated ? text.slice(0, RECENT_RAW_MAX_CHARS) : text,
      truncated,
    })
    if (list.length > RECENT_MAX) list.length = RECENT_MAX
    this.recent.set(vaultId, list)
  }

  private async process(vaultId: string, body: unknown, device: string | undefined): Promise<IngestResult> {
    const config = await this.deps.config.get(vaultId)
    const parsed = parseMessage(body, device, { nowMs: this.now(), maxAccuracyM: config.maxAccuracyM })
    const state = this.statusOf(vaultId)
    if (parsed.kind === 'ignored') return 'ignored'
    if (parsed.kind === 'rejected') {
      state.rejected[parsed.reason] += 1
      return parsed.reason
    }

    const { point } = parsed
    const date = zoneParts(point.tst * 1000, config.timezone).date
    const stored = await this.deps.points.append(vaultId, date, point)
    if (stored !== 'stored') {
      state.rejected[stored] += 1
      return stored
    }
    state.lastPointAt = point.tst * 1000
    state.lastDevice = point.device
    this.summaryDrops += 1
    this.summaries.delete(`${vaultId}|${date}`)
    this.schedule(vaultId, date)
    // The first point of a new day closes the day before: its last place runs to the end of that day.
    if ((await this.deps.points.count(vaultId, date)) === 1) {
      const previous = addDays(date, -1)
      if ((await this.deps.points.count(vaultId, previous)) > 0) this.schedule(vaultId, previous)
    }
    return 'stored'
  }

  // ─── Known places ──────────────────────────────────────────────────────────

  private placeStore(): IKnownPlaceStore {
    if (!this.deps.places) throw new OwnTracksConfigError('Der Server hat keine Ortsliste')
    return this.deps.places
  }

  listPlaces(vaultId: string): Promise<KnownPlace[]> {
    return this.deps.places ? this.deps.places.list(vaultId) : Promise.resolve([])
  }

  async addPlace(vaultId: string, input: KnownPlaceInput): Promise<KnownPlace> {
    // A place the owner adds by hand counts as checked.
    const place = await this.placeStore().add(vaultId, { ...input, confirmed: input.confirmed ?? true })
    if (!place) throw new OwnTracksConfigError('Der Ort konnte nicht angelegt werden (ungültig oder die Liste ist voll)')
    this.enqueueRewrite(vaultId, [areaOf(place)])
    return place
  }

  async updatePlace(vaultId: string, id: string, input: KnownPlaceInput): Promise<KnownPlace> {
    const old = (await this.placeStore().list(vaultId)).find((p) => p.id === id)
    const place = await this.placeStore().update(vaultId, id, { ...input, confirmed: input.confirmed ?? true })
    if (!place) throw new OwnTracksConfigError('Diesen Ort gibt es nicht')
    // Days with a stay in the old or the new area carry the old name: write them again.
    this.enqueueRewrite(vaultId, old ? [areaOf(old), areaOf(place)] : [areaOf(place)])
    return place
  }

  async removePlace(vaultId: string, id: string): Promise<void> {
    const old = (await this.placeStore().list(vaultId)).find((p) => p.id === id)
    if (!(await this.placeStore().remove(vaultId, id))) throw new OwnTracksConfigError('Diesen Ort gibt es nicht')
    if (old) this.enqueueRewrite(vaultId, [areaOf(old)])
  }

  async listSpots(vaultId: string): Promise<OwnTracksSpot[]> {
    const config = await this.deps.config.get(vaultId)
    const today = zoneParts(this.now(), config.timezone).date
    const places = await this.listPlaces(vaultId)
    interface Cluster { lat: number; lon: number; visits: number; ms: number; names: Map<string, number>; lastDate: string }
    const clusters: Cluster[] = []
    for (const date of await this.deps.points.listDates(vaultId)) {
      const summary = await this.summaryOf(vaultId, date, config.minStayMinutes, today)
      for (const stay of summary.stays) {
        if (findKnownPlace(places, stay.lat, stay.lon)) continue
        let cluster = clusters.find((c) => haversineM(c.lat, c.lon, stay.lat, stay.lon) <= SPOT_CLUSTER_M)
        if (!cluster) {
          if (clusters.length >= MAX_SPOTS) continue
          cluster = { lat: stay.lat, lon: stay.lon, visits: 0, ms: 0, names: new Map(), lastDate: date }
          clusters.push(cluster)
        }
        const n = cluster.visits
        cluster.lat = (cluster.lat * n + stay.lat) / (n + 1)
        cluster.lon = (cluster.lon * n + stay.lon) / (n + 1)
        cluster.visits += 1
        cluster.ms += stay.ms
        if (date > cluster.lastDate) cluster.lastDate = date
        if (stay.name) cluster.names.set(stay.name, (cluster.names.get(stay.name) ?? 0) + 1)
      }
    }
    return clusters
      .map((c) => {
        const top = [...c.names.entries()].sort((a, b) => b[1] - a[1])[0]
        return { lat: c.lat, lon: c.lon, visits: c.visits, ms: c.ms, name: top ? top[0] : null, lastDate: c.lastDate }
      })
      .sort((a, b) => b.ms - a.ms)
  }

  async lookupPlaces(vaultId: string, lat: number, lon: number, query?: string): Promise<OwnTracksSuggestion[]> {
    const choice = await this.deps.placeNames?.getGeocoder(vaultId)
    if (!choice) throw new OwnTracksConfigError('In den Timeline-Einstellungen ist kein Namensdienst gewählt')
    try {
      const found = await choice.geocoder.nearby({ lat, lon }, query)
      return found.slice(0, 10).map((p) => ({ name: formatPlace(p), lat: p.point?.lat ?? lat, lon: p.point?.lon ?? lon })).filter((p) => p.name !== '')
    } catch (error) {
      if (error instanceof GeocoderAuthError || error instanceof GeocoderQuotaError || error instanceof GeocoderTransientError) {
        throw new OwnTracksConfigError(`Namensdienst: ${error.message}`)
      }
      throw error
    }
  }

  /** Days are written one after the other in the background; progress is part of the status. */
  async startRewriteAll(vaultId: string): Promise<{ total: number }> {
    const state = this.statusOf(vaultId)
    if (state.rewrite?.running) throw new OwnTracksConfigError('Das Neuschreiben läuft schon')
    const dates = await this.deps.points.listDates(vaultId)
    const run = { running: true, done: 0, total: dates.length }
    state.rewrite = run
    this.queueRewrite(vaultId, async () => dates, run)
    return { total: dates.length }
  }

  /** Writes the days again that have a stay in one of the areas, after the run before has ended. */
  private enqueueRewrite(vaultId: string, areas: RewriteArea[]): void {
    const state = this.statusOf(vaultId)
    const run = { running: true, done: 0, total: 0 }
    state.rewrite = run
    this.queueRewrite(vaultId, async () => this.datesWithStayIn(vaultId, areas), run)
  }

  private queueRewrite(vaultId: string, pick: () => Promise<string[]>, run: { running: boolean; done: number; total: number }): void {
    const state = this.statusOf(vaultId)
    const previous = this.rewriteTail.get(vaultId) ?? Promise.resolve()
    const next = previous.then(async () => {
      try {
        // Kept summaries are stale: the places may have changed.
        this.summaryDrops += 1
        for (const key of [...this.summaries.keys()]) if (key.startsWith(`${vaultId}|`)) this.summaries.delete(key)
        const dates = await pick()
        run.total = dates.length
        const periods = new Map<string, Period>()
        for (const date of dates) {
          // The overviews are written once per period at the end, not once per day.
          await this.writeDay(vaultId, date, 'skip')
          for (const period of periodsOf(date)) periods.set(period.id, period)
          run.done += 1
        }
        await this.writeOverviewsNow(vaultId, [...periods.values()])
        setError(state, 'rewrite', null)
      } catch (error) {
        setError(state, 'rewrite', `Neuschreiben abgebrochen: ${reasonOf(error)}`)
        this.deps.onError?.(vaultId, error)
      } finally {
        run.running = false
      }
    })
    this.rewriteTail.set(vaultId, next)
  }

  /** The days with a stay whose centre lies inside one of the areas. */
  private async datesWithStayIn(vaultId: string, areas: RewriteArea[]): Promise<string[]> {
    const config = await this.deps.config.get(vaultId)
    const today = zoneParts(this.now(), config.timezone).date
    const hit: string[] = []
    for (const date of await this.deps.points.listDates(vaultId)) {
      const summary = await this.summaryOf(vaultId, date, config.minStayMinutes, today)
      if (summary.stays.some((stay) => areas.some((a) => haversineM(a.lat, a.lon, stay.lat, stay.lon) <= a.radius))) hit.push(date)
    }
    return hit
  }

  async getStatus(vaultId: string): Promise<OwnTracksStatus> {
    const config = await this.deps.config.get(vaultId)
    const state = this.statusOf(vaultId)
    let pointsToday = 0
    try {
      pointsToday = await this.deps.points.count(vaultId, zoneParts(this.now(), config.timezone).date)
      setError(state, 'raw', null)
    } catch (error) {
      setError(state, 'raw', `Die Rohdaten von heute lassen sich nicht lesen: ${reasonOf(error)}`)
    }
    return {
      lastPointAt: state.lastPointAt,
      lastDevice: state.lastDevice,
      pointsToday,
      rejected: { ...state.rejected },
      lastError: state.errors.size > 0 ? [...state.errors.values()].join(' ') : null,
      rewrite: state.rewrite ? { ...state.rewrite } : null,
    }
  }

  // ─── Writing ───────────────────────────────────────────────────────────────

  /**
   * Only a vault that is its owner's target is written to; one that was given away or deselected is
   * left alone and the status says so.
   */
  private async guardTarget(vaultId: string): Promise<boolean> {
    const owner = this.deps.ownerOfVault(vaultId)
    const state = this.statusOf(vaultId)
    if (owner !== null && (await this.deps.config.getByOwner(owner)).vaultId === vaultId) {
      setError(state, 'target', null)
      return true
    }
    setError(state, 'target', 'Der Vault ist nicht mehr das Ziel der Orte, es wird nichts geschrieben.')
    return false
  }

  /** Plans one write of a day; points that arrive before it runs are part of it. */
  private schedule(vaultId: string, date: string): void {
    const key = `${vaultId}|${date}`
    if (this.timers.has(key)) return
    const timer = setTimeout(() => {
      this.timers.delete(key)
      // Switched off: the day is not lost, the timer is armed again and writes once the feature is back on.
      // shortcut: one idle timer per pending day while the feature stays off (unref'd, cheap); upgrade to a single wake-up on re-enable if that ever matters.
      if (this.deps.isActive?.() === false) {
        this.schedule(vaultId, date)
        return
      }
      void this.writeDay(vaultId, date)
    }, this.debounceMs)
    timer.unref?.()
    this.timers.set(key, timer)
  }

  /** Writes every planned day now. Called on shutdown, so points that arrived last are not left for later. */
  async flush(): Promise<void> {
    const pending = [...this.timers.keys()]
    for (const key of pending) {
      const timer = this.timers.get(key)
      if (timer) clearTimeout(timer)
      this.timers.delete(key)
      const [vaultId, date] = key.split('|')
      // Switched off: the points stay on disk, the day is written when the feature is on again.
      if (this.deps.isActive?.() === false) continue
      if (vaultId !== undefined && date !== undefined) await this.writeDay(vaultId, date)
    }
    // Overviews that wait for their hour or day are written now too.
    for (const [key, pendingOverview] of [...this.overviewPending]) {
      clearTimeout(pendingOverview.timer)
      this.overviewPending.delete(key)
      if (this.deps.isActive?.() === false) continue
      const vaultId = key.split('|')[0]
      if (vaultId !== undefined) await this.writeOverviewsNow(vaultId, [pendingOverview.period])
    }
  }

  /**
   * Writes the day file and, if wanted, the daily-note block of one day. Never throws: a failure is kept
   * in the status with its reason, and the raw points stay, so the next point of the day tries again.
   */
  async writeDay(vaultId: string, date: string, overviews: OverviewMode = 'throttled'): Promise<void> {
    const state = this.statusOf(vaultId)
    try {
      await this.locks.runExclusive(vaultId, async () => {
        if (!(await this.guardTarget(vaultId))) return
        const config = await this.deps.config.get(vaultId)
        const { points } = await this.deps.points.read(vaultId, date)
        const bounds = zoneDayBounds(date, config.timezone)
        const today = zoneParts(this.now(), config.timezone).date
        const analysis = frameDay(analyzeDay(points, config.minStayMinutes * 60_000), {
          dayStartMs: bounds.startMs,
          // A day that is not over yet has no end to promise.
          dayEndMs: date < today ? bounds.endMs : null,
          before: await this.lastKnownBefore(vaultId, date),
          last: lastPointOf(points),
        })
        const written: string[] = []
        const problems: string[] = []

        await this.applyPlaceNames(vaultId, date, analysis.segments, problems)
        if (this.deps.numberedPins) {
          try {
            await this.deps.numberedPins(vaultId)
          } catch (error) {
            // The maps still work with the plugin's default pin; the reason shows in the status.
            problems.push(`Nummerierte Marker im Leaflet-Plugin nicht eingetragen: ${reasonOf(error)}`)
          }
        }

        await this.ensurePinImages(vaultId, config.folder, MAX_NUMBERED_PIN, written, problems)
        const file = dayFilePath(config.folder, date)
        const existing = await this.readText(vaultId, file, problems)
        if (existing !== undefined) {
          const routesFile = file.replace(/\.md$/, '.geojson')
          const withRoutes = config.routes && buildRoutes(analysis.segments, config.timezone) !== null
          const rendered = renderDayFile(date, analysis.segments, analysis, config.timezone, existing, withRoutes ? routesFile : undefined, config.folder)
          if (!rendered.ok) problems.push(`${file}: ${rendered.reason}`)
          else {
            // The route file only follows a day file that is ours: a foreign note leaves its neighbours alone too.
            if (config.routes) await this.writeRoutes(vaultId, routesFile, analysis.segments, config.timezone, written, problems)
            if (rendered.text !== existing) await this.write(vaultId, file, rendered.text, written)
          }
        }

        if (config.dailyNote) {
          const notePath = await this.deps.dailyNotePath(vaultId, date)
          if (notePath !== null) {
            const note = await this.readText(vaultId, notePath, problems)
            // A daily note that does not exist yet is not created: it belongs to the daily-note workflow.
            if (note !== undefined && note !== null) {
              const block = renderDailyBlock(analysis.segments, config.timezone, file.replace(/\.md$/, ''))
              const applied = applyDailyBlock(note, block)
              if (!applied.ok) problems.push(`${notePath}: ${applied.reason}`)
              else if (applied.text !== note) await this.write(vaultId, notePath, applied.text, written)
            }
          }
        }

        await this.planOverviews(vaultId, date, overviews, problems, written)

        setError(state, `day:${date}`, problems.length > 0 ? problems.join(' ') : null)
        if (written.length > 0) this.deps.hooks?.changed?.(vaultId, written)
      })
    } catch (error) {
      setError(state, `day:${date}`, `Schreiben für ${date} fehlgeschlagen: ${reasonOf(error)}`)
      this.deps.onError?.(vaultId, error)
    }
  }

  /** Writes the day's ways as a `.geojson` file; a day without ways empties an older file. */
  private async writeRoutes(
    vaultId: string,
    file: string,
    segments: DaySegment[],
    zone: string,
    written: string[],
    problems: string[],
  ): Promise<void> {
    const routes = buildRoutes(segments, zone)
    const existing = await this.readText(vaultId, file, problems)
    if (existing === undefined) return
    const text = routes === null ? EMPTY_ROUTES : JSON.stringify(routes)
    if (routes === null && (existing === null || existing === EMPTY_ROUTES)) return
    if (existing !== text) await this.write(vaultId, file, text, written)
  }

  /**
   * Gives stays without a name the one already looked up, and starts a lookup in the background for
   * the spots nobody has asked for yet. The write never waits for a geocoder.
   */
  private async applyPlaceNames(vaultId: string, date: string, segments: DaySegment[], problems: string[]): Promise<void> {
    const config = await this.deps.config.get(vaultId)
    const places = (await this.deps.places?.list(vaultId)) ?? []
    const open: Array<Stay> = []
    for (const segment of segments) {
      if (segment.type !== 'stay' || (segment.name !== undefined && segment.name !== '')) continue
      const place = findKnownPlace(places, segment.lat, segment.lon)
      if (place) segment.name = place.name
      else open.push(segment)
    }
    if (!config.placeNames || open.length === 0) return
    const names = this.deps.placeNames
    if (!names) {
      problems.push('Ortsnamen sind an, aber der Server hat keinen Namensdienst.')
      return
    }
    const choice = await names.getGeocoder(vaultId)
    if (!choice) {
      problems.push('Ortsnamen sind an, aber in den Timeline-Einstellungen ist kein Namensdienst gewählt.')
      return
    }
    const known = await names.cache.load(vaultId)
    const missing: Array<{ lat: number; lon: number }> = []
    const learned: KnownPlaceInput[] = []
    for (const segment of open) {
      const found = known[placeKeyOf(choice.kind, segment.lat, segment.lon)]
      if (found === undefined) missing.push({ lat: segment.lat, lon: segment.lon })
      else if (found !== '') {
        segment.name = found
        learned.push({ lat: segment.lat, lon: segment.lon, radius: DEFAULT_PLACE_RADIUS_M, name: found })
      }
    }
    await this.deps.places?.addMany(vaultId, learned)
    if (missing.length > 0) this.startNaming(vaultId, date, choice.kind, choice.geocoder, missing)
  }

  /** Gives unnamed stays the name already looked up (no new lookup), so overviews show places, not coordinates. */
  private async nameFromCache(vaultId: string, segments: DaySegment[]): Promise<void> {
    const places = (await this.deps.places?.list(vaultId)) ?? []
    const open: Stay[] = []
    for (const segment of segments) {
      if (segment.type !== 'stay' || (segment.name !== undefined && segment.name !== '')) continue
      const place = findKnownPlace(places, segment.lat, segment.lon)
      if (place) segment.name = place.name
      else open.push(segment)
    }
    const names = this.deps.placeNames
    if (open.length === 0 || !names || !(await this.deps.config.get(vaultId)).placeNames) return
    const choice = await names.getGeocoder(vaultId)
    if (!choice) return
    const known = await names.cache.load(vaultId)
    for (const segment of open) {
      const found = known[placeKeyOf(choice.kind, segment.lat, segment.lon)]
      if (found) segment.name = found
    }
  }

  /** Looks the spots up one by one (the geocoder paces itself), keeps the answers, and writes the day again. */
  private startNaming(vaultId: string, date: string, kind: string, geocoder: IGeocoder, spots: Array<{ lat: number; lon: number }>): void {
    const key = `${vaultId}|${date}`
    const cache = this.deps.placeNames?.cache
    if (this.naming.has(key) || !cache) return
    this.naming.add(key)
    const state = this.statusOf(vaultId)
    void (async () => {
      setError(state, 'names', null)
      const found: Record<string, string> = {}
      try {
        for (const spot of spots) {
          try {
            const place = await geocoder.reverse({ lat: spot.lat, lon: spot.lon })
            found[placeKeyOf(kind, spot.lat, spot.lon)] = place ? formatPlace(place) : ''
          } catch (error) {
            if (error instanceof GeocoderAuthError || error instanceof GeocoderQuotaError) {
              setError(state, 'names', `Ortsnamen: ${error.message}`)
              break
            }
            if (!(error instanceof GeocoderTransientError)) throw error
            // Not kept in the cache, so the spot is asked for again at the next write.
            setError(state, 'names', `Ortsnamen: ${error.message}`)
          }
        }
        await cache.merge(vaultId, found)
        await this.deps.places?.addMany(
          vaultId,
          spots.flatMap((spot) => {
            const name = found[placeKeyOf(kind, spot.lat, spot.lon)]
            return name ? [{ lat: spot.lat, lon: spot.lon, radius: DEFAULT_PLACE_RADIUS_M, name }] : []
          }),
        )
      } catch (error) {
        setError(state, 'names', `Ortsnamen konnten nicht gesucht werden: ${reasonOf(error)}`)
        this.deps.onError?.(vaultId, error)
      } finally {
        this.naming.delete(key)
      }
      if (Object.keys(found).length > 0) {
        // The kept summary of this day has no names yet.
        this.summaries.delete(key)
        await this.writeDay(vaultId, date)
      }
    })()
  }

  /** What a day adds to an overview. Past days are kept in memory, today is always read again. */
  private async summaryOf(vaultId: string, date: string, minStayMinutes: number, today: string): Promise<DaySummary> {
    const key = `${vaultId}|${date}`
    const cached = this.summaries.get(key)
    if (cached) return cached
    const dropsBefore = this.summaryDrops
    const { points } = await this.deps.points.read(vaultId, date)
    let summary = emptySummary(date)
    if (points.length > 0) {
      const analysis = analyzeDay(points, minStayMinutes * 60_000)
      await this.nameFromCache(vaultId, analysis.segments)
      summary = summarizeDay(date, analysis)
    }
    if (date < today && dropsBefore === this.summaryDrops) {
      if (this.summaries.size > 4000) this.summaries.clear()
      this.summaries.set(key, summary)
    }
    return summary
  }

  /**
   * Writes the week, month and year overview a day belongs to when their interval has passed, and plans
   * the rest for later. A failure is a problem, never a throw.
   */
  private async planOverviews(vaultId: string, date: string, mode: OverviewMode, problems: string[], written: string[]): Promise<void> {
    if (mode === 'skip') return
    const config = await this.deps.config.get(vaultId)
    for (const period of periodsOf(date)) {
      const key = `${vaultId}|${period.id}`
      const waitMs = (this.overviewWrittenAt.get(key) ?? -Infinity) + OVERVIEW_INTERVAL_MS[period.kind] - this.now()
      if (mode === 'now' || waitMs <= 0) {
        const pendingOverview = this.overviewPending.get(key)
        if (pendingOverview) clearTimeout(pendingOverview.timer)
        this.overviewPending.delete(key)
        await this.renderOverview(vaultId, period, config, problems, written)
      } else if (!this.overviewPending.has(key)) {
        const timer = setTimeout(() => {
          this.overviewPending.delete(key)
          // Dropped while off on purpose: the next writeDay plans the overviews again.
          if (this.deps.isActive?.() === false) return
          void this.writeOverviewsNow(vaultId, [period])
        }, waitMs)
        timer.unref?.()
        this.overviewPending.set(key, { period, timer })
      }
    }
  }

  /** Writes the given overviews now, under the vault lock; a timer or a rewrite calls this. */
  private async writeOverviewsNow(vaultId: string, periods: Period[]): Promise<void> {
    const state = this.statusOf(vaultId)
    try {
      await this.locks.runExclusive(vaultId, async () => {
        if (!(await this.guardTarget(vaultId))) return
        const config = await this.deps.config.get(vaultId)
        const problems: string[] = []
        const written: string[] = []
        for (const period of periods) {
          const key = `${vaultId}|${period.id}`
          const pendingOverview = this.overviewPending.get(key)
          if (pendingOverview) clearTimeout(pendingOverview.timer)
          this.overviewPending.delete(key)
          await this.renderOverview(vaultId, period, config, problems, written)
        }
        setError(state, 'overviews', problems.length > 0 ? problems.join(' ') : null)
        if (written.length > 0) this.deps.hooks?.changed?.(vaultId, written)
      })
    } catch (error) {
      setError(state, 'overviews', `Übersichten schreiben fehlgeschlagen: ${reasonOf(error)}`)
      this.deps.onError?.(vaultId, error)
    }
  }

  private async renderOverview(
    vaultId: string,
    period: Period,
    config: OwnTracksConfig,
    problems: string[],
    written: string[],
  ): Promise<void> {
    const today = zoneParts(this.now(), config.timezone).date
    const problemsBefore = problems.length
    try {
      // One after the other: a year is 365 reads, and parallel ones can run out of file handles.
      const summaries: DaySummary[] = []
      for (const d of datesOf(period)) summaries.push(await this.summaryOf(vaultId, d, config.minStayMinutes, today))
      await this.writeOverview(vaultId, config.folder, period, summaries, config.routes, problems, written)
      // A failed write is not stamped, so the next point tries again instead of waiting an hour or a day.
      if (problems.length === problemsBefore) this.overviewWrittenAt.set(`${vaultId}|${period.id}`, this.now())
    } catch (error) {
      problems.push(`Übersicht ${period.id} fehlgeschlagen: ${reasonOf(error)}`)
    }
  }

  private async writeOverview(
    vaultId: string,
    folder: string,
    period: Period,
    summaries: DaySummary[],
    routes: boolean,
    problems: string[],
    written: string[],
  ): Promise<void> {
    await this.ensurePinImages(vaultId, folder, MAX_NUMBERED_PIN, written, problems)
    const file = overviewPath(folder, period)
    const existing = await this.readText(vaultId, file, problems)
    if (existing === undefined) return
    const { block, totals } = renderOverviewBlock(period, summaries, folder, routes)
    let text: string
    if (existing === null) {
      text = newOverviewFile(period, block, totals)
    } else if (!isOwnTracksDayFile(existing)) {
      problems.push(`${file}: An dieser Stelle liegt eine eigene Notiz (ohne "owntracks: true" im Kopf). Sie bleibt unverändert.`)
      return
    } else {
      const replaced = replaceBetween(existing, DAY_START, DAY_END, block)
      if (!replaced.ok) {
        problems.push(`${file}: ${replaced.reason}`)
        return
      }
      text = updateHeader(replaced.text, { km: totals.km, places: totals.places })
    }
    if (text !== existing) await this.write(vaultId, file, text, written)
  }

  /** How many days back the last position is looked for when the day before has no points. */
  private static readonly LOOKBACK_DAYS = 7

  /** The last position before a day: the latest point of the nearest earlier day that has any. */
  private async lastKnownBefore(vaultId: string, date: string) {
    for (let back = 1; back <= OwnTracksService.LOOKBACK_DAYS; back++) {
      const { points } = await this.deps.points.read(vaultId, addDays(date, -back))
      const last = lastPointOf(points)
      if (last) return last
    }
    return null
  }

  /**
   * Reads a file. `undefined` means it could not be read (the reason is added to `problems`), `null`
   * that it does not exist. A failed read never counts as "missing".
   */
  private async readText(vaultId: string, file: string, problems: string[]): Promise<string | null | undefined> {
    try {
      return await this.deps.vault.readText(vaultId, file)
    } catch (error) {
      problems.push(`${file} lässt sich nicht lesen und bleibt unverändert: ${reasonOf(error)}`)
      return undefined
    }
  }

  /** Highest pin image count already checked per vault and folder; the images are rechecked after a restart. */
  private readonly pinImagesChecked = new Map<string, number>()

  /**
   * Keeps the pin images the tables embed (`<folder>/pins/pin-<n>.svg`) in the vault. A missing or
   * changed image is written again; an unreadable one is left alone and reported.
   */
  private async ensurePinImages(vaultId: string, folder: string, count: number, written: string[], problems: string[]): Promise<void> {
    const key = `${vaultId}::${folder}`
    if ((this.pinImagesChecked.get(key) ?? 0) >= count) return
    let complete = true
    for (let n = 1; n <= count; n++) {
      const file = pinFilePath(folder, n)
      if (file === null) continue
      const text = pinFileText(n)
      const existing = await this.readText(vaultId, file, problems)
      if (existing === undefined) {
        complete = false
        continue
      }
      if (existing !== text) {
        // A file there that is not one of our pins is the user's: it is replaced as before, but not silently.
        if (existing !== null && !existing.includes(PIN_MARK)) this.deps.onWarn?.(vaultId, `Eine fremde Datei wird durch ein Pin-Bild ersetzt: ${file}`)
        await this.write(vaultId, file, text, written)
      }
    }
    if (complete) this.pinImagesChecked.set(key, count)
  }

  private async write(vaultId: string, file: string, text: string, written: string[]): Promise<void> {
    await this.deps.vault.writeText(vaultId, file, text)
    this.deps.hooks?.fileWritten?.(vaultId, file, text)
    written.push(file)
  }

  private statusOf(vaultId: string): StatusState {
    let state = this.status.get(vaultId)
    if (!state) {
      state = newStatus()
      this.status.set(vaultId, state)
    }
    return state
  }
}

/** Most failing days kept (and shown) at once; older ones drop out, the points are not affected. */
const MAX_DAY_ERRORS = 3

function setError(state: StatusState, key: string, message: string | null): void {
  if (message === null) {
    state.errors.delete(key)
    return
  }
  // Re-inserted, so the newest failure is last.
  state.errors.delete(key)
  state.errors.set(key, message)
  if (key.startsWith('day:')) {
    const days = [...state.errors.keys()].filter((k) => k.startsWith('day:'))
    for (const old of days.slice(0, Math.max(0, days.length - MAX_DAY_ERRORS))) state.errors.delete(old)
  }
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unbekannter Fehler'
}
