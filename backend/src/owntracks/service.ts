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
import { analyzeDay } from './analyze.js'
import { OwnTracksConfigError } from './errors.js'
import { parseMessage } from './parse.js'
import { applyDailyBlock, isKnownZone, renderDailyBlock, renderDayFile, zoneParts } from './render.js'
import { generateToken, hashToken, tokenMatches } from './token.js'
import type {
  DropReason,
  IOwnTracksConfigStore,
  IOwnTracksSecrets,
  IOwnTracksService,
  IOwnTracksVaultAccess,
  IPointStore,
  IngestResult,
  OwnTracksConfig,
  OwnTracksConfigView,
  OwnTracksHooks,
  OwnTracksRecentMessage,
  OwnTracksStatus,
} from './types.js'
import { RECENT_MAX, RECENT_RAW_MAX_CHARS } from './types.js'
import { ACCURACY_RANGE, MIN_STAY_RANGE, checkFolder } from './validation.js'

/** Longest token accepted for comparison; a real one has 43 characters. */
const MAX_TOKEN_LENGTH = 200
/** How long writes of one day are collected before the file is written. */
const DEFAULT_DEBOUNCE_MS = 60_000

export interface OwnTracksServiceDeps {
  config: IOwnTracksConfigStore
  points: IPointStore
  secrets: IOwnTracksSecrets
  vault: IOwnTracksVaultAccess
  /** Vault path of the daily note of a day, or `null` when none can be named. */
  dailyNotePath: (vaultId: string, date: string) => Promise<string | null>
  hooks?: OwnTracksHooks
  /** Clock in epoch ms (tests pass their own). */
  now?: () => number
  debounceMs?: number
  /** Called when writing a day failed in a way that is not a plain "leave it alone". */
  onError?: (vaultId: string, error: unknown) => void
}

interface StatusState {
  lastPointAt: number | null
  lastDevice: string | null
  rejected: Record<DropReason, number>
  lastError: string | null
}

const newStatus = (): StatusState => ({
  lastPointAt: null,
  lastDevice: null,
  rejected: { invalid: 0, future: 0, accuracy: 0, duplicate: 0, limit: 0 },
  lastError: null,
})

/** Vault path of a day file. */
export function dayFilePath(folder: string, date: string): string {
  return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`
}

export class OwnTracksService implements IOwnTracksService {
  private readonly locks = new KeyedMutex()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly status = new Map<string, StatusState>()
  private readonly recent = new Map<string, OwnTracksRecentMessage[]>()
  private readonly now: () => number
  private readonly debounceMs: number

  constructor(private readonly deps: OwnTracksServiceDeps) {
    this.now = deps.now ?? Date.now
    this.debounceMs = deps.debounceMs ?? DEFAULT_DEBOUNCE_MS
  }

  // ─── Settings and token ────────────────────────────────────────────────────

  async getConfig(vaultId: string): Promise<OwnTracksConfigView> {
    const config = await this.deps.config.get(vaultId)
    return { ...config, tokenSet: (await this.deps.secrets.getTokenHash(vaultId)) !== null }
  }

  async setConfig(vaultId: string, patch: Partial<OwnTracksConfig>): Promise<OwnTracksConfigView> {
    const next: Partial<OwnTracksConfig> = {}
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
    await this.deps.config.patch(vaultId, next)
    return this.getConfig(vaultId)
  }

  async createToken(vaultId: string): Promise<string> {
    const token = generateToken()
    await this.deps.secrets.setTokenHash(vaultId, hashToken(token))
    return token
  }

  async removeToken(vaultId: string): Promise<void> {
    await this.deps.secrets.deleteTokenHash(vaultId)
  }

  async verifyToken(vaultId: string, token: string): Promise<boolean> {
    if (token === '' || token.length > MAX_TOKEN_LENGTH) return false
    const stored = await this.deps.secrets.getTokenHash(vaultId)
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
    this.schedule(vaultId, date)
    return 'stored'
  }

  async getStatus(vaultId: string): Promise<OwnTracksStatus> {
    const config = await this.deps.config.get(vaultId)
    const state = this.statusOf(vaultId)
    let pointsToday = 0
    try {
      pointsToday = await this.deps.points.count(vaultId, zoneParts(this.now(), config.timezone).date)
    } catch (error) {
      state.lastError = `Die Rohdaten von heute lassen sich nicht lesen: ${reasonOf(error)}`
    }
    return {
      lastPointAt: state.lastPointAt,
      lastDevice: state.lastDevice,
      pointsToday,
      rejected: { ...state.rejected },
      lastError: state.lastError,
    }
  }

  // ─── Writing ───────────────────────────────────────────────────────────────

  /** Plans one write of a day; points that arrive before it runs are part of it. */
  private schedule(vaultId: string, date: string): void {
    const key = `${vaultId}|${date}`
    if (this.timers.has(key)) return
    const timer = setTimeout(() => {
      this.timers.delete(key)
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
      if (vaultId !== undefined && date !== undefined) await this.writeDay(vaultId, date)
    }
  }

  /**
   * Writes the day file and, if wanted, the daily-note block of one day. Never throws: a failure is kept
   * in the status with its reason, and the raw points stay, so the next point of the day tries again.
   */
  async writeDay(vaultId: string, date: string): Promise<void> {
    const state = this.statusOf(vaultId)
    try {
      await this.locks.runExclusive(vaultId, async () => {
        const config = await this.deps.config.get(vaultId)
        const { points } = await this.deps.points.read(vaultId, date)
        const analysis = analyzeDay(points, config.minStayMinutes * 60_000)
        const written: string[] = []
        const problems: string[] = []

        const file = dayFilePath(config.folder, date)
        const existing = await this.readText(vaultId, file, problems)
        if (existing !== undefined) {
          const rendered = renderDayFile(date, analysis.segments, analysis, config.timezone, existing)
          if (!rendered.ok) problems.push(`${file}: ${rendered.reason}`)
          else if (rendered.text !== existing) {
            await this.write(vaultId, file, rendered.text, written)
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

        state.lastError = problems.length > 0 ? problems.join(' ') : null
        if (written.length > 0) this.deps.hooks?.changed?.(vaultId, written)
      })
    } catch (error) {
      state.lastError = `Schreiben für ${date} fehlgeschlagen: ${reasonOf(error)}`
      this.deps.onError?.(vaultId, error)
    }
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

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : 'unbekannter Fehler'
}
