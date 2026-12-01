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
import type { CompanionEnv } from './companionController'
import { inflate } from './movement'
import { emptyRuntime, type ReminderRuntime } from './reminders'
import type { Point, Rect } from './types'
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

/** True when today's daily note does not exist (or cannot be read). */
export async function isDailyNoteMissing({ apiClient, vaultId }: DailyNoteLookup): Promise<boolean> {
  const dir = await loadDailyNotesConfigFromServer(apiClient, vaultId)
  const name = dailyNoteName(getTodayDateString(), recallDailyNoteFormat(vaultId))
  const path = dir === '' ? `${name}.md` : `${dir}/${name}.md`
  try {
    await apiClient.fetchFileContent(vaultId, path)
    return false
  } catch {
    return true
  }
}

/** Environment backed by the real page, scoped to one vault. */
export function createDomEnv(lookup: DailyNoteLookup): CompanionEnv {
  const { vaultId } = lookup
  return {
    now: () => Date.now(),
    rng: () => Math.random(),
    viewport: () => ({ w: window.innerWidth, h: window.innerHeight }),
    floorY,
    avoidRects: cursorAvoidRects,
    isOverEditor,
    isDailyNoteMissing: () => isDailyNoteMissing(lookup),
    loadRuntime: () => {
      const stored = readJson<ReminderRuntime>(RUNTIME_KEY + vaultId)
      return stored === undefined ? emptyRuntime() : { ...emptyRuntime(), ...stored }
    },
    saveRuntime: (runtime) => { writeJson(RUNTIME_KEY + vaultId, runtime) },
    loadWords: () => readJson<WordCounterState>(WORDS_KEY + vaultId),
    saveWords: (state) => { writeJson(WORDS_KEY + vaultId, state) },
  }
}
