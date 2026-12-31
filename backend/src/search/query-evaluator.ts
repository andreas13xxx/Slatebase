/**
 * Evaluates a parsed search query (`query-expression.ts`) against one file.
 *
 * Two passes, so a file the metadata already rules out is never read:
 *  - `evaluateMeta()` — three-valued (true / false / unknown) on path, name, tags and properties only;
 *  - `evaluateContent()` — the full match on the file's lines, returning the hit ranges per line.
 *
 * Text matching follows the plain-text search: case-insensitive also ignores accents ("cafe" finds
 * "café"), and match ranges are mapped back onto the original line. Pure functions, no I/O.
 */

import { foldForSearch, foldQuery, toOriginalRange } from '@slatebase/shared-contracts'
import type { QueryNode } from './query-expression.js'
import { lineAllowed, ranges } from './scoped-match.js'
import { compileUserRegex } from './regex-safety.js'

/** A match inside a line: `[start, end)` offsets into the original line. */
export interface MatchRange {
  start: number
  end: number
}

/** Hit ranges per 0-based line index. */
export type LineHits = Map<number, MatchRange[]>

/** Outcome of matching a (sub-)query. */
export interface EvalResult {
  ok: boolean
  hits: LineHits
}

/** What the evaluator may ask about a file without reading it. */
export interface FileFacts {
  /** Vault-relative path. */
  path: string
  /** File name (last path segment). */
  name: string
  /** Whether a `file` node (tag / property / path / file) holds for this file. */
  matchesFileNode(node: Extract<QueryNode, { kind: 'file' }>): boolean
}

const NO_HITS: LineHits = new Map()

// ─── Metadata pass ───────────────────────────────────────────────────────────

/**
 * Three-valued evaluation on file metadata: `true`/`false` when metadata decides,
 * `null` when the answer depends on the file's text.
 */
export function evaluateMeta(node: QueryNode, facts: FileFacts): boolean | null {
  switch (node.kind) {
    case 'file':
      return facts.matchesFileNode(node)
    case 'field':
      return matchString(node.child, node.op === 'path' ? facts.path : facts.name)
    case 'text':
    case 'regex':
    case 'scope':
      return null
    case 'not': {
      const v = evaluateMeta(node.child, facts)
      return v === null ? null : !v
    }
    case 'and': {
      let unknown = false
      for (const c of node.children) {
        const v = evaluateMeta(c, facts)
        if (v === false) return false
        if (v === null) unknown = true
      }
      return unknown ? null : true
    }
    case 'or': {
      let unknown = false
      for (const c of node.children) {
        const v = evaluateMeta(c, facts)
        if (v === true) return true
        if (v === null) unknown = true
      }
      return unknown ? null : false
    }
  }
}

/** Matches a sub-query against a single string (the `path:( … )` / `file:( … )` field). */
function matchString(node: QueryNode, value: string): boolean {
  switch (node.kind) {
    case 'text':
      return foldForSearch(value).text.includes(foldQuery(node.value))
    case 'regex': {
      // Paths and names match case-insensitively, like the other path/name operators.
      const re = compile(node.source, node.flags, false)
      re.lastIndex = 0
      return re.test(value)
    }
    case 'not':
      return !matchString(node.child, value)
    case 'and':
      return node.children.every((c) => matchString(c, value))
    case 'or':
      return node.children.some((c) => matchString(c, value))
    default:
      return false
  }
}

// ─── Content pass ────────────────────────────────────────────────────────────

/** Per-file cache of folded lines (case-insensitive matching folds each line once). */
class LineCache {
  private readonly folded = new Map<number, ReturnType<typeof foldForSearch>>()

  constructor(readonly lines: string[]) {}

  foldedLine(i: number): ReturnType<typeof foldForSearch> {
    let f = this.folded.get(i)
    if (!f) {
      f = foldForSearch(this.lines[i]!)
      this.folded.set(i, f)
    }
    return f
  }
}

/**
 * Full evaluation of the query against a file.
 * @param lines The file's lines (`content.split('\n')`)
 * @param caseSensitive The search's default case handling (`match-case:`/`ignore-case:` override it)
 */
export function evaluateContent(node: QueryNode, facts: FileFacts, lines: string[], caseSensitive: boolean): EvalResult {
  return evalNode(node, facts, new LineCache(lines), 0, lines.length, caseSensitive)
}

function evalNode(node: QueryNode, facts: FileFacts, cache: LineCache, from: number, to: number, cs: boolean): EvalResult {
  switch (node.kind) {
    case 'text':
      return matchText(node.value, cache, from, to, cs)
    case 'regex':
      return matchRegex(node.source, node.flags, cache, from, to, cs)
    case 'file':
    case 'field':
      return { ok: evaluateMeta(node, facts) === true, hits: NO_HITS }
    case 'not':
      return { ok: !evalNode(node.child, facts, cache, from, to, cs).ok, hits: NO_HITS }
    case 'and': {
      const hits: LineHits = new Map()
      for (const c of node.children) {
        const r = evalNode(c, facts, cache, from, to, cs)
        if (!r.ok) return { ok: false, hits: NO_HITS }
        mergeHits(hits, r.hits)
      }
      return { ok: true, hits }
    }
    case 'or': {
      const hits: LineHits = new Map()
      let ok = false
      for (const c of node.children) {
        const r = evalNode(c, facts, cache, from, to, cs)
        if (!r.ok) continue
        ok = true
        mergeHits(hits, r.hits)
      }
      return { ok, hits: ok ? hits : NO_HITS }
    }
    case 'scope': {
      if (node.op === 'match-case' || node.op === 'ignore-case') {
        return evalNode(node.child, facts, cache, from, to, node.op === 'match-case')
      }
      if (node.op === 'content') return evalNode(node.child, facts, cache, from, to, cs)
      const hits: LineHits = new Map()
      let ok = false
      for (const [a, b] of ranges(cache.lines, node.op)) {
        const start = Math.max(a, from)
        const end = Math.min(b, to)
        if (start >= end) continue
        if (!lineAllowed(cache.lines[start]!, node.op)) continue
        const r = evalNode(node.child, facts, cache, start, end, cs)
        if (!r.ok) continue
        ok = true
        mergeHits(hits, r.hits)
      }
      return { ok, hits: ok ? hits : NO_HITS }
    }
  }
}

function matchText(value: string, cache: LineCache, from: number, to: number, cs: boolean): EvalResult {
  const needle = cs ? value : foldQuery(value)
  if (needle === '') return { ok: true, hits: NO_HITS }
  const hits: LineHits = new Map()
  for (let i = from; i < to; i++) {
    const line = cache.lines[i]!
    const folded = cs ? null : cache.foldedLine(i)
    const hay = folded ? folded.text : line
    let idx = hay.indexOf(needle)
    if (idx < 0) continue
    const found: MatchRange[] = []
    while (idx >= 0) {
      const [start, end] = folded ? toOriginalRange(folded, line, idx, idx + needle.length) : [idx, idx + needle.length]
      found.push({ start, end })
      idx = hay.indexOf(needle, idx + Math.max(needle.length, 1))
    }
    hits.set(i, found)
  }
  return { ok: hits.size > 0, hits }
}

function matchRegex(source: string, flags: string, cache: LineCache, from: number, to: number, cs: boolean): EvalResult {
  const re = compile(source, flags, cs)
  const hits: LineHits = new Map()
  for (let i = from; i < to; i++) {
    const line = cache.lines[i]!
    re.lastIndex = 0
    const found: MatchRange[] = []
    let m: RegExpExecArray | null
    while ((m = re.exec(line)) !== null) {
      found.push({ start: m.index, end: m.index + m[0].length })
      if (m[0].length === 0) re.lastIndex++
    }
    if (found.length > 0) hits.set(i, found)
  }
  return { ok: hits.size > 0, hits }
}

const compiled = new Map<string, RegExp>()

/** Compiles (and caches) a validated pattern. Case-insensitive unless the search is case-sensitive and the literal has no `i`. */
function compile(source: string, flags: string, cs: boolean): RegExp {
  const f = `g${flags.includes('i') || !cs ? 'i' : ''}`
  const key = `${f}/${source}`
  let re = compiled.get(key)
  if (!re) {
    if (compiled.size > 500) compiled.clear()
    re = compileUserRegex(source, f)
    compiled.set(key, re)
  }
  return re
}

function mergeHits(into: LineHits, from: LineHits): void {
  for (const [line, found] of from) {
    const existing = into.get(line)
    if (!existing) {
      into.set(line, [...found])
      continue
    }
    for (const r of found) {
      if (!existing.some((e) => e.start === r.start && e.end === r.end)) existing.push(r)
    }
  }
}
