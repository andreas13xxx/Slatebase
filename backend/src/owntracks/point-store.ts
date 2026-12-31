/**
 * PointStore — the raw points of a vault, one JSON-lines file per day under
 * `<vault>/.slatebase/owntracks/<YYYY-MM-DD>.jsonl`.
 *
 * Appending a line is the one write that is not temp-then-rename: the file only ever grows, a torn last line
 * is skipped when the day is read, and a rewrite of a day with thousands of points per phone message would
 * be wasteful. The files hold positions, so they are readable by the server user only.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { KeyedMutex } from '../shared/async-mutex.js'
import { isNodeError } from '../shared/fs-utils.js'
import type { VaultPathResolver } from '../vault-config/index.js'
import type { IPointStore, OwnTracksPoint } from './types.js'

/** Most points kept per vault and day; the rest is dropped and counted. */
export const MAX_POINTS_PER_DAY = 5000
/** Largest day file read back. 5000 lines are well below it; the guard is for a file somebody else filled. */
const MAX_FILE_BYTES = 4 * 1024 * 1024
/** How long a day's known keys are trusted before the file is read again. */
const CACHE_TTL_MS = 10 * 60_000
const MAX_CACHED_DAYS = 32

const DATE = /^\d{4}-\d{2}-\d{2}$/

interface StoredLine {
  t: number
  a: number
  o: number
  c?: number
  d: string
  r?: string[]
}

interface DayCache {
  keys: Set<string>
  loadedAt: number
  /** The file ends in a torn line (a crash during an append): the next line must start on a new line. */
  needsNewline: boolean
}

const keyOf = (point: Pick<OwnTracksPoint, 'device' | 'tst'>): string => `${point.device}\u0000${point.tst}`

function toLine(point: OwnTracksPoint): string {
  const line: StoredLine = { t: point.tst, a: point.lat, o: point.lon, d: point.device }
  if (point.acc !== undefined) line.c = point.acc
  if (point.regions !== undefined && point.regions.length > 0) line.r = point.regions
  return JSON.stringify(line)
}

function fromLine(text: string): OwnTracksPoint | null {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null) return null
  const line = raw as Record<string, unknown>
  const { t, a, o, c, d, r } = line
  if (typeof t !== 'number' || typeof a !== 'number' || typeof o !== 'number' || typeof d !== 'string') return null
  if (![t, a, o].every(Number.isFinite)) return null
  const point: OwnTracksPoint = { tst: t, lat: a, lon: o, device: d }
  if (typeof c === 'number' && Number.isFinite(c)) point.acc = c
  if (Array.isArray(r)) {
    const regions = r.filter((x): x is string => typeof x === 'string')
    if (regions.length > 0) point.regions = regions
  }
  return point
}

export class PointStore implements IPointStore {
  private readonly locks = new KeyedMutex()
  private readonly cache = new Map<string, DayCache>()

  constructor(
    private readonly resolveVaultPath: VaultPathResolver,
    private readonly logger: ILogger,
    private readonly now: () => number = Date.now,
  ) {}

  async append(vaultId: string, date: string, point: OwnTracksPoint): Promise<'stored' | 'duplicate' | 'limit'> {
    const file = this.filePath(vaultId, date)
    return this.locks.runExclusive(`${vaultId}|${date}`, async () => {
      const known = await this.knownKeys(vaultId, date, file)
      const key = keyOf(point)
      if (known.keys.has(key)) return 'duplicate'
      if (known.keys.size >= MAX_POINTS_PER_DAY) return 'limit'
      await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
      const prefix = known.needsNewline ? '\n' : ''
      await fs.appendFile(file, `${prefix}${toLine(point)}\n`, { encoding: 'utf-8', mode: 0o600 })
      known.keys.add(key)
      known.needsNewline = false
      return 'stored'
    })
  }

  async read(vaultId: string, date: string): Promise<{ points: OwnTracksPoint[]; unreadable: number }> {
    const file = this.filePath(vaultId, date)
    const text = await this.readFile(file)
    const points: OwnTracksPoint[] = []
    let unreadable = 0
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue
      const point = fromLine(line)
      if (point === null) unreadable += 1
      else points.push(point)
    }
    if (unreadable > 0) this.logger.warn('OwnTracks day file has unreadable lines', { vaultId, date, unreadable })
    return { points, unreadable }
  }

  async listDates(vaultId: string): Promise<string[]> {
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    try {
      const names = await fs.readdir(path.join(root, '.slatebase', 'owntracks'))
      return names.filter((n) => n.endsWith('.jsonl') && DATE.test(n.slice(0, -6))).map((n) => n.slice(0, -6)).sort()
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return []
      throw error
    }
  }

  async count(vaultId: string, date: string): Promise<number> {
    const file = this.filePath(vaultId, date)
    return this.locks.runExclusive(`${vaultId}|${date}`, async () => (await this.knownKeys(vaultId, date, file)).keys.size)
  }

  /** The keys already stored for a day, read from the file the first time (and again after a while). */
  private async knownKeys(vaultId: string, date: string, file: string): Promise<DayCache> {
    const cacheKey = `${vaultId}|${date}`
    const cached = this.cache.get(cacheKey)
    if (cached && this.now() - cached.loadedAt < CACHE_TTL_MS) return cached
    const keys = new Set<string>()
    const text = await this.readFile(file)
    for (const line of text.split('\n')) {
      const point = line.trim() === '' ? null : fromLine(line)
      if (point !== null) keys.add(keyOf(point))
    }
    const entry: DayCache = { keys, loadedAt: this.now(), needsNewline: text !== '' && !text.endsWith('\n') }
    this.cache.delete(cacheKey)
    this.cache.set(cacheKey, entry)
    while (this.cache.size > MAX_CACHED_DAYS) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
    return entry
  }

  /** Text of a day file. A missing file is empty; any other failure (locked, too large) throws. */
  private async readFile(file: string): Promise<string> {
    try {
      const stat = await fs.stat(file)
      if (!stat.isFile()) throw new Error('Der Pfad der Rohdaten ist keine Datei')
      if (stat.size > MAX_FILE_BYTES) throw new Error('Die Rohdaten des Tages sind zu groß')
      return await fs.readFile(file, 'utf-8')
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return ''
      throw error
    }
  }

  private filePath(vaultId: string, date: string): string {
    if (!DATE.test(date)) throw new Error(`Invalid date: ${date}`)
    const root = this.resolveVaultPath(vaultId)
    if (root === null) throw new Error(`Vault not found: ${vaultId}`)
    return path.join(root, '.slatebase', 'owntracks', `${date}.jsonl`)
  }
}
