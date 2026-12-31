import crypto from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, appendFile, readFile, writeFile, readdir, unlink, rename } from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import type {
  IActivityService,
  ActivityEvent,
  ActivityEventInput,
  ActivityEventType,
  ActivityQuery,
  ActivityPage,
  ActivityDayCount,
  ActivityDailyCountsQuery,
} from './types.js'
import { MAX_ACTIVITY_EVENTS_PER_VAULT } from './types.js'
import { isNodeError } from '../shared/fs-utils.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isMissing } from '../shared/fs-retry.js'

/**
 * Resolves a vault ID to its data directory path.
 * Same shape as the trash/version services use.
 */
export type VaultPathResolver = (vaultId: string) => string

/** Coalescing window for rapid `note.edited` events (frozen decision D1). */
const EDIT_COALESCE_WINDOW_MS = 60_000

/** Picks the `timestamp` out of one JSONL line without parsing the whole event. */
const TIMESTAMP_PATTERN = /"timestamp":"([^"]+)"/

/**
 * Coalescing window for `note.edited` events written by OwnTracks. The phone reports about once a
 * minute, so the 60 s window would give one event per minute; 30 minutes gives one event per
 * stretch of tracking and a new one after a pause.
 */
const OWNTRACKS_EDIT_COALESCE_WINDOW_MS = 30 * 60_000

/** Open coalescing windows tolerated before expired ones are swept out. */
const MAX_OPEN_EDIT_WINDOWS = 500

/** Default page size cap for reads. */
const MAX_QUERY_LIMIT = 1000

/** An open coalescing window for one (vaultId, path). */
interface OpenEditWindow {
  /** The event id being extended. */
  eventId: string
  /** The day-file the event was appended to (YYYY-MM-DD). */
  dateStr: string
  /** Epoch ms of the window start (the event's `timestamp`). */
  startedAtMs: number
  /** Epoch ms of the most recent edit folded in. */
  lastEditMs: number
  /** Origin of the event; only edits of the same origin fold into it. */
  origin: ActivityEventInput['origin']
}

/**
 * ActivityStore records and reads per-vault activity as append-only JSONL
 * under `.slatebase/activity/YYYY-MM-DD.jsonl`, modeled on the audit logger.
 *
 * It implements {@link IActivityService} directly (no separate service layer),
 * like PreferencesStore/VaultConfigStore — there is no business logic beyond
 * persistence and the `note.edited` coalescing.
 */
export class ActivityStore implements IActivityService {
  /** Activity directory relative to vault root. */
  private static readonly ACTIVITY_DIR = path.join('.slatebase', 'activity')

  /**
   * Serializes record/query/purge per vault. Prevents a coalescing rewrite
   * from racing a concurrent record or the periodic purge on the same vault.
   * Keyed by the vault's activity directory so different vaults never block.
   */
  private readonly locks = new KeyedMutex()

  /**
   * Open `note.edited` coalescing windows, keyed `${vaultId}\0${path}`.
   * Pure acceleration of "extend the same event": a process restart simply
   * starts a fresh event, which is acceptable (see D1).
   */
  private readonly openEditWindows = new Map<string, OpenEditWindow>()

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
  ) {}

  /**
   * Record one activity event. Never throws for an I/O failure — recording is
   * a side effect of the triggering write, not a precondition (R1.6).
   */
  async record(vaultId: string, event: ActivityEventInput): Promise<void> {
    try {
      // Recordability is decided by the DESTINATION path: a `.slatebase/`
      // dot-path write is never recorded (R1.5). A move OUT of a hidden folder
      // into a visible one is a legitimate, visible result and must be kept —
      // so only the destination `path` gates the event, not `oldPath`.
      if (this.isHiddenPath(event.path)) {
        return
      }
      // If only the old path was hidden (move into visibility), still record
      // the move but omit the hidden source so it is not surfaced. All other
      // fields (origin, sync counts, …) are preserved.
      const normalized: ActivityEventInput =
        event.oldPath !== undefined && this.isHiddenPath(event.oldPath)
          ? (() => { const { oldPath: _omit, ...rest } = event; return rest })()
          : event

      const activityDir = this.activityDir(vaultId)
      await this.locks.runExclusive(activityDir, async () => {
        // git-sync edits never coalesce: they come from a pull, not from the typing session an
        // open window belongs to — folding one in would drop it and credit the earlier editor.
        if (normalized.type === 'note.edited' && normalized.origin !== 'git-sync') {
          await this.recordEditCoalesced(vaultId, activityDir, normalized)
        } else {
          await this.appendNew(activityDir, normalized)
        }
      })
    } catch (err) {
      this.logger.warn(
        'activity record failed (swallowed; recording is a side effect)',
        { vaultId, type: event.type, path: event.path, err: this.errText(err) },
      )
    }
  }

  /**
   * Read a page of events for a vault, newest first.
   * The cursor is an opaque `${timestamp}\0${id}` boundary; the next page
   * contains events strictly older than it (ties broken by id).
   */
  async query(vaultId: string, query: ActivityQuery): Promise<ActivityPage> {
    const activityDir = this.activityDir(vaultId)
    const limit = Math.min(Math.max(query.limit, 1), MAX_QUERY_LIMIT)
    const typeSet = query.types && query.types.length > 0 ? new Set(query.types) : null
    const cursor = this.parseCursor(query.cursor)

    return this.locks.runExclusive(activityDir, async () => {
      const files = await this.relevantFiles(activityDir, query.from, query.to)
      const matched: ActivityEvent[] = []

      // Day-files are newest-first and each file is append-ordered (oldest line
      // first). Read file by file and stop as soon as the page is settled:
      // once we hold at least `limit` matches, any match in a strictly-older
      // day-file cannot outrank the `limit` newest we already have (a later
      // day is always a newer timestamp), so there is no need to read on.
      for (const file of files) {
        if (matched.length >= limit) break
        const content = await this.readFileSafe(path.join(activityDir, file))
        if (content === null) continue

        let damaged = 0
        for (const line of content.split('\n')) {
          const trimmed = line.trim()
          if (trimmed === '') continue
          let evt: ActivityEvent
          try {
            evt = JSON.parse(trimmed) as ActivityEvent
          } catch {
            damaged++
            continue
          }
          if (!this.matches(evt, typeSet, query.from, query.to, cursor, query.pathPrefix)) continue
          matched.push(evt)
        }
        if (damaged > 0) this.logger.warn('Activity log file has lines that are not valid JSON; they are left out of the list', { file, damaged })
      }

      // Sort descending by timestamp, then id, for a stable deterministic order.
      matched.sort((a, b) => {
        if (a.timestamp !== b.timestamp) return b.timestamp.localeCompare(a.timestamp)
        return b.id.localeCompare(a.id)
      })

      const items = matched.slice(0, limit)
      const last = items[items.length - 1]
      const nextCursor = items.length === limit && last ? `${last.timestamp}\u0000${last.id}` : null

      return { items, nextCursor }
    })
  }

  /**
   * Count events per calendar day (in `timeZone`), oldest day first.
   * Counts lines and reads only the timestamp of each, so no event objects are built.
   */
  async dailyCounts(vaultId: string, query: ActivityDailyCountsQuery = {}): Promise<ActivityDayCount[]> {
    const activityDir = this.activityDir(vaultId)
    const timeZone = query.timeZone ?? 'UTC'
    const fromMs = query.from !== undefined ? Date.parse(query.from) : Number.NEGATIVE_INFINITY

    return this.locks.runExclusive(activityDir, async () => {
      const files = (await this.relevantFiles(activityDir, query.from)).reverse()
      const perDay = new Map<string, number>()
      for (const file of files) {
        const content = await this.readFileSafe(path.join(activityDir, file))
        if (content === null) continue
        const fileDay = file.slice(0, 10)
        // Offset of the zone at noon UTC of the file's day; a day file spans one UTC day.
        const offsetMs = this.zoneOffsetMs(Date.parse(`${fileDay}T12:00:00Z`), timeZone)
        for (const line of content.split('\n')) {
          const match = TIMESTAMP_PATTERN.exec(line)
          const stamp = match?.[1]
          if (stamp === undefined) continue
          const ms = Date.parse(stamp)
          if (Number.isNaN(ms) || ms < fromMs) continue
          const day = new Date(ms + offsetMs).toISOString().slice(0, 10)
          perDay.set(day, (perDay.get(day) ?? 0) + 1)
        }
      }
      return [...perDay.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([date, count]) => ({ date, count }))
    })
  }

  /**
   * Delete activity day-files for a vault. First those older than `retentionDays`
   * (0 = no age limit), then the oldest ones while more than `maxEvents` events remain.
   * Per-file fault tolerant (D2). Returns the number of files removed.
   */
  async purgeExpired(vaultId: string, retentionDays: number, maxEvents: number = MAX_ACTIVITY_EVENTS_PER_VAULT): Promise<number> {
    const activityDir = this.activityDir(vaultId)

    return this.locks.runExclusive(activityDir, async () => {
      let files: string[]
      try {
        files = await readdir(activityDir)
      } catch (error) {
        if (!isMissing(error)) this.logger.warn('The activity directory could not be read; nothing was purged', { activityDir, error: error instanceof Error ? error.message : String(error) })
        return 0
      }

      const datePattern = /^(\d{4}-\d{2}-\d{2})\.jsonl$/
      const dayFiles = files.filter(file => datePattern.test(file)).sort()
      let purged = 0
      const remove = async (file: string): Promise<boolean> => {
        try {
          await unlink(path.join(activityDir, file))
          purged++
          return true
        } catch (err) {
          this.logger.warn('activity purge: could not remove day-file', { vaultId, file, err: this.errText(err) })
          return false
        }
      }

      let kept = dayFiles
      if (retentionDays > 0) {
        const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
        kept = []
        for (const file of dayFiles) {
          if (file.slice(0, 10) >= cutoffDate || !(await remove(file))) kept.push(file)
        }
      }

      // Size cap: drop the oldest day-files until the total is back under the cap.
      if (maxEvents > 0) {
        let total = 0
        const counts = new Map<string, number>()
        for (const file of kept) {
          const lines = await this.countLines(path.join(activityDir, file))
          if (lines === null) continue
          counts.set(file, lines)
          total += lines
        }
        // The newest day-file stays even when it alone is over the cap: it holds today's events.
        for (const file of kept.slice(0, -1)) {
          if (total <= maxEvents) break
          const lines = counts.get(file)
          if (lines === undefined) continue
          if (await remove(file)) total -= lines
        }
      }
      return purged
    })
  }

  // ─── Recording helpers ──────────────────────────────────────────────────

  /**
   * Append a brand-new event, assigning id/timestamp/lastModified.
   * Returns the day-file date string it was written to.
   */
  private async appendNew(activityDir: string, input: ActivityEventInput): Promise<ActivityEvent> {
    await mkdir(activityDir, { recursive: true })
    const now = new Date()
    const iso = now.toISOString()
    const event: ActivityEvent = {
      id: crypto.randomBytes(6).toString('hex'),
      type: input.type,
      timestamp: iso,
      lastModified: iso,
      path: input.path,
      user: input.user,
      ...(input.oldPath !== undefined ? { oldPath: input.oldPath } : {}),
      ...(input.origin !== undefined ? { origin: input.origin } : {}),
      ...(input.pulledFiles !== undefined ? { pulledFiles: input.pulledFiles } : {}),
      ...(input.pushedFiles !== undefined ? { pushedFiles: input.pushedFiles } : {}),
      ...(input.remoteName !== undefined ? { remoteName: input.remoteName } : {}),
    }
    const dateStr = iso.slice(0, 10)
    await appendFile(path.join(activityDir, `${dateStr}.jsonl`), JSON.stringify(event) + '\n', 'utf-8')
    return event
  }

  /**
   * Record a `note.edited`, folding into an open 60-second window if one
   * exists for the same (vaultId, path), else opening a new one (D1).
   */
  private async recordEditCoalesced(
    vaultId: string,
    activityDir: string,
    input: ActivityEventInput,
  ): Promise<void> {
    const key = `${vaultId}\u0000${input.path}`
    const nowMs = Date.now()
    const open = this.openEditWindows.get(key)

    const windowMs = input.origin === 'owntracks' ? OWNTRACKS_EDIT_COALESCE_WINDOW_MS : EDIT_COALESCE_WINDOW_MS

    if (open && open.origin === input.origin && nowMs - open.lastEditMs <= windowMs) {
      // Extend: update the event's lastModified in its day-file.
      const updated = await this.updateLastModified(activityDir, open.dateStr, open.eventId, new Date(nowMs).toISOString())
      if (updated) {
        open.lastEditMs = nowMs
        return
      }
      // The event line vanished (file purged/rotated) — fall through to a new one.
    }

    const event = await this.appendNew(activityDir, input)
    this.sweepEditWindows(nowMs)
    this.openEditWindows.set(key, {
      eventId: event.id,
      dateStr: event.timestamp.slice(0, 10),
      startedAtMs: nowMs,
      lastEditMs: nowMs,
      origin: input.origin,
    })
  }

  /**
   * Drops coalescing windows that can no longer be extended. Without it the map gains one entry
   * per edited path for the whole life of the process. Cheap check first: it only sweeps once
   * the map has grown past {@link MAX_OPEN_EDIT_WINDOWS}.
   */
  private sweepEditWindows(nowMs: number): void {
    if (this.openEditWindows.size < MAX_OPEN_EDIT_WINDOWS) return
    for (const [key, w] of this.openEditWindows) {
      if (nowMs - w.lastEditMs > OWNTRACKS_EDIT_COALESCE_WINDOW_MS) this.openEditWindows.delete(key)
    }
  }

  /**
   * Rewrite the matching event line in a day-file with a new `lastModified`.
   * Returns true if the event was found and updated. JSONL has no in-place
   * update, so the whole day-file is read, the one line swapped, and the file
   * rewritten atomically (temp → rename).
   */
  private async updateLastModified(
    activityDir: string,
    dateStr: string,
    eventId: string,
    lastModified: string,
  ): Promise<boolean> {
    const filePath = path.join(activityDir, `${dateStr}.jsonl`)
    const content = await this.readFileSafe(filePath)
    if (content === null) return false

    const lines = content.split('\n')
    let found = false
    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i]?.trim()
      if (!trimmed) continue
      try {
        const evt = JSON.parse(trimmed) as ActivityEvent
        if (evt.id === eventId) {
          evt.lastModified = lastModified
          lines[i] = JSON.stringify(evt)
          found = true
          break
        }
      } catch (error) {
        // A damaged line cannot be the event we look for; keep it as it is, but say so.
        this.logger.warn('Activity log has a line that is not valid JSON; it is left unchanged', {
          filePath, line: i + 1, error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    if (!found) return false

    const tmp = `${filePath}.${crypto.randomBytes(8).toString('hex')}.tmp`
    await writeFile(tmp, lines.join('\n'), 'utf-8')
    await rename(tmp, filePath)
    return true
  }

  // ─── Read helpers ────────────────────────────────────────────────────────

  private matches(
    evt: ActivityEvent,
    typeSet: Set<ActivityEventType> | null,
    from: string | undefined,
    to: string | undefined,
    cursor: { timestamp: string; id: string } | null,
    pathPrefix: string | undefined,
  ): boolean {
    if (typeSet && !typeSet.has(evt.type)) return false
    if (from !== undefined && evt.timestamp < from) return false
    if (to !== undefined && evt.timestamp >= to) return false
    if (pathPrefix !== undefined && pathPrefix !== '' && !this.pathUnderPrefix(evt.path, pathPrefix)) return false
    if (cursor) {
      // Only events strictly older than the cursor boundary.
      if (evt.timestamp > cursor.timestamp) return false
      if (evt.timestamp === cursor.timestamp && evt.id >= cursor.id) return false
    }
    return true
  }

  /**
   * True if `eventPath` is at or under the given vault-relative folder prefix.
   * Vault-wide events (`path === '/'`, e.g. `sync.completed`) are always kept
   * regardless of the prefix — a sync concerns the whole vault (L6). The
   * comparison is boundary-aware so prefix `Notes` matches `Notes/a.md` but
   * not `Notebook.md`.
   */
  private pathUnderPrefix(eventPath: string, prefix: string): boolean {
    if (eventPath === '/') return true
    const p = prefix.replace(/\\/g, '/').replace(/\/+$/, '')
    if (p === '') return true
    const e = eventPath.replace(/\\/g, '/')
    return e === p || e.startsWith(`${p}/`)
  }

  private parseCursor(cursor: string | undefined): { timestamp: string; id: string } | null {
    if (!cursor) return null
    const sep = cursor.indexOf('\u0000')
    if (sep <= 0) return null
    return { timestamp: cursor.slice(0, sep), id: cursor.slice(sep + 1) }
  }

  /**
   * Day-files overlapping [from, to], newest first (so a full page can stop early).
   */
  private async relevantFiles(activityDir: string, from?: string, to?: string): Promise<string[]> {
    let files: string[]
    try {
      files = await readdir(activityDir)
    } catch (error) {
      if (!isMissing(error)) this.logger.warn('The activity directory could not be read; the list is empty', { activityDir, error: error instanceof Error ? error.message : String(error) })
      return []
    }
    const datePattern = /^(\d{4}-\d{2}-\d{2})\.jsonl$/
    const start = from ? from.slice(0, 10) : ''
    const end = to ? to.slice(0, 10) : '\uffff'
    return files
      .filter(f => {
        const m = datePattern.exec(f)
        const d = m?.[1]
        return d !== undefined && d >= start && d <= end
      })
      .sort()
      .reverse()
  }

  /** Offset (ms) of `timeZone` from UTC at the instant `atMs`. An unknown zone counts as UTC. */
  private zoneOffsetMs(atMs: number, timeZone: string): number {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(new Date(atMs))
      const get = (type: string): number => Number(parts.find(p => p.type === type)?.value ?? 0)
      const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
      return asUtc - Math.floor(atMs / 1000) * 1000
    } catch (err) {
      this.logger.warn('activity: unknown time zone, counting days in UTC', { timeZone, err: this.errText(err) })
      return 0
    }
  }

  /** Number of non-empty lines in a day-file, or null when it cannot be read. */
  private async countLines(filePath: string): Promise<number | null> {
    try {
      let lines = 0
      let lineHasContent = false
      for await (const chunk of createReadStream(filePath)) {
        for (const byte of chunk as Buffer) {
          if (byte === 0x0a) {
            if (lineHasContent) lines++
            lineHasContent = false
          } else if (byte !== 0x20 && byte !== 0x0d && byte !== 0x09) {
            lineHasContent = true
          }
        }
      }
      return lineHasContent ? lines + 1 : lines
    } catch (err) {
      this.logger.warn('activity purge: could not count the events of a day-file; it is kept', { filePath, err: this.errText(err) })
      return null
    }
  }

  private async readFileSafe(filePath: string): Promise<string | null> {
    try {
      return await readFile(filePath, 'utf-8')
    } catch (err) {
      if (isNodeError(err) && err.code === 'ENOENT') return null
      // A transient read failure (locked file) is not "gone" — skip this file.
      return null
    }
  }

  // ─── Path helpers ──────────────────────────────────────────────────────────

  private activityDir(vaultId: string): string {
    return path.join(this.resolveVaultPath(vaultId), ActivityStore.ACTIVITY_DIR)
  }

  /**
   * True if any path segment starts with a dot — the vault's hidden rule,
   * matching the link-index/search directory scan. These are never recorded.
   */
  private isHiddenPath(relativePath: string): boolean {
    const normalized = relativePath.replace(/\\/g, '/')
    return normalized.split('/').some(seg => seg.startsWith('.'))
  }

  private errText(err: unknown): string {
    return err instanceof Error ? err.message : String(err)
  }
}
