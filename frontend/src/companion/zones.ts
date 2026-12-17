/**
 * The companion's window onto the page: layout measurements, the cursor area
 * to keep clear and per-vault storage. Everything DOM-specific lives here so
 * `companionController.ts` stays testable.
 *
 * @module companion/zones
 */

import type { IApiClient } from '../api'
import { getActiveEditorView } from '../editor/plugin-extensions'
import { dailyNoteName } from '../state/dailyNoteFormat'
import { getTodayDateString, loadDailyNotesConfigFromServer, recallDailyNoteFormat } from '../state/dailyNoteService'
import type { CompanionEnv, EnvSources } from './companionController'
import { updateCompanionSettings } from '../hooks/useCompanionSettings'
import { getVaultSettings } from '../state/vaultSettingsStore'
import { hideSpotsFor, inflate } from './movement'
import { emptyRuntime, type ReminderRuntime } from './reminders'
import { playCue } from './sounds'
import { findOpenTasks, type OpenTasks } from './tasks'
import type { HideSpot, Point, Rect } from './types'
import type { WordCounterState } from './wordCounter'

/** Horizontal and vertical margin kept free around the text cursor, in pixels. */
export const CURSOR_MARGIN = { x: 160, y: 100 } as const

const RUNTIME_KEY = 'slatebase:companion:runtime:'
const WORDS_KEY = 'slatebase:companion:words:'

function readJson<T>(key: string): T | undefined {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? undefined : (JSON.parse(raw) as T)
  } catch {
    return undefined
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Private mode or a full quota: the companion simply forgets between sessions.
  }
}

/** Area around the text cursor of the active editor; empty when no editor is open. */
export function cursorAvoidRects(): Rect[] {
  const view = getActiveEditorView()
  if (view === null) return []
  try {
    const coords = view.coordsAtPos(view.state.selection.main.head)
    if (coords === null) return []
    return [inflate({ left: coords.left, top: coords.top, right: coords.right, bottom: coords.bottom }, CURSOR_MARGIN.x, CURSOR_MARGIN.y)]
  } catch {
    // CM6 refuses layout reads while it updates; try again on the next measurement.
    return []
  }
}

/** Y coordinate of the top of the status bar, or the window height without one. */
export function floorY(): number {
  const bar = document.querySelector('.status-bar')
  return bar === null ? window.innerHeight : bar.getBoundingClientRect().top
}

/** Window parts the creature may hide behind: the toolbar, the side panels and the status bar. */
const HIDE_PART_SELECTOR = '.app-toolbar, .side-panel, .status-bar'

/** Places to hide behind the visible toolbar, side panels and status bar. */
export function hideSpotsOfPage(size: number): HideSpot[] {
  const parts: Rect[] = []
  document.querySelectorAll(HIDE_PART_SELECTOR).forEach((el) => {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0) parts.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
  })
  return hideSpotsFor(parts, { w: window.innerWidth, h: window.innerHeight }, size, floorY())
}

/** Whether the point lies over editor text. */
export function isOverEditor(p: Point): boolean {
  const element = document.elementFromPoint(p.x, p.y)
  return element !== null && element.closest('.cm-editor') !== null
}

/** Dependencies for the daily-note check. */
export interface DailyNoteLookup {
  apiClient: IApiClient
  vaultId: string
}

/**
 * On-screen rectangle of a note's graph node or explorer row; null when neither
 * is on screen. Paths are escaped for the attribute selector.
 */
export function inspectRectOf(path: string | null): Rect | null {
  if (path === null) return null
  const escaped = path.replace(/["\\]/g, '\\$&')
  const el = document.querySelector(`[data-node-id="${escaped}"]`) ?? document.querySelector(`[data-path="${escaped}"]`)
  if (el === null) return null
  const r = el.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return null
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

async function todaysNotePath({ apiClient, vaultId }: DailyNoteLookup): Promise<string> {
  const dir = await loadDailyNotesConfigFromServer(apiClient, vaultId)
  const name = dailyNoteName(getTodayDateString(), recallDailyNoteFormat(vaultId))
  return dir === '' ? `${name}.md` : `${dir}/${name}.md`
}

/** Open tasks of today's daily note; null when the note is missing or has none. */
export async function loadOpenTasksOfToday(lookup: DailyNoteLookup): Promise<(OpenTasks & { path: string }) | null> {
  const path = await todaysNotePath(lookup)
  try {
    const content = await lookup.apiClient.fetchFileContent(lookup.vaultId, path)
    const tasks = findOpenTasks(content.content)
    return tasks === null ? null : { ...tasks, path }
  } catch {
    return null
  }
}

/** A random note for the note of the day: not today's daily note, never a hidden file. */
export function pickRandomNote(paths: string[], exclude: string, rng: () => number): string | null {
  const pool = paths.filter((p) => p.toLowerCase().endsWith('.md') && p !== exclude && !p.split('/').some((s) => s.startsWith('.')))
  return pool.length === 0 ? null : (pool[Math.floor(rng() * pool.length)] ?? null)
}

/** True when today's daily note does not exist (or cannot be read). */
export async function isDailyNoteMissing(lookup: DailyNoteLookup): Promise<boolean> {
  const { apiClient, vaultId } = lookup
  const path = await todaysNotePath(lookup)
  try {
    await apiClient.fetchFileContent(vaultId, path)
    return false
  } catch (err) {
    // Only an explicit "not found" proves the note is missing; any other failure is "unknown" and is
    // passed on (the controller logs it and skips the reminder) instead of nagging about a note that exists.
    if ((err as { code?: unknown } | null)?.code === 'FILE_NOT_FOUND') return true
    throw err
  }
}

/** Environment backed by the real page, scoped to one vault. */
export function createDomEnv(base: DailyNoteLookup): CompanionEnv {
  const { vaultId } = base
  let sources: EnvSources | null = null
  const lookup = {
    ...base,
    listFiles: (): string[] => sources?.listFiles() ?? [],
    activePath: (): string | null => sources?.activePath() ?? null,
  }
  return {
    setSources: (next) => { sources = next },
    now: () => Date.now(),
    rng: () => Math.random(),
    viewport: () => ({ w: window.innerWidth, h: window.innerHeight }),
    floorY,
    hideSpots: hideSpotsOfPage,
    props: true,
    avoidRects: cursorAvoidRects,
    isOverEditor,
    isDailyNoteMissing: () => isDailyNoteMissing(lookup),
    playSound: playCue,
    inspectTarget: () => inspectRectOf(lookup.activePath()),
    loadOpenTasks: () => loadOpenTasksOfToday(lookup),
    pickNoteOfDay: async () => {
      const today = await todaysNotePath(lookup)
      return pickRandomNote(lookup.listFiles(), today, Math.random)
    },
    loadRuntime: () => {
      const stored = readJson<ReminderRuntime>(RUNTIME_KEY + vaultId)
      return stored === undefined ? emptyRuntime() : { ...emptyRuntime(), ...stored }
    },
    saveRuntime: (runtime) => { writeJson(RUNTIME_KEY + vaultId, runtime) },
    saveProgress: (progress) => { updateCompanionSettings({ progress }) },
    saveDone: (done) => {
      // Never shrink a list another device wrote for the same day.
      const current = getVaultSettings().companion.doneToday
      const merged = current.date === done.date ? Array.from(new Set([...current.keys, ...done.keys])) : done.keys
      updateCompanionSettings({ doneToday: { date: done.date, keys: merged.slice(0, 60) } })
    },
    loadWords: () => readJson<WordCounterState>(WORDS_KEY + vaultId),
    saveWords: (state) => { writeJson(WORDS_KEY + vaultId, state) },
  }
}
