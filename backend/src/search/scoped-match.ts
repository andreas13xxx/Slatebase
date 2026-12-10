/**
 * Scopes of the text operators (`line:`, `section:`, `block:`, `content:`,
 * `task:`, `task-todo:`, `task-done:`, `match-case:`, `ignore-case:`): how a
 * file's lines split into lines, blocks, sections, task lines or the whole
 * file. `query-evaluator.ts` matches an operator's sub-query inside each scope.
 * Pure functions over the file content, no I/O.
 */

import type { TextOperatorType } from './query-parser.js'

const TASK_LINE = /^\s*[-*+]\s+\[(.)\]\s/
const HEADING_LINE = /^#{1,6}\s/

/** Splits the lines into `[start, end)` ranges for a scope. */
export function ranges(lines: string[], type: TextOperatorType): Array<[number, number]> {
  switch (type) {
    case 'section': {
      const out: Array<[number, number]> = []
      let start = 0
      for (let i = 1; i < lines.length; i++) {
        if (HEADING_LINE.test(lines[i]!)) { out.push([start, i]); start = i }
      }
      out.push([start, lines.length])
      return out
    }
    case 'block': {
      const out: Array<[number, number]> = []
      let start = -1
      for (let i = 0; i <= lines.length; i++) {
        const blank = i === lines.length || lines[i]!.trim() === ''
        if (!blank && start < 0) start = i
        if (blank && start >= 0) { out.push([start, i]); start = -1 }
      }
      return out
    }
    case 'line':
    case 'task':
    case 'task-todo':
    case 'task-done':
      return lines.map((_, i): [number, number] => [i, i + 1])
    default:
      return [[0, lines.length]] // content, match-case, ignore-case: the whole file
  }
}

/** Whether a line may be a scope of this operator (task operators only look at task lines). */
export function lineAllowed(line: string, type: TextOperatorType): boolean {
  if (type !== 'task' && type !== 'task-todo' && type !== 'task-done') return true
  const mark = TASK_LINE.exec(line)?.[1]
  if (mark === undefined) return false
  if (type === 'task-todo') return mark === ' '
  if (type === 'task-done') return mark !== ' '
  return true
}
