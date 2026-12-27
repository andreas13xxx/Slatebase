/**
 * Reducer + types for the activity timeline view's local state.
 *
 * The timeline is a self-contained view (tab or sidebar), so its state lives
 * here rather than in the global app reducer — the pattern the context-panel
 * data uses. Action creators in `activityActions.ts` call the ApiClient and
 * dispatch these actions.
 */

import type { ActivityDayCount, ActivityEvent, ActivityEventType } from '../types'

/** Time range for the list + by-type stats (NOT the heatmap, which has its own fixed window). */
export type ActivityRange = 'day' | 'week' | 'month' | 'year'

/** Default list/stats range. */
export const DEFAULT_ACTIVITY_RANGE: ActivityRange = 'month'

/** Fixed heatmap window, independent of the range switcher (L4). */
export const HEATMAP_WEEKS = 53

/** Events per request when the list loads a range. */
export const ACTIVITY_PAGE_SIZE = 1000

/**
 * Events loaded automatically per range. A range with more shows "load more" for the rest, so a
 * flood of events (an import, a sync) cannot fill the browser's memory.
 */
export const ACTIVITY_AUTO_LOAD_LIMIT = 20_000

export interface ActivityState {
  /** Loaded events, newest first (may span multiple fetched pages). */
  events: ActivityEvent[]
  /** Cursor for the next (older) page, or null when exhausted. */
  nextCursor: string | null
  /** Active type-lane filter: the set of event types currently shown. Empty = all. */
  activeTypes: ActivityEventType[]
  /** Selected list/stats time range. */
  range: ActivityRange
  /** Events per day in the heatmap window, loaded separately from the range (L4). */
  dayCounts: ActivityDayCount[]
  /** Folder prefix filter ('' = all folders). */
  pathPrefix: string
  /** True while the first page is loading. */
  loading: boolean
  /** True while a subsequent page is loading. */
  loadingMore: boolean
  /** Error message for the last failed load, or null. */
  error: string | null
}

export function createInitialActivityState(): ActivityState {
  return {
    events: [],
    nextCursor: null,
    activeTypes: [],
    range: DEFAULT_ACTIVITY_RANGE,
    dayCounts: [],
    pathPrefix: '',
    loading: false,
    loadingMore: false,
    error: null,
  }
}

export type ActivityAction =
  | { type: 'LOAD_START' }
  | { type: 'LOAD_SUCCESS'; events: ActivityEvent[]; nextCursor: string | null }
  | { type: 'LOAD_ERROR'; error: string }
  | { type: 'LOAD_MORE_START' }
  | { type: 'LOAD_MORE_SUCCESS'; events: ActivityEvent[]; nextCursor: string | null }
  | { type: 'LOAD_MORE_ERROR'; error: string }
  | { type: 'PREPEND_RECENT'; events: ActivityEvent[] }
  | { type: 'SET_ACTIVE_TYPES'; types: ActivityEventType[] }
  | { type: 'SET_RANGE'; range: ActivityRange }
  | { type: 'HEATMAP_LOADED'; days: ActivityDayCount[] }
  | { type: 'SET_PATH_PREFIX'; pathPrefix: string }

/** Merge new events into existing ones, de-duplicating by id, newest first. */
function mergeNewestFirst(existing: ActivityEvent[], incoming: ActivityEvent[]): ActivityEvent[] {
  const seen = new Set(existing.map(e => e.id))
  const merged = [...incoming.filter(e => !seen.has(e.id)), ...existing]
  merged.sort((a, b) => {
    if (a.timestamp !== b.timestamp) return b.timestamp.localeCompare(a.timestamp)
    return b.id.localeCompare(a.id)
  })
  return merged
}

export function activityReducer(state: ActivityState, action: ActivityAction): ActivityState {
  switch (action.type) {
    case 'LOAD_START':
      return { ...state, loading: true, loadingMore: false, error: null }
    case 'LOAD_SUCCESS':
      return { ...state, loading: false, events: action.events, nextCursor: action.nextCursor, error: null }
    case 'LOAD_ERROR':
      return { ...state, loading: false, error: action.error }
    case 'LOAD_MORE_START':
      return { ...state, loadingMore: true }
    case 'LOAD_MORE_SUCCESS':
      return {
        ...state,
        loadingMore: false,
        events: [...state.events, ...action.events],
        nextCursor: action.nextCursor,
      }
    case 'LOAD_MORE_ERROR':
      return { ...state, loadingMore: false, error: action.error }
    case 'PREPEND_RECENT':
      return { ...state, events: mergeNewestFirst(state.events, action.events) }
    case 'SET_ACTIVE_TYPES':
      return { ...state, activeTypes: action.types }
    case 'SET_RANGE':
      return { ...state, range: action.range }
    case 'HEATMAP_LOADED':
      return { ...state, dayCounts: action.days }
    case 'SET_PATH_PREFIX':
      return { ...state, pathPrefix: action.pathPrefix }
    default:
      return state
  }
}
