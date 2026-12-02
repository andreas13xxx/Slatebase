/**
 * Open tasks (`- [ ]`) of a Markdown note, for the companion's task reminder.
 *
 * Only numbers and one heading text leave this module, never task text.
 *
 * @module companion/tasks
 */

/** What the task reminder needs from a note. */
export interface OpenTasks {
  /** Number of open tasks. */
  count: number
  /** 0-based line of the first open task. */
  firstLine: number
  /** Text of the nearest heading above the first open task, or null. */
  heading: string | null
}

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/
const HEADING_RE = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/
const TASK_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]\s+\S/

/**
 * Finds the open tasks of a note. Frontmatter and fenced code are skipped.
 *
 * @returns The open tasks, or null when there are none.
 */
export function findOpenTasks(content: string): OpenTasks | null {
  const lines = content.split('\n')
  let index = 0
  if (/^---\r?$/.test(lines[0] ?? '')) {
    const close = lines.findIndex((line, i) => i > 0 && /^---\r?$/.test(line))
    if (close > 0) index = close + 1
  }
  let fence: string | null = null
  let heading: string | null = null
  let count = 0
  let firstLine = -1
  let firstHeading: string | null = null
  for (; index < lines.length; index++) {
    const text = (lines[index] ?? '').replace(/\r$/, '')
    const fenceMatch = FENCE_RE.exec(text)
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? ''
      if (fence === null) fence = marker
      else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null
      continue
    }
    if (fence !== null) continue
    const h = HEADING_RE.exec(text)
    if (h) {
      heading = (h[1] ?? '').trim() || null
      continue
    }
    if (TASK_RE.test(text)) {
      count++
      if (firstLine < 0) {
        firstLine = index
        firstHeading = heading
      }
    }
  }
  return count === 0 ? null : { count, firstLine, heading: firstHeading }
}
