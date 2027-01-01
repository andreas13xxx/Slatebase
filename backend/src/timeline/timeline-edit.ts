/**
 * TimelineEditor — change one day of a timeline by hand: another place, another means of transport,
 * delete an entry, add one. The markdown file stays the only source of truth: every change reads the
 * day file, applies the change with the shared pure code, and writes the file again, under the same
 * per-vault lock as imports.
 *
 * A change names the version of the file it was made on (`etag`). If the file changed meanwhile
 * (another tab, an import, an editor) the change is refused with a conflict instead of overwriting.
 */

import crypto from 'node:crypto'
import {
  TimelineDayUnreadableError,
  buildEntry,
  emptyDay,
  entryKey,
  parseDay,
  patchEntry,
  removeEntry,
  renderDay,
  localOf,
  dayOffset,
  tombstoneKey,
} from '@slatebase/shared-contracts'
import type { EntryPatch, NewEntry, ParsedDay, TimelineEntry, TimelineMode, TimelinePoint } from '@slatebase/shared-contracts'
import { TimelineConfigError } from './errors.js'
import { formatPlace } from './geocoder.js'
import type { IGeocoder } from './geocoder.js'
import type { ITimelineVaultAccess, TimelineActor, TimelineConfig } from './types.js'
import { dayPath } from './timeline-service.js'
import { routesPathFor, writeRoutesFile } from './routes-file.js'

/** The file changed since the client read it. */
export class TimelineConflictError extends Error {
  public readonly code = 'CONFLICT'

  constructor() {
    super('Der Tag wurde inzwischen geändert (in einem anderen Tab, durch einen Import oder von Hand). Lade ihn neu und mache die Änderung noch einmal.')
    this.name = 'TimelineConflictError'
  }
}

/** The day or the entry does not exist. */
export class TimelineNotFoundError extends Error {
  public readonly code = 'NOT_FOUND'

  constructor(message: string) {
    super(message)
    this.name = 'TimelineNotFoundError'
  }
}

/** Version marker of a day that has no file yet. */
export const NO_FILE_ETAG = 'none'

/** An entry as a client sees it. */
export interface TimelineEntryView {
  key: string
  kind: 'visit' | 'trip'
  /** Local `HH:mm`. */
  startTime: string
  endTime: string
  /** The end is on a later day. */
  endNextDay: boolean
  name: string
  semantic: 'home' | 'work' | 'other' | null
  point: TimelinePoint | null
  mode: TimelineMode | null
  distanceM: number | null
  from: TimelinePoint | null
  to: TimelinePoint | null
  edited: boolean
}

export interface TimelineDayView {
  date: string
  exists: boolean
  etag: string
  entries: TimelineEntryView[]
}

/** A place a person can pick for a stay. */
export interface TimelinePlaceChoice {
  label: string
  name: string
  point: TimelinePoint
}

/** What the editor needs from the service and the composition root. */
export interface TimelineEditorDeps {
  /** The user's settings and the own vault they write into (throws when none is chosen or it is not theirs). */
  target: (ownerId: string) => Promise<{ vaultId: string; cfg: TimelineConfig }>
  vault: ITimelineVaultAccess
  withLock: <T>(vaultId: string, fn: () => Promise<T>) => Promise<T>
  /** Rebuilds the overview. Called under the lock. */
  /** Returns why the overview was left alone, or null when it was written. */
  rebuildOverview: (vaultId: string, folder: string) => Promise<string | null>
  /** The geocoder the user chose, or null for none. */
  getGeocoder: (ownerId: string) => Promise<IGeocoder | null>
  hooks: {
    fileWritten?: (vaultId: string, filePath: string, content: string) => void
    dayEdited?: (vaultId: string, filePath: string, actor: TimelineActor) => void
  }
}

const etagOf = (text: string): string => crypto.createHash('sha256').update(text).digest('hex').slice(0, 24)

function toView(e: TimelineEntry, date: string): TimelineEntryView {
  const end = localOf(e.end, e.endMs)
  return {
    key: entryKey(e),
    kind: e.kind,
    startTime: e.sortKey,
    endTime: end.time,
    endNextDay: end.date !== date,
    name: e.name ?? '',
    semantic: e.semantic ?? null,
    point: e.point ?? null,
    mode: e.mode ?? null,
    distanceM: e.distanceM ?? null,
    from: e.from ?? null,
    to: e.to ?? null,
    edited: e.edited,
  }
}

/** What the routes use of the editor. */
export type ITimelineEditor = Pick<TimelineEditor, 'listDays' | 'getDay' | 'patch' | 'remove' | 'add' | 'nearby'>

export class TimelineEditor {
  constructor(private readonly deps: TimelineEditorDeps) {}

  /** Dates (newest last) that have a day file. */
  async listDays(ownerId: string): Promise<string[]> {
    const { vaultId, cfg: { targetFolder } } = await this.deps.target(ownerId)
    const dates: string[] = []
    for (const file of await this.deps.vault.listFiles(vaultId, targetFolder)) {
      const m = /^(\d{4})\/(\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/.exec(file.slice(targetFolder.length + 1))
      if (m?.[3]) dates.push(m[3])
    }
    return dates.sort()
  }

  async getDay(ownerId: string, date: string): Promise<TimelineDayView> {
    const { vaultId, cfg } = await this.deps.target(ownerId)
    const text = await this.deps.vault.readText(vaultId, dayPath(cfg.targetFolder, date))
    if (text === null) return { date, exists: false, etag: NO_FILE_ETAG, entries: [] }
    const day = parseDay(text, date)
    return { date, exists: true, etag: etagOf(text), entries: day.entries.map((e) => toView(e, date)) }
  }

  /** Changes the place of a stay or the means of transport of a trip. */
  async patch(ownerId: string, date: string, key: string, patch: EntryPatch, etag: string, actor: TimelineActor): Promise<TimelineDayView> {
    return this.change(ownerId, date, etag, actor, (day) => {
      const entry = day.entries.find((e) => entryKey(e) === key)
      if (!entry) throw new TimelineNotFoundError('Diesen Eintrag gibt es nicht mehr.')
      if (entry.kind === 'visit' && patch.name !== undefined && entry.semantic !== undefined && entry.semantic !== 'other') {
        throw new TimelineConfigError('Zuhause und Arbeit haben feste Namen und lassen sich nicht umbenennen. Ändere den Ort oder lege einen neuen Aufenthalt an.')
      }
      if (!patchEntry(entry, patch)) throw new TimelineConfigError('Diese Änderung passt nicht zu dieser Art von Eintrag.')
    })
  }

  async remove(ownerId: string, date: string, key: string, etag: string, actor: TimelineActor): Promise<TimelineDayView> {
    return this.change(ownerId, date, etag, actor, (day) => {
      if (!removeEntry(day, key)) throw new TimelineNotFoundError('Diesen Eintrag gibt es nicht mehr.')
    })
  }

  async add(ownerId: string, date: string, data: NewEntry, etag: string, actor: TimelineActor): Promise<TimelineDayView> {
    return this.change(ownerId, date, etag, actor, (day) => {
      const built = buildEntry(date, data, dayOffset(date, day.entries))
      if (typeof built === 'string') throw new TimelineConfigError(built)
      const key = entryKey(built)
      if (day.entries.some((e) => entryKey(e) === key)) {
        throw new TimelineConfigError('Zu dieser Anfangszeit gibt es schon einen Eintrag dieser Art.')
      }
      // Someone adds back what they once deleted: the tombstone must not hide it again.
      day.tombstones = day.tombstones.filter((t) => tombstoneKey(t) !== key)
      day.entries.push(built)
    })
  }

  /** Places near a point (nearest first). Without a service chosen there is nothing to ask. */
  async nearby(ownerId: string, point: TimelinePoint, query?: string): Promise<TimelinePlaceChoice[]> {
    const geocoder = await this.deps.getGeocoder(ownerId)
    if (!geocoder) throw new TimelineConfigError('Die Suche in der Nähe braucht einen Ortsnamen-Dienst. Wähle ihn in den Einstellungen.')
    const found = await geocoder.nearby(point, query)
    return found.flatMap((p) => (p.point ? [{ label: formatPlace(p), name: formatPlace(p), point: p.point }] : []))
  }

  // ─── Internals ─────────────────────────────────────────────────────────────

  private async change(
    ownerId: string,
    date: string,
    etag: string,
    actor: TimelineActor,
    apply: (day: ParsedDay) => void,
  ): Promise<TimelineDayView> {
    const { vaultId } = await this.deps.target(ownerId)
    return this.deps.withLock(vaultId, async () => {
      // Read again under the lock: an import or another edit may have changed the settings meanwhile.
      const again = await this.deps.target(ownerId)
      if (again.vaultId !== vaultId) throw new TimelineConflictError()
      const { cfg } = again
      const file = dayPath(cfg.targetFolder, date)
      const text = await this.deps.vault.readText(vaultId, file)
      if ((text === null ? NO_FILE_ETAG : etagOf(text)) !== etag) throw new TimelineConflictError()

      let day: ParsedDay
      if (text === null) day = emptyDay(date)
      else {
        try {
          day = parseDay(text, date)
        } catch (error) {
          if (error instanceof TimelineDayUnreadableError) throw new TimelineConfigError(`Der Tag lässt sich nicht lesen: ${error.message}`)
          throw error
        }
      }
      apply(day)

      const markdown = renderDay(day, cfg.routes ? routesPathFor(file) : undefined)
      await this.deps.vault.writeText(vaultId, file, markdown)
      this.deps.hooks.fileWritten?.(vaultId, file, markdown)
      await writeRoutesFile(this.deps.vault, vaultId, file, day.entries, cfg.routes)
      await this.deps.rebuildOverview(vaultId, cfg.targetFolder)
      this.deps.hooks.dayEdited?.(vaultId, file, actor)
      // Read back what was written, so the view shows the rows in file order.
      return { date, exists: true, etag: etagOf(markdown), entries: parseDay(markdown, date).entries.map((e) => toView(e, date)) }
    })
  }
}
