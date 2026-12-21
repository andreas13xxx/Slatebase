/**
 * Bases expression parser — a Pratt (precedence-climbing) parser turning a
 * token stream into an `ExprNode` AST. Supports logical `&&`/`||`, comparisons,
 * additive/multiplicative arithmetic (incl. `%`), unary `-`/`!`, parenthesised
 * groups, list literals, `null`, global function calls, dotted property references, member access,
 * indexing and method calls. No `eval`.
 *
 * Precedence (loosest → tightest): `||` < `&&` < comparison < `+ -` < `* / %`
 * < unary < postfix (member / index / method).
 */

import { tokenize } from './tokenizer.js'
import type { Token } from './tokenizer.js'
import type { ExprNode, BinaryOp, LogicalOp } from './ast.js'

export type { ExprNode, BinaryOp, LogicalOp } from './ast.js'

/** Raised on a malformed expression. */
export class FormulaParseError extends Error {
  readonly pos: number
  constructor(message: string, pos: number) {
    super(message)
    this.name = 'FormulaParseError'
    this.pos = pos
  }
}

// Binding power per binary/logical operator (higher binds tighter).
const PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3, '!=': 3, '<': 3, '<=': 3, '>': 3, '>=': 3,
  '+': 4, '-': 4,
  '*': 5, '/': 5, '%': 5,
}

const LOGICAL_OPS = new Set<string>(['&&', '||'])

class Parser {
  private pos = 0
  private readonly tokens: Token[]
  constructor(tokens: Token[]) {
    this.tokens = tokens
  }

  private peek(): Token {
    return this.tokens[this.pos]!
  }

  private next(): Token {
    return this.tokens[this.pos++]!
  }

  private expect(type: Token['type']): Token {
    const tok = this.peek()
    if (tok.type !== type) {
      throw new FormulaParseError(`Expected ${type} but found '${tok.value || tok.type}'`, tok.pos)
    }
    return this.next()
  }

  parse(): ExprNode {
    const expr = this.parseExpression(0)
    if (this.peek().type !== 'eof') {
      const tok = this.peek()
      throw new FormulaParseError(`Unexpected trailing token '${tok.value}'`, tok.pos)
    }
    return expr
  }

  /** Precedence-climbing core (binary + logical operators). */
  private parseExpression(minBp: number): ExprNode {
    let left = this.parseUnary()

    for (;;) {
      const tok = this.peek()
      if (tok.type !== 'operator') break
      const op = tok.value
      const bp = PRECEDENCE[op]
      if (bp === undefined || bp < minBp) break
      this.next() // consume operator
      // Left-associative: right side must bind tighter than this level.
      const right = this.parseExpression(bp + 1)
      if (LOGICAL_OPS.has(op)) {
        left = { kind: 'logical', op: op as LogicalOp, left, right }
      } else {
        left = { kind: 'binary', op: op as BinaryOp, left, right }
      }
    }

    return left
  }

  private parseUnary(): ExprNode {
    const tok = this.peek()
    if (tok.type === 'operator' && (tok.value === '-' || tok.value === '!')) {
      this.next()
      return { kind: 'unary', op: tok.value, operand: this.parseUnary() }
    }
    return this.parsePostfix(this.parsePrimary())
  }

  /** Member access (`.x`), indexing (`[e]`) and method calls on a value. */
  private parsePostfix(node: ExprNode): ExprNode {
    let current = node
    for (;;) {
      const tok = this.peek()
      if (tok.type === 'dot') {
        this.next()
        const name = this.expect('identifier')
        // `.name(` → method call; `.name` → member access.
        if (this.peek().type === 'lparen') {
          const args = this.parseCallArgs()
          current = { kind: 'method', object: current, method: name.value, args }
        } else {
          current = { kind: 'member', object: current, property: name.value }
        }
      } else if (tok.type === 'lbracket') {
        this.next()
        const index = this.parseExpression(0)
        this.expect('rbracket')
        current = { kind: 'index', object: current, index }
      } else {
        break
      }
    }
    return current
  }

  /** Parse a parenthesised, comma-separated argument list (consumes `(` … `)`). */
  private parseCallArgs(): ExprNode[] {
    this.expect('lparen')
    const args: ExprNode[] = []
    if (this.peek().type !== 'rparen') {
      args.push(this.parseExpression(0))
      while (this.peek().type === 'comma') {
        this.next()
        args.push(this.parseExpression(0))
      }
    }
    this.expect('rparen')
    return args
  }

  private parsePrimary(): ExprNode {
    const tok = this.peek()

    switch (tok.type) {
      case 'number': {
        this.next()
        const value = Number(tok.value)
        if (Number.isNaN(value)) throw new FormulaParseError(`Invalid number '${tok.value}'`, tok.pos)
        return { kind: 'number', value }
      }
      case 'string':
        this.next()
        return { kind: 'string', value: tok.value }
      case 'boolean':
        this.next()
        return { kind: 'boolean', value: tok.value === 'true' }
      case 'regex':
        this.next()
        return { kind: 'regex', source: tok.value, flags: tok.flags ?? '' }
      case 'lparen': {
        this.next()
        const expr = this.parseExpression(0)
        this.expect('rparen')
        return expr
      }
      case 'lbracket': {
        // List literal `[a, b, c]` (Obsidian: `[1,2,3].contains(2)`, `[].isEmpty()`).
        this.next()
        const elements: ExprNode[] = []
        if (this.peek().type !== 'rbracket') {
          elements.push(this.parseExpression(0))
          while (this.peek().type === 'comma') {
            this.next()
            elements.push(this.parseExpression(0))
          }
        }
        this.expect('rbracket')
        return { kind: 'list', elements }
      }
      case 'identifier': {
        this.next()
        // A dotted identifier whose tail is immediately followed by `(` is a
        // method call on the property path before the tail, e.g.
        // `file.name.contains(x)` → method `contains` on property `file.name`,
        // and `price.toFixed(2)` → method `toFixed` on property `price`.
        if (this.peek().type === 'lparen') {
          const dot = tok.value.lastIndexOf('.')
          if (dot > 0) {
            const objectName = tok.value.slice(0, dot)
            const method = tok.value.slice(dot + 1)
            const args = this.parseCallArgs()
            return { kind: 'method', object: { kind: 'property', name: objectName }, method, args }
          }
          // No dot: a global function call, e.g. `date(...)`, `if(...)`.
          const args = this.parseCallArgs()
          return { kind: 'call', name: tok.value, args }
        }
        if (tok.value === 'null') return { kind: 'null' }
        return { kind: 'property', name: tok.value }
      }
      default:
        throw new FormulaParseError(`Unexpected token '${tok.value || tok.type}'`, tok.pos)
    }
  }
}

/** Most parsed expressions kept. A base has a few dozen; this only bounds a hostile one. */
const PARSE_CACHE_MAX = 512
/** source → AST. ASTs are never mutated, so one parse serves every row of every query. */
const parseCache = new Map<string, ExprNode>()

/**
 * Parses an expression source string into an AST. Cached: filters and formulas run once per
 * candidate row (up to 5000), and re-tokenizing the same text each time was most of the cost.
 * A source that fails to parse is not cached (it throws every time, with its message).
 */
export function parseFormula(source: string): ExprNode {
  const cached = parseCache.get(source)
  if (cached) return cached
  const ast = new Parser(tokenize(source)).parse()
  // shortcut: drop-oldest, not LRU; fine while a base holds far fewer than 512 expressions.
  if (parseCache.size >= PARSE_CACHE_MAX) parseCache.delete(parseCache.keys().next().value as string)
  parseCache.set(source, ast)
  return ast
}

/**
 * The syntax error of an expression, or null when it parses. For editors that check a formula
 * while it is typed (a plugin view's `formula` option, the formula fields of the toolbar).
 */
export function formulaSyntaxError(source: string): string | null {
  try {
    parseFormula(source)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}
