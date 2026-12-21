/**
 * Bases expression evaluator — walks the AST against one row's values and
 * returns a value. Pure interpretation, no `eval`. A thrown error, a missing
 * property, a division by zero or an unknown method becomes a visible
 * error/empty value rather than crashing the caller: `evaluateFormula` never
 * throws.
 *
 * Shared by formulas (display values) and filters (truthiness) — see
 * `evaluateCondition` for the filter entry point.
 */

import { parseFormula } from './parser.js'
import type { ExprNode, BinaryOp } from './ast.js'
import { FORMULA_FUNCTIONS, toDate, toNumber, stringify, isTruthy, isLink, isObject, isDuration, objectsEqual, parseDuration, makeDuration, addDuration, durationMs, ownEntry, linkMatchesText, UnsupportedRegexError } from './functions.js'
import type { FormulaValue } from './functions.js'
import { callMethod, DATE_MEMBERS, DURATION_MEMBERS } from './methods.js'

/** The context one expression is evaluated against: a row's property values. */
export interface FormulaContext {
  /** Resolves a property reference to a value, or null when absent. */
  resolve(name: string): FormulaValue
  /**
   * Optional file-method API for `file.hasTag(...)`, `file.inFolder(...)`,
   * `file.hasLink(...)` — predicates that act on the whole file rather than a
   * single property value. Omitted in a bare formula context (they then
   * return false).
   */
  fileApi?: {
    hasTag(tag: string): boolean
    inFolder(folder: string): boolean
    hasLink(target: string): boolean
    /** `file.hasProperty(name)` — the note has that frontmatter property. */
    hasProperty?(name: string): boolean
    /** `file.asLink(display?)` — a link to the file. */
    asLink?(display?: string): FormulaValue
  }
}

/** Result of evaluating an expression: a value, or a flagged error. */
export type FormulaResult =
  | { ok: true; value: FormulaValue }
  | { ok: false; error: string; unsupportedRegex?: true }

class EvalError extends Error {}

/** Member names the evaluator understands on a value (`x.length`, `d.year`, `link.path`). */
const MEMBER_NAMES: ReadonlySet<string> = new Set(['length', 'path', ...Object.keys(DATE_MEMBERS), ...Object.keys(DURATION_MEMBERS)])

/**
 * File fields a link has (`file("Notes/a.md").name`, `link.asFile().folder`). A link doubles as the
 * file reference in this value model; these are the fields derivable from its path. `size`,
 * `ctime` and the like need the index and are only available as `file.*` of a row.
 */
const LINK_MEMBERS: Readonly<Record<string, (path: string) => string>> = {
  path: (p) => p,
  name: (p) => p.slice(p.lastIndexOf('/') + 1),
  basename: (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]*$/, ''),
  ext: (p) => {
    const name = p.slice(p.lastIndexOf('/') + 1)
    const dot = name.lastIndexOf('.')
    return dot > 0 ? name.slice(dot + 1) : ''
  },
  folder: (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''),
}

/** Member access on an evaluated value. Throws on an unknown member. */
function memberOf(obj: FormulaValue, property: string): FormulaValue {
  // Object entries win over every built-in member name: `obj.length` is the entry "length" if there is one.
  if (isObject(obj)) return obj.entries.get(property) ?? null
  if (property === 'length') {
    if (Array.isArray(obj)) return obj.length
    if (typeof obj === 'string') return obj.length
  }
  // A duration — or a plain number read as milliseconds — has `.days`, `.hours`, …
  if (typeof obj === 'number' || isDuration(obj)) {
    const unit = ownEntry(DURATION_MEMBERS, property)
    if (unit) return unit(typeof obj === 'number' ? obj : durationMs(obj))
    if (isDuration(obj)) throw new EvalError(`Unknown member '${property}'`)
  }
  // Dates also arrive as epoch numbers (`file.ctime`) or ISO strings.
  const asDate = obj instanceof Date ? obj : typeof obj === 'number' || typeof obj === 'string' ? toDate(obj) : null
  if (asDate) {
    const field = ownEntry(DATE_MEMBERS, property)
    if (field) return field(asDate)
  }
  if (isLink(obj)) {
    const field = ownEntry(LINK_MEMBERS, property)
    if (field) return field(obj.path)
  }
  throw new EvalError(`Unknown member '${property}'`)
}

/**
 * Resolves a (possibly dotted) property reference. The tokenizer keeps
 * `file.tags.length` / `due.year` as ONE dotted name; when the whole name is
 * empty, the last segment is tried as a member of the shorter path.
 */
function evalProperty(name: string, ctx: FormulaContext): FormulaValue {
  const direct = ctx.resolve(name)
  if (direct !== null) return direct
  const dot = name.lastIndexOf('.')
  if (dot > 0) {
    const member = name.slice(dot + 1)
    // `file.properties.status`: the tokenizer keeps the dotted name whole, so look at what the shorter
    // path is. An object accepts ANY key; everything else only the built-in member names.
    let base: FormulaValue
    try {
      base = evalProperty(name.slice(0, dot), ctx)
    } catch (err) {
      // A prefix that merely MIGHT hold an object (`formula.x` of a broken formula) must not turn a
      // missing dotted name into an error it never was; only a member the evaluator knows keeps the error.
      // A server regex RE2 cannot run always surfaces (see evaluateCondition).
      if (MEMBER_NAMES.has(member) || err instanceof UnsupportedRegexError) throw err
      return null
    }
    if (base === null) return null
    if (isObject(base) || MEMBER_NAMES.has(member) || (isLink(base) && ownEntry(LINK_MEMBERS, member))) return memberOf(base, member)
  }
  return null
}

function evalNode(node: ExprNode, ctx: FormulaContext): FormulaValue {
  switch (node.kind) {
    case 'number':
    case 'string':
    case 'boolean':
      return node.value
    case 'regex':
      return { kind: 'regex', source: node.source, flags: node.flags }
    case 'null':
      return null
    case 'list':
      return node.elements.map((e) => evalNode(e, ctx))
    case 'property':
      return evalProperty(node.name, ctx)
    case 'unary': {
      const v = evalNode(node.operand, ctx)
      if (node.op === '!') return !isTruthy(v)
      const n = toNumber(v)
      if (n === null) throw new EvalError('Cannot negate non-numeric value')
      return -n
    }
    case 'logical': {
      const left = evalNode(node.left, ctx)
      // JavaScript-style short circuit: the operand VALUE is returned, not a
      // boolean, so `status || "none"` works as a default (filters still go
      // through isTruthy in evaluateCondition).
      if (node.op === '&&') return isTruthy(left) ? evalNode(node.right, ctx) : left
      // '||'
      return isTruthy(left) ? left : evalNode(node.right, ctx)
    }
    case 'binary':
      return evalBinary(node.op, node.left, node.right, ctx)
    case 'call': {
      // `if` is lazy like Obsidian's: only the chosen branch runs, so `if(price, price.toFixed(2))`
      // does not fail on a note without `price`.
      if (node.name === 'if') {
        if (node.args.length < 2) throw new EvalError('if() needs at least 2 arguments')
        const branch = isTruthy(evalNode(node.args[0]!, ctx)) ? node.args[1] : node.args[2]
        return branch ? evalNode(branch, ctx) : null
      }
      const fn = ownEntry(FORMULA_FUNCTIONS, node.name)
      if (!fn) throw new EvalError(`Unknown function '${node.name}'`)
      return fn(node.args.map((a) => evalNode(a, ctx)))
    }
    case 'method': {
      // File predicates: `file.hasTag(...)`, `file.inFolder(...)`, `file.hasLink(...)`
      // act on the whole file, not a resolved value — route to the file API.
      if (node.object.kind === 'property' && node.object.name === 'file') {
        const arg = node.args.length > 0 ? stringify(evalNode(node.args[0]!, ctx)) : ''
        const api = ctx.fileApi
        if (!api) return false
        // `hasTag(...values)` is variadic in Obsidian: true when the file has ANY of the tags.
        if (node.method === 'hasTag') {
          if (node.args.length <= 1) return api.hasTag(arg)
          return node.args.some((a) => api.hasTag(stringify(evalNode(a, ctx))))
        }
        if (node.method === 'inFolder') return api.inFolder(arg)
        if (node.method === 'hasLink') return api.hasLink(arg)
        if (node.method === 'hasProperty' && api.hasProperty) return api.hasProperty(arg)
        if (node.method === 'asLink' && api.asLink) return api.asLink(node.args.length > 0 ? arg : undefined)
        throw new EvalError(`Unknown file method '${node.method}'`)
      }
      const receiver = evalNode(node.object, ctx)
      // List lambdas: the argument is an expression evaluated per element with
      // implicit `value` / `index` (/ `acc`), so it must NOT be evaluated up front.
      if (Array.isArray(receiver) && (node.method === 'map' || node.method === 'filter' || node.method === 'reduce')) {
        return evalLambda(node.method, receiver, node.args, ctx)
      }
      const args = node.args.map((a) => evalNode(a, ctx))
      return callMethod(receiver, node.method, args)
    }
    case 'member':
      return memberOf(evalNode(node.object, ctx), node.property)
    case 'index': {
      const idx = evalNode(node.index, ctx)
      // `note["due-date"]` / `file["x"]` / `formula["x"]`: property access by
      // string key (the way to name a property that is not a plain identifier).
      if (node.object.kind === 'property' && typeof idx === 'string'
        && (node.object.name === 'note' || node.object.name === 'file' || node.object.name === 'formula')) {
        return ctx.resolve(`${node.object.name}.${idx}`)
      }
      const obj = evalNode(node.object, ctx)
      if (isObject(obj)) {
        // A number names the entry of that text: a frontmatter key `2024` is the entry "2024".
        const key = typeof idx === 'string' ? idx : typeof idx === 'number' ? String(idx) : null
        return key === null ? null : (obj.entries.get(key) ?? null)
      }
      if (Array.isArray(obj)) {
        const n = toNumber(idx)
        if (n === null) return null
        return obj[Math.trunc(n)] ?? null
      }
      return null
    }
    default:
      throw new EvalError('Unknown expression')
  }
}

/** Scope variables a lambda body can read besides the row's properties. */
function withScope(ctx: FormulaContext, scope: Record<string, FormulaValue>): FormulaContext {
  return {
    ...ctx,
    resolve(name: string): FormulaValue {
      if (name in scope) return scope[name]!
      return ctx.resolve(name)
    },
  }
}

/** `list.map(expr)`, `list.filter(expr)`, `list.reduce(expr, initial)`. */
function evalLambda(method: string, list: FormulaValue[], args: ExprNode[], ctx: FormulaContext): FormulaValue {
  const body = args[0]
  if (!body) throw new EvalError(`${method}() needs an expression`)
  if (method === 'reduce') {
    let acc: FormulaValue = args[1] ? evalNode(args[1], ctx) : null
    list.forEach((value, index) => {
      acc = evalNode(body, withScope(ctx, { value, index, acc }))
    })
    return acc
  }
  const out: FormulaValue[] = []
  list.forEach((value, index) => {
    const r = evalNode(body, withScope(ctx, { value, index }))
    if (method === 'map') out.push(r)
    else if (isTruthy(r)) out.push(value)
  })
  return out
}

function evalBinary(op: BinaryOp, leftNode: ExprNode, rightNode: ExprNode, ctx: FormulaContext): FormulaValue {
  const left = evalNode(leftNode, ctx)
  const right = evalNode(rightNode, ctx)

  // Comparisons
  if (op === '==' || op === '!=') {
    const eq = looseEquals(left, right)
    return op === '==' ? eq : !eq
  }
  if (op === '<' || op === '<=' || op === '>' || op === '>=') {
    const cmp = compare(left, right)
    if (cmp === null) return false
    switch (op) {
      case '<': return cmp < 0
      case '<=': return cmp <= 0
      case '>': return cmp > 0
      case '>=': return cmp >= 0
    }
  }

  if (op === '+' || op === '-') {
    const sign = op === '+' ? 1 : -1
    const ld = left instanceof Date ? left : null
    const rd = right instanceof Date ? right : null
    // Date ± duration: `date + "1M"`, `now() - "1 week"`, `now() + duration("1d")`.
    if (ld) {
      const d = isDuration(right) ? right : typeof right === 'string' ? parseDuration(right) : null
      if (d) return addDuration(ld, d, sign)
    }
    // Duration + date (only `+` commutes).
    if (op === '+' && rd && isDuration(left)) return addDuration(rd, left, 1)
    // Date - Date → a duration (Obsidian semantics); in arithmetic it still reads as milliseconds.
    if (op === '-' && ld && rd) return makeDuration(0, ld.getTime() - rd.getTime())
    // Duration ± duration (the right side may be a duration string).
    if (isDuration(left)) {
      const d = isDuration(right) ? right : typeof right === 'string' ? parseDuration(right) : null
      if (d) return makeDuration(left.months + sign * d.months, left.ms + sign * d.ms)
    }
  }

  // A duration times a plain number stays a duration: `duration("5h") * 2`. Division does not: the
  // long-standing `(a - b) / 86400000` must keep giving a plain number of days.
  if (op === '*') {
    const dur = isDuration(left) ? left : isDuration(right) ? right : null
    const other = dur === left ? right : left
    if (dur && typeof other === 'number') return makeDuration(dur.months * other, dur.ms * other)
  }

  // `+` as in JavaScript: a text on either side concatenates (`"1" + "2"` is "12"), otherwise it
  // adds. Frontmatter numbers arrive as numbers (`typedScalar`), so `price + 1` still adds.
  if (op === '+') {
    if (typeof left === 'string' || typeof right === 'string') return stringify(left) + stringify(right)
    const ln = toNumber(left)
    const rn = toNumber(right)
    if (ln === null || rn === null) return stringify(left) + stringify(right)
    return ln + rn
  }

  // Remaining arithmetic
  const ln = toNumber(left)
  const rn = toNumber(right)
  if (ln === null || rn === null) throw new EvalError('Arithmetic on non-numeric value')
  switch (op) {
    case '-': return ln - rn
    case '*': return ln * rn
    case '/':
      if (rn === 0) throw new EvalError('Division by zero')
      return ln / rn
    case '%':
      if (rn === 0) throw new EvalError('Modulo by zero')
      return ln % rn
    default:
      throw new EvalError(`Unsupported operator '${op}'`)
  }
}

function looseEquals(a: FormulaValue, b: FormulaValue): boolean {
  // Objects are equal when structurally equal (Slatebase's choice, the docs are silent); never equal to a non-object.
  if (isObject(a) || isObject(b)) return isObject(a) && isObject(b) && objectsEqual(a, b)
  // Link equality: same target file, found like Obsidian finds files (case-blind, `.md` optional,
  // a bare name matches the note in a folder).
  if (isLink(a) && isLink(b)) return linkMatchesText(a.path, b.path)
  // A link against stored text: `author == this` with `author: "[[Note]]"`.
  if (isLink(a)) return b !== null && linkMatchesText(a.path, stringify(b))
  if (isLink(b)) return a !== null && linkMatchesText(b.path, stringify(a))
  const an = toNumber(a)
  const bn = toNumber(b)
  if (an !== null && bn !== null) return an === bn
  // Text compares exactly, with case, like Obsidian (`"Todo" == "todo"` is false). Use
  // `.lower()` on both sides for a case-blind test.
  return stringify(a) === stringify(b)
}

/** Returns negative/zero/positive, or null when the two are not comparable. */
function compare(a: FormulaValue, b: FormulaValue): number | null {
  // A missing (empty) value is not ordered against anything: `price < 10` is
  // false for a note without `price`, never an accident of string ordering.
  if (a === null || b === null) return null
  // An object has no order: `<`/`>` on one is "not comparable", like a missing value.
  if (isObject(a) || isObject(b)) return null
  const ad = a instanceof Date ? a : toDate(a)
  const bd = b instanceof Date ? b : toDate(b)
  if (ad && bd && (a instanceof Date || b instanceof Date)) {
    return ad.getTime() - bd.getTime()
  }
  const an = toNumber(a)
  const bn = toNumber(b)
  if (an !== null && bn !== null) return an - bn
  return stringify(a).toLowerCase().localeCompare(stringify(b).toLowerCase())
}

/**
 * Parses and evaluates an expression against a row context. Never throws:
 * returns `{ ok: false, error }` on any parse or evaluation failure.
 */
export function evaluateFormula(source: string, ctx: FormulaContext): FormulaResult {
  try {
    const ast = parseFormula(source)
    const value = evalNode(ast, ctx)
    return { ok: true, value }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Formula error'
    // Keep the kind: a filter reading this formula must report it, not treat it as "no".
    if (err instanceof UnsupportedRegexError) return { ok: false, error: message, unsupportedRegex: true }
    return { ok: false, error: message }
  }
}

/**
 * Evaluates an expression as a boolean filter condition. A parse/eval failure
 * is `false` (a broken condition excludes the row rather than crashing the
 * query) — this is the filter entry point for the query engine. The one
 * exception is `UnsupportedRegexError` (a server-side regex RE2 cannot run),
 * which is rethrown so the caller can report it instead of matching nothing.
 */
export function evaluateCondition(source: string, ctx: FormulaContext): boolean {
  try {
    return isTruthy(evalNode(parseFormula(source), ctx))
  } catch (err) {
    // A regex the server engine cannot run is not a "no": let the caller (query_base) report it.
    if (err instanceof UnsupportedRegexError) throw err
    return false
  }
}

/**
 * Like `evaluateCondition`, but reports why a condition could not be evaluated, so a filter with a
 * typo is shown to the user instead of silently emptying the view.
 */
export function checkCondition(source: string, ctx: FormulaContext): { ok: true; value: boolean } | { ok: false; error: string } {
  try {
    return { ok: true, value: isTruthy(evalNode(parseFormula(source), ctx)) }
  } catch (err) {
    if (err instanceof UnsupportedRegexError) throw err
    return { ok: false, error: err instanceof Error ? err.message : 'Filter error' }
  }
}

/** Formats a value for display in a table cell. */
export function formatFormulaValue(value: FormulaValue): string {
  if (value === null) return ''
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '' // an invalid Date has no ISO string (toISOString would throw)
    // A bare calendar date is LOCAL midnight (see toDate), so render the local
    // Y-M-D rather than toISOString() — the latter would shift it to the UTC
    // day and show the day before in a positive timezone.
    if (value.getHours() === 0 && value.getMinutes() === 0 && value.getSeconds() === 0 && value.getMilliseconds() === 0) {
      const y = value.getFullYear()
      const mo = String(value.getMonth() + 1).padStart(2, '0')
      const d = String(value.getDate()).padStart(2, '0')
      return `${y}-${mo}-${d}`
    }
    return value.toISOString()
  }
  return stringify(value)
}

/** The implicit variables of a list lambda body (`map`/`filter`/`reduce`). */
const LAMBDA_VARIABLES: ReadonlySet<string> = new Set(['value', 'index', 'acc'])

/**
 * Walks an AST adding every property reference (`status`, `note.price`, `file.tags`, `formula.x`)
 * to `into`. Inside a lambda body `value`/`index`/`acc` are its variables, not columns.
 */
function collectRefs(node: ExprNode, into: Set<string>, inLambda = false): void {
  switch (node.kind) {
    case 'property': {
      // Bare `file` is only the receiver of `file.hasTag(...)` & co., not a column.
      if (node.name === 'file') return
      if (inLambda && LAMBDA_VARIABLES.has(node.name.split('.')[0]!)) return
      // `title.length` / `due.year` read a member of `title` / `due`.
      const dot = node.name.lastIndexOf('.')
      if (dot > 0 && MEMBER_NAMES.has(node.name.slice(dot + 1))) {
        collectRefs({ kind: 'property', name: node.name.slice(0, dot) }, into, inLambda)
        return
      }
      into.add(node.name)
      return
    }
    case 'unary':
      collectRefs(node.operand, into, inLambda)
      return
    case 'binary':
    case 'logical':
      collectRefs(node.left, into, inLambda)
      collectRefs(node.right, into, inLambda)
      return
    case 'call':
      node.args.forEach((a) => collectRefs(a, into, inLambda))
      return
    case 'list':
      node.elements.forEach((e) => collectRefs(e, into, inLambda))
      return
    case 'member':
      collectRefs(node.object, into, inLambda)
      return
    case 'method': {
      // `file.hasLink(x)` reads the note's link list, which the query must then carry.
      if (node.method === 'hasLink' && node.object.kind === 'property' && (node.object.name === 'file' || node.object.name === 'this.file')) {
        into.add(`${node.object.name}.links`)
      }
      collectRefs(node.object, into, inLambda)
      // The first argument of map/filter/reduce is the lambda body.
      const lambda = node.method === 'map' || node.method === 'filter' || node.method === 'reduce'
      node.args.forEach((a, i) => collectRefs(a, into, inLambda || (lambda && i === 0)))
      return
    }
    case 'index':
      if (node.object.kind === 'property' && node.index.kind === 'string'
        && (node.object.name === 'note' || node.object.name === 'file' || node.object.name === 'formula')) {
        into.add(`${node.object.name}.${node.index.value}`)
        return
      }
      collectRefs(node.object, into, inLambda)
      collectRefs(node.index, into, inLambda)
      return
    default:
      return
  }
}

/**
 * Collects the property references an expression reads, by parsing it — so
 * `title.contains("x")` yields `title`, not `title.contains`, and names inside
 * string literals are ignored. An unparseable expression references nothing
 * (it evaluates to false / `#ERR` anyway).
 */
export function collectExpressionRefs(source: string, into: Set<string>): void {
  try {
    collectRefs(parseFormula(source), into)
  } catch {
    // unparseable: nothing to fetch
  }
}
