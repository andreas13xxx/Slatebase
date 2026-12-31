/**
 * TimelineService — imports a Google Maps timeline export as one markdown file per day, merges new
 * data into files that already exist, and names the places (optional, in the background).
 *
 * The parsing, merging and writing of a day is pure code in `@slatebase/shared-contracts`. This class
 * only reads and writes the files, in a fixed order, under one lock per vault: two imports on the same
 * vault run one after the other, and a day file that cannot be read is never overwritten.
 */

import {
  TimelineDayUnreadableError,
  applyNames,
  emptyDay,
  groupByDay,
  mergeEntries,
  needsName,
  parseDay,
  parseGoogleTimeline,
  placeKey,
  renderDay,
  renderOverview,
  summarizeDay,
} from '@slatebase/shared-contracts'
import type { DaySummary, ParsedDay, TimelineEntry, TimelinePoint } from '@slatebase/shared-contracts'
import { KeyedMutex } from '../shared/async-mutex.js'
import { TimelineConfigError, TimelineTooManyDaysError, TimelineVaultNotFoundError } from './errors.js'
import { GeocoderAuthError, GeocoderQuotaError, GeocoderTransientError, formatPlace } from './geocoder.js'
import type { IGeocoder } from './geocoder.js'
import type {
  IPlaceCache,
  ITimelineConfigStore,
  ITimelineSecrets,
  ITimelineService,
  ITimelineVaultAccess,
  NamingStatus,
  OwnsVault,
  TimelineActor,
  TimelineConfig,
  TimelineConfigView,
  TimelineGeocoder,
  TimelineHooks,
  TimelineImportResult,
} from './types.js'
import { MAX_IMPORT_DAYS, checkTargetFolder } from './validation.js'
import { routesPathFor, writeRoutesFile } from './routes-file.js'

/** Name of the overview file inside the target folder. */
export const OVERVIEW_FILE_NAME = 'Übersicht.md'

/** Most rows of `rowsInvalid` the result carries. */
const MAX_INVALID_REPORTED = 50

const DAY_FILE = /^(\d{4})\/(\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/

/** Vault path of a day's markdown file. */
export function dayPath(folder: string, date: string): string {
  return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`
}

/** What naming places needs besides the vault. Without it the service never calls a third party. */
export interface TimelineNamingDeps {
  cache: IPlaceCache
  secrets: ITimelineSecrets
  /** Builds the geocoder a setting names; `null` for `none`. Tests pass a fake. */
  createGeocoder: (kind: TimelineGeocoder, apiKey: string | null) => IGeocoder | null
  /** Pause between two lookups per service, in ms (OpenStreetMap allows one request per second). */
  delayMs?: Partial<Record<TimelineGeocoder, number>>
  /** Lets tests skip the pause. */
  sleep?: (ms: number) => Promise<void>
  /** Called when a run ends with an error that is not a single failed place. */
  onError?: (ownerId: string, error: unknown) => void
}

const DEFAULT_DELAY_MS: Record<TimelineGeocoder, number> = { none: 0, osm: 1100, google: 100 }
/** Where the test lookup for a new Google key happens. */
const KEY_TEST_POINT: TimelinePoint = { lat: 52.52, lon: 13.405 }
const MAX_KEY_LENGTH = 300
/** Failed lookups in a row after which a naming run gives up. */
const MAX_TRANSIENT_STREAK = 5
const IDLE_STATUS: NamingStatus = { state: 'idle', done: 0, total: 0, failed: 0, filesChanged: 0 }

/**
 * When the next request to each service may go out, for the whole process. One shared clock per service
 * keeps OpenStreetMap at one request per second even when several vaults name places, a nearby search
 * runs at the same time, or two runs overlap.
 */
const nextSlot = new Map<TimelineGeocoder, number>()

/** Wraps a geocoder so every request waits for its service's shared slot. The slot is taken synchronously. */
function paced(kind: TimelineGeocoder, geocoder: IGeocoder, delay: number, sleep: (ms: number) => Promise<void>): IGeocoder {
  if (delay <= 0) return geocoder
  const waitTurn = async (): Promise<void> => {
    const now = Date.now()
    const at = Math.max(now, nextSlot.get(kind) ?? 0)
    nextSlot.set(kind, at + delay)
    if (at > now) await sleep(at - now)
  }
  return {
    reverse: async (point) => { await waitTurn(); return geocoder.reverse(point) },
    nearby: async (point, query) => { await waitTurn(); return geocoder.nearby(point, query) },
  }
}

/** Message of a caught value, for a reason shown to the user. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : 'unbekannter Fehler'
}

const realSleep = (ms: number): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface DayFile {
  file: string
  day: ParsedDay
}

export class TimelineService implements ITimelineService {
  private readonly locks = new KeyedMutex()
  /** Naming progress per user (a user has one timeline, in one target vault). */
  private readonly naming = new Map<string, NamingStatus>()

  /**
   * Settings and the Google key belong to the user, the day files to the vault the user chose. Every
   * call names the user; the vault comes from the saved settings and must be one the user owns.
   *
   * @param ownsVault — checks the target vault on every use; without it the vault is trusted (tests only)
   */
  constructor(
    private readonly config: ITimelineConfigStore,
    private readonly vault: ITimelineVaultAccess,
    private readonly hooks: TimelineHooks = {},
    private readonly namingDeps?: TimelineNamingDeps,
    private readonly ownsVault?: OwnsVault,
  ) {}

  /**
   * The user's settings together with the vault they write into.
   *
   * @throws TimelineConfigError — no vault chosen yet
   * @throws TimelineVaultNotFoundError — the chosen vault is gone or not the user's own
   */
  async target(ownerId: string): Promise<{ vaultId: string; cfg: TimelineConfig }> {
    const cfg = await this.config.get(ownerId)
    if (cfg.vaultId === null) throw new TimelineConfigError('Wähle zuerst einen eigenen Vault als Ziel.')
    if (this.ownsVault && !this.ownsVault(ownerId, cfg.vaultId)) throw new TimelineVaultNotFoundError()
    return { vaultId: cfg.vaultId, cfg }
  }

  /** Runs `fn` under the vault's timeline lock (the one imports, naming and edits write under). */
  withLock<T>(vaultId: string, fn: () => Promise<T>): Promise<T> {
    return this.locks.runExclusive(vaultId, fn)
  }

  async getConfig(ownerId: string): Promise<TimelineConfigView> {
    const cfg = await this.config.get(ownerId)
    const key = this.namingDeps ? await this.namingDeps.secrets.getGoogleKey(ownerId) : null
    return { ...cfg, googleKeySet: key !== null }
  }

  async setConfig(ownerId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfigView> {
    const next: Partial<TimelineConfig> = {}
    if (patch.vaultId !== undefined) {
      // Unknown and foreign vaults look the same: no hint which ids exist.
      if (patch.vaultId === null) next.vaultId = null
      else if (this.ownsVault && !this.ownsVault(ownerId, patch.vaultId)) throw new TimelineVaultNotFoundError()
      else next.vaultId = patch.vaultId
    }
    if (patch.targetFolder !== undefined) {
      const checked = checkTargetFolder(patch.targetFolder)
      if (!checked.ok) throw new TimelineConfigError(checked.reason)
      next.targetFolder = checked.folder
    }
    if (patch.geocoder !== undefined) {
      if (patch.geocoder !== 'none' && !this.namingDeps) {
        throw new TimelineConfigError('Ortsnamen sind auf diesem Server nicht eingerichtet')
      }
      if (patch.geocoder === 'google' && (await this.namingDeps?.secrets.getGoogleKey(ownerId)) == null) {
        throw new TimelineConfigError('Für Google Places fehlt der Schlüssel. Speichere zuerst den Schlüssel.')
      }
      next.geocoder = patch.geocoder
    }
    if (patch.routes !== undefined) next.routes = patch.routes
    await this.config.patch(ownerId, next)
    return this.getConfig(ownerId)
  }

  // ─── Import ────────────────────────────────────────────────────────────────

  async importExport(ownerId: string, json: unknown, actor: TimelineActor): Promise<TimelineImportResult> {
    const { vaultId, cfg } = await this.target(ownerId)
    const parsed = parseGoogleTimeline(json)
    const days = groupByDay(parsed.entries)
    if (days.size > MAX_IMPORT_DAYS) throw new TimelineTooManyDaysError(days.size, MAX_IMPORT_DAYS)

    const result: TimelineImportResult = {
      daysCreated: 0,
      daysUpdated: 0,
      daysUnchanged: 0,
      daysSkipped: [],
      entriesAdded: 0,
      entriesSkipped: 0,
      rowsInvalid: parsed.invalid.slice(0, MAX_INVALID_REPORTED),
      rowsInvalidTotal: parsed.invalid.length,
      rowsIgnored: parsed.ignored,
    }

    const folder = cfg.targetFolder

    await this.locks.runExclusive(vaultId, async () => {
      for (const date of [...days.keys()].sort()) {
        await this.importDay(vaultId, cfg, date, days.get(date) ?? [], result)
      }
      if (result.daysCreated + result.daysUpdated > 0) {
        const skipped = await this.writeOverview(vaultId, folder)
        if (skipped !== null) result.overviewSkipped = skipped
      }
    })

    if (result.daysCreated + result.daysUpdated > 0) {
      this.hooks.imported?.(vaultId, result, folder, actor)
      if (cfg.geocoder !== 'none' && this.namingDeps) {
        // Names come in the background; the import has already answered.
        void this.startNaming(ownerId).catch((error: unknown) => this.namingDeps?.onError?.(ownerId, error))
      }
    }
    return result
  }

  // ─── Google key ────────────────────────────────────────────────────────────

  /**
   * Checks a Google Places key with one real request, then stores it encrypted.
   * The key is never part of a returned value, an error message or a log.
   *
   * @throws TimelineConfigError — empty key, Google refuses it, or the check could not run
   */
  async setGoogleKey(ownerId: string, key: string): Promise<void> {
    const deps = this.requireNaming()
    const clean = key.trim()
    if (clean === '' || clean.length > MAX_KEY_LENGTH || /\s/.test(clean)) {
      throw new TimelineConfigError('Der Schlüssel ist leer, zu lang oder enthält Leerzeichen')
    }
    try {
      await deps.createGeocoder('google', clean)?.reverse(KEY_TEST_POINT)
    } catch (error) {
      if (error instanceof GeocoderAuthError) throw new TimelineConfigError(`Der Schlüssel funktioniert nicht: ${error.message}`)
      if (error instanceof GeocoderQuotaError || error instanceof GeocoderTransientError) {
        throw new TimelineConfigError(`Der Schlüssel konnte nicht geprüft werden: ${error.message}`)
      }
      throw error
    }
    await deps.secrets.setGoogleKey(ownerId, clean)
  }

  /** Removes the key. If Google was the chosen service, naming is switched off. */
  async removeGoogleKey(ownerId: string): Promise<void> {
    const deps = this.requireNaming()
    await deps.secrets.deleteGoogleKey(ownerId)
    if ((await this.config.get(ownerId)).geocoder === 'google') await this.config.patch(ownerId, { geocoder: 'none' })
  }

  // ─── Naming places ─────────────────────────────────────────────────────────

  getNamingStatus(ownerId: string): NamingStatus {
    return { ...(this.naming.get(ownerId) ?? IDLE_STATUS) }
  }

  /**
   * Starts looking up names for the unnamed places of the user's timeline, in the background. Returns at once.
   * A run that is already going is not started twice.
   *
   * @throws TimelineConfigError — naming is off, or the key is missing
   */
  async startNaming(ownerId: string): Promise<NamingStatus> {
    const deps = this.requireNaming()
    const previous = this.naming.get(ownerId)
    if (previous?.state === 'running') return { ...previous }

    // Claim the run before the first await, so two triggers at once cannot both start one.
    const status: NamingStatus = { state: 'running', done: 0, total: 0, failed: 0, filesChanged: 0 }
    this.naming.set(ownerId, status)
    let vaultId: string
    let cfg: TimelineConfig
    let geocoder: IGeocoder
    try {
      ;({ vaultId, cfg } = await this.target(ownerId))
      if (cfg.geocoder === 'none') throw new TimelineConfigError('Ortsnamen sind ausgeschaltet')
      const key = cfg.geocoder === 'google' ? await deps.secrets.getGoogleKey(ownerId) : null
      if (cfg.geocoder === 'google' && key === null) throw new TimelineConfigError('Für Google Places fehlt der Schlüssel')
      const raw = deps.createGeocoder(cfg.geocoder, key)
      if (!raw) throw new TimelineConfigError('Ortsnamen sind ausgeschaltet')
      geocoder = this.pace(cfg.geocoder, raw, deps)
    } catch (error) {
      if (previous) this.naming.set(ownerId, previous)
      else this.naming.delete(ownerId)
      throw error
    }

    void this.runNaming(vaultId, cfg, geocoder, status, deps).catch((error: unknown) => {
      status.state = 'error'
      status.error = 'Das Benennen ist an einem unerwarteten Fehler gescheitert.'
      deps.onError?.(ownerId, error)
    })
    return { ...status }
  }

  private pace(kind: TimelineGeocoder, geocoder: IGeocoder, deps: TimelineNamingDeps): IGeocoder {
    return paced(kind, geocoder, deps.delayMs?.[kind] ?? DEFAULT_DELAY_MS[kind], deps.sleep ?? realSleep)
  }

  private requireNaming(): TimelineNamingDeps {
    if (!this.namingDeps) throw new TimelineConfigError('Ortsnamen sind auf diesem Server nicht eingerichtet')
    return this.namingDeps
  }

  private async runNaming(
    vaultId: string,
    cfg: TimelineConfig,
    geocoder: IGeocoder,
    status: NamingStatus,
    deps: TimelineNamingDeps,
  ): Promise<void> {
    const kind = cfg.geocoder
    const prefix = `${kind}:`

    // 1. Which places want a name (home and work never do).
    const wanted = new Map<string, TimelinePoint>()
    await this.locks.runExclusive(vaultId, async () => {
      for (const { day } of (await this.readDays(vaultId, cfg.targetFolder)).days) {
        for (const e of day.entries) if (needsName(e) && e.point) wanted.set(placeKey(e.point), e.point)
      }
    })
    status.total = wanted.size

    // 2. Look them up, outside the lock: this is the slow part.
    const known = await deps.cache.load(vaultId)
    let pending: Record<string, string> = {}
    let transientStreak = 0
    for (const [key, point] of [...wanted].sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (known[prefix + key] !== undefined) {
        status.done += 1
        continue
      }
      try {
        const place = await geocoder.reverse(point)
        const name = place ? formatPlace(place) : ''
        known[prefix + key] = name
        pending[prefix + key] = name
        status.done += 1
        transientStreak = 0
        if (Object.keys(pending).length >= 10) {
          await deps.cache.merge(vaultId, pending)
          pending = {}
        }
      } catch (error) {
        if (error instanceof GeocoderAuthError || error instanceof GeocoderQuotaError) {
          status.error = error.message
          break
        }
        if (!(error instanceof GeocoderTransientError)) throw error
        status.failed += 1
        transientStreak += 1
        if (transientStreak >= MAX_TRANSIENT_STREAK) {
          // The service is down or unreachable: going on would take the timeout per remaining place.
          status.error = 'Der Dienst ist nicht erreichbar. Der Lauf wurde abgebrochen, versuche es später noch einmal.'
          break
        }
      }
    }
    await deps.cache.merge(vaultId, pending)

    // 3. Write the names, one write per day file.
    const lookup = (key: string): string | undefined => {
      const name = known[prefix + key]
      return name === undefined || name === '' ? undefined : name
    }
    await this.locks.runExclusive(vaultId, async () => {
      for (const { file, day } of (await this.readDays(vaultId, cfg.targetFolder)).days) {
        if (applyNames(day.entries, lookup) === 0) continue
        const markdown = renderDay(day, cfg.routes ? routesPathFor(file) : undefined)
        try {
          await this.vault.writeText(vaultId, file, markdown)
        } catch (error) {
          // A day that cannot be written must not keep the names from all the others.
          status.failed += 1
          status.error ??= `Eine Tagesdatei lässt sich nicht schreiben (${file}): ${errorText(error)}`
          continue
        }
        this.hooks.fileWritten?.(vaultId, file, markdown)
        status.filesChanged += 1
        try {
          await writeRoutesFile(this.vault, vaultId, file, day.entries, cfg.routes)
        } catch (error) {
          status.error ??= `Die Routen-Datei zu ${file} lässt sich nicht schreiben: ${errorText(error)}`
        }
      }
      if (status.filesChanged > 0) {
        const skipped = await this.writeOverview(vaultId, cfg.targetFolder)
        if (skipped !== null) status.error ??= skipped
      }
    })
    if (status.filesChanged > 0) this.hooks.namesApplied?.(vaultId, cfg.targetFolder, status.filesChanged)
    status.state = status.error === undefined ? 'done' : 'error'
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private async importDay(
    vaultId: string,
    cfg: TimelineConfig,
    date: string,
    entries: TimelineEntry[],
    result: TimelineImportResult,
  ): Promise<void> {
    const file = dayPath(cfg.targetFolder, date)
    let existing: string | null
    try {
      existing = await this.vault.readText(vaultId, file)
    } catch (error) {
      // A file that cannot be read (locked, too large, a folder with that name) is not a missing file:
      // the day is left alone and the reason is told. The other days go on.
      result.daysSkipped.push({ date, reason: `Die Datei lässt sich nicht lesen: ${errorText(error)}` })
      return
    }

    let day = emptyDay(date)
    if (existing !== null) {
      try {
        day = parseDay(existing, date)
      } catch (error) {
        if (!(error instanceof TimelineDayUnreadableError)) throw error
        result.daysSkipped.push({ date, reason: error.message })
        return
      }
      if (day.date !== date) {
        result.daysSkipped.push({ date, reason: `Das Datum im Kopfbereich (${day.date}) passt nicht zum Dateinamen.` })
        return
      }
    }

    const merged = mergeEntries(day.entries, entries, day.tombstones)
    result.entriesSkipped += merged.skipped
    if (existing !== null && merged.added === 0) {
      result.daysUnchanged += 1
      // A route file that failed last time is not made by the merge any more: write it now if it is missing.
      if (cfg.routes) await this.retryRoutes(vaultId, file, day.entries, date, result)
      return
    }

    day.entries = merged.entries
    const markdown = renderDay(day, cfg.routes ? routesPathFor(file) : undefined)
    try {
      await this.vault.writeText(vaultId, file, markdown)
    } catch (error) {
      // One day that cannot be written (locked, a folder in the way) must not stop the other days,
      // and the days already written still have to reach the hooks (link index, activity).
      result.daysSkipped.push({ date, reason: `Die Datei lässt sich nicht schreiben: ${errorText(error)}` })
      return
    }
    this.hooks.fileWritten?.(vaultId, file, markdown)
    result.entriesAdded += merged.added
    if (existing === null) result.daysCreated += 1
    else result.daysUpdated += 1
    try {
      await writeRoutesFile(this.vault, vaultId, file, day.entries, cfg.routes)
    } catch (error) {
      (result.routesSkipped ??= []).push({ date, reason: `Der Tag ist geschrieben, die Routen-Datei nicht: ${errorText(error)}. Der nächste Import schreibt sie nach.` })
    }
  }

  /** Writes the route file of an unchanged day when it is missing. A failure is reported, never thrown. */
  private async retryRoutes(vaultId: string, file: string, entries: TimelineEntry[], date: string, result: TimelineImportResult): Promise<void> {
    try {
      if ((await this.vault.readText(vaultId, routesPathFor(file))) === null) {
        await writeRoutesFile(this.vault, vaultId, file, entries, true)
      }
    } catch (error) {
      (result.routesSkipped ??= []).push({ date, reason: `Die Routen-Datei lässt sich nicht schreiben: ${errorText(error)}. Der nächste Import versucht es noch einmal.` })
    }
  }

  /**
   * Every readable day file below the folder, parsed. A file that is not a timeline day is skipped.
   * A day file that exists but could not be read (locked, too large) is listed in `unreadable`:
   * it is not the same as a file that is not there.
   */
  private async readDays(vaultId: string, folder: string): Promise<{ days: DayFile[]; unreadable: string[] }> {
    const days: DayFile[] = []
    const unreadable: string[] = []
    for (const file of await this.vault.listFiles(vaultId, folder)) {
      const m = DAY_FILE.exec(file.slice(folder.length + 1))
      if (!m?.[3]) continue
      let text: string | null
      try {
        text = await this.vault.readText(vaultId, file)
      } catch {
        unreadable.push(file)
        continue
      }
      if (text === null) continue
      try {
        days.push({ file, day: parseDay(text, m[3]) })
      } catch (error) {
        if (!(error instanceof TimelineDayUnreadableError)) throw error
      }
    }
    return { days, unreadable }
  }

  /**
   * Rebuilds the overview. Call it while holding the vault's lock (`withLock`).
   * Returns why it was left alone, or null when it was written.
   */
  rebuildOverview(vaultId: string, folder: string): Promise<string | null> {
    return this.writeOverview(vaultId, folder)
  }

  /** The geocoder the user chose, or null for none (or when the key is gone). */
  async getGeocoder(ownerId: string): Promise<IGeocoder | null> {
    return (await this.getChosenGeocoder(ownerId))?.geocoder ?? null
  }

  /** Like {@link getGeocoder}, with the service's name (it is part of a place-cache key). */
  async getChosenGeocoder(ownerId: string): Promise<{ kind: 'osm' | 'google'; geocoder: IGeocoder } | null> {
    const deps = this.namingDeps
    if (!deps) return null
    const cfg = await this.config.get(ownerId)
    if (cfg.geocoder === 'none') return null
    const key = cfg.geocoder === 'google' ? await deps.secrets.getGoogleKey(ownerId) : null
    if (cfg.geocoder === 'google' && key === null) return null
    const raw = deps.createGeocoder(cfg.geocoder, key)
    return raw ? { kind: cfg.geocoder, geocoder: this.pace(cfg.geocoder, raw, deps) } : null
  }

  /**
   * Rebuilds the overview from every readable day file below the folder. A file at that path that the
   * timeline did not write (no `timeline-overview: true`) is never overwritten; the reason is returned.
   */
  private async writeOverview(vaultId: string, folder: string): Promise<string | null> {
    const target = `${folder}/${OVERVIEW_FILE_NAME}`
    try {
      let existing: string | null
      try {
        existing = await this.vault.readText(vaultId, target)
      } catch (error) {
        return `${OVERVIEW_FILE_NAME} lässt sich nicht lesen und bleibt unverändert: ${errorText(error)}`
      }
      if (existing !== null && !isTimelineOverview(existing)) {
        return `${OVERVIEW_FILE_NAME} ist eine eigene Notiz (ohne "timeline-overview: true") und bleibt unverändert.`
      }
      const { days, unreadable } = await this.readDays(vaultId, folder)
      if (unreadable.length > 0) {
        // Rebuilding from the readable days would drop the others from the overview without a word.
        return `${OVERVIEW_FILE_NAME} bleibt unverändert: ${unreadable.length} Tag(e) lassen sich nicht lesen (z. B. ${unreadable[0]}).`
      }
      const summaries: DaySummary[] = days.map(({ day }) => summarizeDay(day.date, day.entries))
      const markdown = renderOverview(summaries, (date) => dayPath(folder, date).replace(/\.md$/, ''))
      await this.vault.writeText(vaultId, target, markdown)
      this.hooks.fileWritten?.(vaultId, target, markdown)
      return null
    } catch (error) {
      // The day files are already written; a failing overview must not turn that into an error.
      return `${OVERVIEW_FILE_NAME} konnte nicht geschrieben werden: ${errorText(error)}`
    }
  }
}

/** True when the text's frontmatter says the timeline wrote it. */
function isTimelineOverview(text: string): boolean {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  return fm !== null && /^timeline-overview:\s*true\s*$/m.test(fm[1] ?? '')
}
