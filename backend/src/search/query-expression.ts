/**
 * Boolean search-query parser — Obsidian's search syntax as an expression tree.
 *
 *   word word          — every term must match (AND); each term anywhere in the scope
 *   "exact phrase"     — a phrase
 *   a OR b             — either side (binds weaker than AND)
 *   ( … )              — grouping
 *   -term, -( … )      — negation
 *   /regex/            — a JavaScript regular expression (ReDoS-checked)
 *   path:… file:…      — the file path / file name contains (or regex-matches) the value; `path:(a OR b)` takes a sub-query
 *   tag:#x             — the file has the tag
 *   [key]  [key:value] — the file has the property (with that value); `property:key=value` is the long form
 *   line:( … ) block:( … ) section:( … ) task:( … ) task-todo:( … ) task-done:( … ) content:( … )
 *                      — the sub-query must match inside ONE line/block/section/task (content: the whole file)
 *   match-case:… ignore-case:… — the sub-query with that case handling
 *
 * Unknown `foo:bar` words stay plain text. The tree is plain JSON, so the search response can
 * hand it to the client, which renders "explain search terms" from it.
 */

import { validateRegexPattern } from './regex-safety.js'
import { SearchQueryValidationError } from './errors.js'
import type { TextOperatorType } from './query-parser.js'

// ─── Tree ────────────────────────────────────────────────────────────────────

/** Operators that test file metadata, not text. */
export type FileOperatorType = 'path' | 'file' | 'tag' | 'property'

/** A node of a parsed search query. */
export type QueryNode =
  | { kind: 'and'; children: QueryNode[] }
  | { kind: 'or'; children: QueryNode[] }
  | { kind: 'not'; child: QueryNode }
  /** A word (`phrase: false`) or a quoted phrase; both match as a substring. */
  | { kind: 'text'; value: string; phrase: boolean }
  | { kind: 'regex'; source: string; flags: string }
  /** `tag:` / `property:` / `[key:value]`, and `path:` / `file:` with a single value. */
  | { kind: 'file'; op: FileOperatorType; value: string; propertyKey?: string; propertyValue?: string; regex?: { source: string; flags: string } }
  /** `path:( … )` / `file:( … )`: a sub-query evaluated against the path or file name. */
  | { kind: 'field'; op: 'path' | 'file'; child: QueryNode }
  /** A text-scoping operator around a sub-query. */
  | { kind: 'scope'; op: TextOperatorType; child: QueryNode }

const SCOPE_OPERATORS: ReadonlySet<string> = new Set([
  'line', 'section', 'block', 'content', 'task-todo', 'task-done', 'task', 'match-case', 'ignore-case',
])
const FILE_OPERATORS: ReadonlySet<string> = new Set(['path', 'file', 'tag', 'property'])
const KEYWORD = /^(path|file|tag|property|line|section|block|content|task-todo|task-done|task|match-case|ignore-case):/

/** Most nodes one query may produce — a bound on work, far above any hand-written query. */
const MAX_NODES = 200
/** Deepest nesting of parentheses/operators. */
const MAX_DEPTH = 32

// ─── Parser ──────────────────────────────────────────────────────────────────

/**
 * Parses a query into a tree. Never fails on syntax: an unbalanced `(` closes at the end,
 * a stray `)` is ignored, an empty query gives an empty AND. Regex literals are validated.
 *
 * @throws RegexValidationError / RegexTooLongError for an invalid or unsafe `/regex/`
 * @throws SearchQueryValidationError for a query past the size/nesting bounds
 */
export function parseQueryExpression(input: string): QueryNode {
  const parser = new Parser(input)
  return simplify(parser.parseQuery())
}

/** A literal phrase query: the whole input matched as one substring (no syntax). */
export function literalQuery(input: string): QueryNode {
  return { kind: 'text', value: input, phrase: true }
}

/** A regex query over the free text (the regex toggle): the pattern as one `regex` node. */
export function regexNode(source: string, caseSensitive: boolean): QueryNode {
  validateRegexPattern(source)
  return { kind: 'regex', source, flags: caseSensitive ? '' : 'i' }
}

class Parser {
  private pos = 0
  private nodes = 0
  private depth = 0

  constructor(private readonly s: string) {}

  parseQuery(): QueryNode {
    const node = this.parseOr()
    // Stray `)` at top level: skip it and keep going (AND with the rest).
    const rest: QueryNode[] = [node]
    while (this.skipWs() && this.peek() === ')') {
      this.pos++
      rest.push(this.parseOr())
    }
    return rest.length === 1 ? node : { kind: 'and', children: rest }
  }

  private parseOr(): QueryNode {
    const parts: QueryNode[] = [this.parseAnd()]
    while (this.atOr()) {
      this.pos += 2
      parts.push(this.parseAnd())
    }
    return parts.length === 1 ? parts[0]! : { kind: 'or', children: parts }
  }

  private parseAnd(): QueryNode {
    const parts: QueryNode[] = []
    while (this.skipWs() && this.peek() !== ')' && !this.atOr()) {
      const node = this.parseUnary()
      if (node) parts.push(node)
    }
    return parts.length === 1 ? parts[0]! : { kind: 'and', children: parts }
  }

  private parseUnary(): QueryNode | null {
    if (this.peek() === '-' && this.pos + 1 < this.s.length && !/\s/.test(this.s[this.pos + 1]!)) {
      this.pos++
      const child = this.parsePrimary()
      return child ? this.count({ kind: 'not', child }) : null
    }
    return this.parsePrimary()
  }

  private parsePrimary(): QueryNode | null {
    const ch = this.peek()
    if (ch === '(') return this.parseGroup()
    if (ch === '"') return this.count({ kind: 'text', value: this.readQuoted(), phrase: true })
    if (ch === '/') {
      const re = this.tryReadRegex()
      if (re) return this.count({ kind: 'regex', ...re })
    }
    if (ch === '[' && this.s[this.pos + 1] !== '[') {
      const prop = this.tryReadBracketProperty()
      if (prop) return this.count(prop)
    }
    const keyword = KEYWORD.exec(this.s.slice(this.pos))
    if (keyword) {
      this.pos += keyword[0].length
      return this.parseOperator(keyword[1]!)
    }
    const word = this.readWord()
    return word === '' ? null : this.count({ kind: 'text', value: word, phrase: false })
  }

  private parseGroup(): QueryNode {
    this.pos++ // (
    if (++this.depth > MAX_DEPTH) throw new SearchQueryValidationError(`Search query nests deeper than ${MAX_DEPTH} levels`)
    const inner = this.parseOr()
    this.depth--
    if (this.skipWs() && this.peek() === ')') this.pos++
    return inner
  }

  private parseOperator(op: string): QueryNode | null {
    if (SCOPE_OPERATORS.has(op)) {
      const child = this.parseOperatorValue()
      return child ? this.count({ kind: 'scope', op: op as TextOperatorType, child }) : null
    }
    if (!FILE_OPERATORS.has(op)) return null
    if ((op === 'path' || op === 'file') && this.peek() === '(') {
      return this.count({ kind: 'field', op, child: this.parseGroup() })
    }
    if ((op === 'path' || op === 'file') && this.peek() === '/') {
      const re = this.tryReadRegex()
      if (re) return this.count({ kind: 'file', op, value: `/${re.source}/`, regex: re })
    }
    const raw = this.peek() === '"' ? this.readQuoted() : this.readWord()
    if (raw === '') return null
    if (op === 'tag') return this.count({ kind: 'file', op, value: raw.replace(/^#/, '') })
    if (op === 'property') {
      const eq = raw.indexOf('=')
      if (eq < 0) return this.count({ kind: 'file', op, value: raw, propertyKey: raw })
      return this.count({ kind: 'file', op, value: raw, propertyKey: raw.slice(0, eq), propertyValue: unquote(raw.slice(eq + 1)) })
    }
    return this.count({ kind: 'file', op: op as FileOperatorType, value: raw })
  }

  /** The value of a scoping operator: a group, a phrase, a regex or a word. */
  private parseOperatorValue(): QueryNode | null {
    const ch = this.peek()
    if (ch === '(') return this.parseGroup()
    if (ch === '"') return this.count({ kind: 'text', value: this.readQuoted(), phrase: true })
    if (ch === '/') {
      const re = this.tryReadRegex()
      if (re) return this.count({ kind: 'regex', ...re })
    }
    const word = this.readWord()
    return word === '' ? null : this.count({ kind: 'text', value: word, phrase: false })
  }

  /** `[key]`, `[key:value]`, `[key:"a b"]`. Not `[text](url)`. */
  private tryReadBracketProperty(): QueryNode | null {
    const close = this.s.indexOf(']', this.pos + 1)
    if (close < 0) return null
    if (this.s[close + 1] === '(' || this.s[close + 1] === '[') return null
    const body = this.s.slice(this.pos + 1, close)
    if (body.trim() === '' || body.includes('[')) return null
    const colon = body.indexOf(':')
    const key = (colon < 0 ? body : body.slice(0, colon)).trim()
    if (key === '' || /\s/.test(key)) return null
    this.pos = close + 1
    if (colon < 0) return { kind: 'file', op: 'property', value: key, propertyKey: key }
    const value = unquote(body.slice(colon + 1).trim())
    if (value === '') return { kind: 'file', op: 'property', value: key, propertyKey: key }
    return { kind: 'file', op: 'property', value: `${key}=${value}`, propertyKey: key, propertyValue: value }
  }

  /** `/source/flags?` — only `i` is honoured as a flag. Returns null if there is no closing slash. */
  private tryReadRegex(): { source: string; flags: string } | null {
    let i = this.pos + 1
    while (i < this.s.length && this.s[i] !== '/') {
      if (this.s[i] === '\\') i++
      i++
    }
    if (i >= this.s.length || i === this.pos + 1) return null
    const source = this.s.slice(this.pos + 1, i)
    this.pos = i + 1
    let flags = ''
    while (this.pos < this.s.length && /[a-z]/.test(this.s[this.pos]!)) {
      if (this.s[this.pos] === 'i') flags = 'i'
      this.pos++
    }
    validateRegexPattern(source)
    return { source, flags }
  }

  private readQuoted(): string {
    let i = this.pos + 1
    let out = ''
    while (i < this.s.length && this.s[i] !== '"') {
      if (this.s[i] === '\\' && i + 1 < this.s.length) { out += this.s[i + 1]; i += 2; continue }
      out += this.s[i]
      i++
    }
    this.pos = Math.min(i + 1, this.s.length)
    return out
  }

  /** A run of non-space characters, stopping at `(` and `)` (so `(a b)` groups even without spaces). */
  private readWord(): string {
    const start = this.pos
    while (this.pos < this.s.length && !/\s/.test(this.s[this.pos]!)) {
      const ch = this.s[this.pos]!
      if (ch === ')') break
      if (ch === '(') {
        // `[text](url)` is a Markdown link, not a group: keep `(url)` in the word.
        const close = this.s.indexOf(')', this.pos)
        if (this.s[this.pos - 1] !== ']' || close < 0) break
        this.pos = close + 1
        continue
      }
      this.pos++
    }
    if (this.pos === start && this.pos < this.s.length) {
      this.pos++ // a lone `(`/`)` reached here: consume it
      return ''
    }
    return this.s.slice(start, this.pos)
  }

  private atOr(): boolean {
    return this.s.startsWith('OR', this.pos)
      && (this.pos === 0 || /\s/.test(this.s[this.pos - 1]!))
      && (this.pos + 2 >= this.s.length || /[\s(]/.test(this.s[this.pos + 2]!))
  }

  /** Skips whitespace; returns whether input remains. */
  private skipWs(): boolean {
    while (this.pos < this.s.length && /\s/.test(this.s[this.pos]!)) this.pos++
    return this.pos < this.s.length
  }

  private peek(): string | undefined {
    return this.s[this.pos]
  }

  private count<T extends QueryNode>(node: T): T {
    if (++this.nodes > MAX_NODES) throw new SearchQueryValidationError(`Search query has more than ${MAX_NODES} terms`)
    return node
  }
}

function unquote(value: string): string {
  return value.length >= 2 && value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1).replace(/\\"/g, '"') : value
}

/** Flattens nested AND/OR of the same kind and unwraps single-child groups. */
function simplify(node: QueryNode): QueryNode {
  switch (node.kind) {
    case 'and':
    case 'or': {
      const children = node.children.map(simplify).flatMap((c) => (c.kind === node.kind ? c.children : [c]))
      return children.length === 1 ? children[0]! : { kind: node.kind, children }
    }
    case 'not':
      return { kind: 'not', child: simplify(node.child) }
    case 'scope':
    case 'field':
      return { ...node, child: simplify(node.child) }
    default:
      return node
  }
}

// ─── Inspection ──────────────────────────────────────────────────────────────

/** Whether matching the tree needs the file's text (else file metadata alone decides). */
export function needsContent(node: QueryNode): boolean {
  switch (node.kind) {
    case 'text':
    case 'regex':
    case 'scope':
      return true
    case 'file':
    case 'field':
      return false
    case 'not':
      return needsContent(node.child)
    default:
      return node.children.some(needsContent)
  }
}

/** Whether the tree is empty (an empty query). */
export function isEmptyQuery(node: QueryNode): boolean {
  return node.kind === 'and' && node.children.length === 0
}

/**
 * The text terms a replace may substitute (operators like `path:`/`tag:` may narrow the files
 * around them): the positive words and phrases, plus whether every one is a bare word.
 * `null` when the query holds an OR, a `/regex/`, a negated text term or a case operator —
 * a replace there would be ambiguous.
 */
export function replaceTerms(node: QueryNode): { terms: string[]; allWords: boolean } | null {
  const terms: string[] = []
  let allWords = true
  let ambiguous = false
  const walk = (n: QueryNode, negated: boolean): void => {
    switch (n.kind) {
      case 'text':
        if (negated) ambiguous = true
        else { terms.push(n.value); if (n.phrase) allWords = false }
        break
      case 'regex':
      case 'or':
        ambiguous = true
        break
      case 'not':
        walk(n.child, !negated)
        break
      case 'and':
        for (const c of n.children) walk(c, negated)
        break
      case 'scope':
        if (n.op === 'match-case' || n.op === 'ignore-case') ambiguous = true
        else walk(n.child, negated)
        break
      default:
        break
    }
  }
  walk(node, false)
  return ambiguous ? null : { terms, allWords }
}

/** All `file` nodes of the tree (tag/property lookups are resolved once per vault). */
export function collectFileNodes(node: QueryNode, out: Array<Extract<QueryNode, { kind: 'file' }>> = []): Array<Extract<QueryNode, { kind: 'file' }>> {
  switch (node.kind) {
    case 'file':
      out.push(node)
      break
    case 'not':
    case 'scope':
    case 'field':
      collectFileNodes(node.child, out)
      break
    case 'and':
    case 'or':
      for (const c of node.children) collectFileNodes(c, out)
      break
    default:
      break
  }
  return out
}
