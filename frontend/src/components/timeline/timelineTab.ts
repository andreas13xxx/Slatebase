/**
 * Tab path of the timeline editing view. Like the local graph, the tab is not a file: the path carries
 * what it shows (`__timeline::2026-09-01`), and a restored workspace shows it again.
 *
 * @module components/timeline/timelineTab
 */

/** Prefix of the tab path. Everything starting with `__` is a non-file tab for the restore code. */
export const TIMELINE_TAB_PREFIX = '__timeline::'

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** Tab path of a day. */
export function timelineTabPath(date: string): string {
  return `${TIMELINE_TAB_PREFIX}${date}`
}

/** The date a timeline tab shows, or null if the path is not one (or its date is not valid). */
export function dateOfTimelineTab(filePath: string): string | null {
  if (!filePath.startsWith(TIMELINE_TAB_PREFIX)) return null
  const date = filePath.slice(TIMELINE_TAB_PREFIX.length)
  return DATE.test(date) ? date : null
}

/** The date a day note is for (`…/2026-09-01.md`), or null for any other path. */
export function dateOfDayNote(filePath: string): string | null {
  const m = /(?:^|\/)(\d{4}-\d{2}-\d{2})\.md$/.exec(filePath)
  return m?.[1] ?? null
}

/** Today as `YYYY-MM-DD` in local time. */
export function todayLocal(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Vault path of the day note a date belongs to, below `folder`. */
export function dayNotePath(folder: string, date: string): string {
  return `${folder}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date}.md`
}
