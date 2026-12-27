/**
 * Standalone async action creators for the activity timeline.
 *
 * Each takes a dispatch + the ApiClient (the project's action-creator pattern),
 * calls `getActivity`, and dispatches into `activityReducer`.
 */

import type { Dispatch } from 'react'
import type { IApiClient } from '../api'
import type { ActivityEventType } from '../types'
import type { ActivityAction, ActivityRange } from './activityState'
import { HEATMAP_WEEKS, ACTIVITY_PAGE_SIZE, ACTIVITY_AUTO_LOAD_LIMIT } from './activityState'

import { extractErrorMessage } from '../utils/error'
import { warnFailure } from '../utils/reportFailure'

const PAGE_LIMIT = ACTIVITY_PAGE_SIZE

/** Newest events fetched on a live refresh; more than ever arrive between two refreshes. */
const REFRESH_LIMIT = 200

/**
 * ISO `from` boundary for a range, relative to now. `day`/`week` are rolling
 * windows (24h / 7 days back); `month`/`year` snap to the calendar
 * month/year start so a range chosen late in the month isn't a short window.
 */
function rangeFrom(range: ActivityRange, now: Date = new Date()): string {
  switch (range) {
    case 'day':
      return new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()
    case 'week':
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()
    case 'month':
      return new Date(now.getFullYear(), now.getMonth(), 1).toISOString()
    case 'year':
      return new Date(now.getFullYear(), 0, 1).toISOString()
  }
}

/**
 * Load a range of activity: the first page replaces the list at once, then older pages follow
 * until the range is complete or `ACTIVITY_AUTO_LOAD_LIMIT` events are in. What is left stays
 * behind `nextCursor` for "load more". `signal.cancelled` stops the follow-up pages when the
 * caller has moved on (range, filter or vault changed).
 */
export async function loadActivity(
  dispatch: Dispatch<ActivityAction>,
  apiClient: IApiClient,
  vaultId: string,
  types: ActivityEventType[],
  range: ActivityRange,
  pathPrefix?: string,
  signal?: { cancelled: boolean },
): Promise<void> {
  dispatch({ type: 'LOAD_START' })
  const from = rangeFrom(range)
  const query = {
    limit: PAGE_LIMIT,
    from,
    ...(types.length > 0 ? { types } : {}),
    ...(pathPrefix ? { pathPrefix } : {}),
  }
  try {
    let page = await apiClient.getActivity(vaultId, query)
    if (signal?.cancelled) return
    dispatch({ type: 'LOAD_SUCCESS', events: page.items, nextCursor: page.nextCursor })
    let loaded = page.items.length
    while (page.nextCursor && loaded < ACTIVITY_AUTO_LOAD_LIMIT) {
      dispatch({ type: 'LOAD_MORE_START' })
      page = await apiClient.getActivity(vaultId, { ...query, cursor: page.nextCursor })
      if (signal?.cancelled) return
      dispatch({ type: 'LOAD_MORE_SUCCESS', events: page.items, nextCursor: page.nextCursor })
      loaded += page.items.length
    }
  } catch (err) {
    if (signal?.cancelled) return
    dispatch({ type: 'LOAD_ERROR', error: extractErrorMessage(err, 'Aktivität konnte nicht geladen werden') })
  }
}

/** Load the next (older) page via the given cursor. */
export async function loadMoreActivity(
  dispatch: Dispatch<ActivityAction>,
  apiClient: IApiClient,
  vaultId: string,
  cursor: string,
  types: ActivityEventType[],
  range: ActivityRange,
  pathPrefix?: string,
): Promise<void> {
  dispatch({ type: 'LOAD_MORE_START' })
  try {
    const page = await apiClient.getActivity(vaultId, {
      limit: PAGE_LIMIT,
      cursor,
      from: rangeFrom(range),
      ...(types.length > 0 ? { types } : {}),
      ...(pathPrefix ? { pathPrefix } : {}),
    })
    dispatch({ type: 'LOAD_MORE_SUCCESS', events: page.items, nextCursor: page.nextCursor })
  } catch (err) {
    dispatch({ type: 'LOAD_MORE_ERROR', error: extractErrorMessage(err, 'Weitere Aktivität konnte nicht geladen werden') })
  }
}

/**
 * Refresh just the newest slice after a vault:change, merging it to the head
 * without discarding already-loaded history.
 */
export async function refreshRecentActivity(
  dispatch: Dispatch<ActivityAction>,
  apiClient: IApiClient,
  vaultId: string,
  types: ActivityEventType[],
  range: ActivityRange,
  pathPrefix?: string,
): Promise<void> {
  try {
    const page = await apiClient.getActivity(vaultId, {
      limit: REFRESH_LIMIT,
      from: rangeFrom(range),
      ...(types.length > 0 ? { types } : {}),
      ...(pathPrefix ? { pathPrefix } : {}),
    })
    dispatch({ type: 'PREPEND_RECENT', events: page.items })
  } catch (err) {
    // A failed background refresh must not disturb the loaded view, but it leaves a trace.
    warnFailure('activity', err, 'the list is not refreshed')
  }
}

/**
 * Load the heatmap window (fixed "last N weeks"), independent of the range
 * switcher (L4). The server counts the events per day, so one small request
 * covers the whole window however many events it holds. The caller guards
 * against vault-switch races via the signal check.
 */
export async function loadActivityHeatmap(
  dispatch: Dispatch<ActivityAction>,
  apiClient: IApiClient,
  vaultId: string,
  signal?: { cancelled: boolean },
): Promise<void> {
  const from = new Date(Date.now() - HEATMAP_WEEKS * 7 * 24 * 60 * 60 * 1000).toISOString()
  try {
    const days = await apiClient.getActivityDaily(vaultId, from)
    if (signal?.cancelled) return
    dispatch({ type: 'HEATMAP_LOADED', days })
  } catch (err) {
    warnFailure('activity', err, 'the heatmap stays empty')
  }
}
