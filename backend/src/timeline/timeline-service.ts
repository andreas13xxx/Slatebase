/**
 * TimelineService — imports a Google Maps timeline export as one markdown file per day and
 * merges new data into files that already exist.
 *
 * The parsing, merging and writing of a day is pure code in `@slatebase/shared-contracts`. This class
 * only reads and writes the files, in a fixed order, under one lock per vault: two imports on the same
 * vault run one after the other, and a day file that cannot be read is never overwritten.
 */

import {
  TimelineDayUnreadableError,
  buildGeoJson,
  emptyDay,
  groupByDay,
  mergeEntries,
  parseDay,
  parseGoogleTimeline,
  renderDay,
  renderOverview,
  summarizeDay,
} from '@slatebase/shared-contracts'
import type { DaySummary, TimelineEntry } from '@slatebase/shared-contracts'
import { KeyedMutex } from '../shared/async-mutex.js'
import { TimelineConfigError, TimelineTooManyDaysError } from './errors.js'
import type { ITimelineConfigStore, ITimelineService, ITimelineVaultAccess, TimelineActor, TimelineConfig, TimelineHooks, TimelineImportResult } from './types.js'
import { MAX_IMPORT_DAYS, checkTargetFolder } from './validation.js'

/** Name of the overview file inside the target folder. */
export const OVERVIEW_FILE_NAME = 'Übersicht.md'

/** Most rows of `rowsInvalid` the result carries. */
const MAX_INVALID_REPORTED = 50

const DAY_FILE = /^(\d{4})\/(\d{2})\/(\d{4}-\d{2}-\d{2})\.md$/

/** Vault path of a day's markdown file. */
export function dayPath(folder: string, date: string): string {
  return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`
}

export class TimelineService implements ITimelineService {
  private readonly locks = new KeyedMutex()

  constructor(
    private readonly config: ITimelineConfigStore,
    private readonly vault: ITimelineVaultAccess,
    private readonly hooks: TimelineHooks = {},
  ) {}

  getConfig(vaultId: string): Promise<TimelineConfig> {
    return this.config.get(vaultId)
  }

  async setConfig(vaultId: string, patch: Partial<TimelineConfig>): Promise<TimelineConfig> {
    const next: Partial<TimelineConfig> = {}
    if (patch.targetFolder !== undefined) {
      const checked = checkTargetFolder(patch.targetFolder)
      if (!checked.ok) throw new TimelineConfigError(checked.reason)
      next.targetFolder = checked.folder
    }
    if (patch.geocoder !== undefined) next.geocoder = patch.geocoder
    if (patch.routes !== undefined) next.routes = patch.routes
    return this.config.patch(vaultId, next)
  }

  async importExport(vaultId: string, json: unknown, actor: TimelineActor): Promise<TimelineImportResult> {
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

    const cfg = await this.config.get(vaultId)
    const folder = cfg.targetFolder

    await this.locks.runExclusive(vaultId, async () => {
      for (const date of [...days.keys()].sort()) {
        await this.importDay(vaultId, cfg, date, days.get(date) ?? [], result)
      }
      if (result.daysCreated + result.daysUpdated > 0) await this.writeOverview(vaultId, folder)
    })

    if (result.daysCreated + result.daysUpdated > 0) this.hooks.imported?.(vaultId, result, folder, actor)
    return result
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
    const existing = await this.vault.readText(vaultId, file)

    let day = emptyDay(date)
    if (existing !== null) {
      try {
        day = parseDay(existing, date)
      } catch (error) {
        if (!(error instanceof TimelineDayUnreadableError)) throw error
        result.daysSkipped.push({ date, reason: error.message })
        return
      }
    }

    const merged = mergeEntries(day.entries, entries, day.tombstones)
    result.entriesAdded += merged.added
    result.entriesSkipped += merged.skipped
    if (existing !== null && merged.added === 0) {
      result.daysUnchanged += 1
      return
    }

    day.entries = merged.entries
    const geojsonPath = cfg.routes ? file.replace(/\.md$/, '.geojson') : undefined
    const markdown = renderDay(day, geojsonPath)
    await this.vault.writeText(vaultId, file, markdown)
    this.hooks.fileWritten?.(vaultId, file, markdown)
    if (geojsonPath !== undefined) {
      const geo = buildGeoJson(day.entries)
      if (geo) await this.vault.writeText(vaultId, geojsonPath, JSON.stringify(geo))
    }
    if (existing === null) result.daysCreated += 1
    else result.daysUpdated += 1
  }

  /** Rebuilds the overview from every readable day file below the folder. */
  private async writeOverview(vaultId: string, folder: string): Promise<void> {
    const summaries: DaySummary[] = []
    for (const file of await this.vault.listFiles(vaultId, folder)) {
      const rel = file.slice(folder.length + 1)
      const m = DAY_FILE.exec(rel)
      if (!m?.[3]) continue
      const text = await this.vault.readText(vaultId, file)
      if (text === null) continue
      try {
        const day = parseDay(text, m[3])
        summaries.push(summarizeDay(day.date, day.entries))
      } catch (error) {
        if (!(error instanceof TimelineDayUnreadableError)) throw error
      }
    }
    const target = `${folder}/${OVERVIEW_FILE_NAME}`
    const markdown = renderOverview(summaries, (date) => dayPath(folder, date).replace(/\.md$/, ''))
    await this.vault.writeText(vaultId, target, markdown)
    this.hooks.fileWritten?.(vaultId, target, markdown)
  }
}
