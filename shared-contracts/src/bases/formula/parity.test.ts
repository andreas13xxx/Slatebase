import { describe, it, expect } from 'vitest'
import { tokenize } from './tokenizer.js'
import { evaluateFormula } from './evaluator.js'
import type { FormulaContext } from './evaluator.js'
import type { FormulaValue } from './functions.js'

function ctxOf(values: Record<string, FormulaValue> = {}, fileApi?: FormulaContext['fileApi']): FormulaContext {
  const ctx: FormulaContext = { resolve: (name) => (name in values ? values[name]! : null) }
  if (fileApi) ctx.fileApi = fileApi
  return ctx
}

function ev(src: string, values: Record<string, FormulaValue> = {}): FormulaValue {
  const r = evaluateFormula(src, ctxOf(values))
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe('regex literals', () => {
  it('tokenizes a regex where a value is expected, division after a value', () => {
    expect(tokenize('/ab+c/gi').map((t) => t.type)).toEqual(['regex', 'eof'])
    expect(tokenize('a / b').map((t) => t.type)).toEqual(['identifier', 'operator', 'identifier', 'eof'])
    expect(tokenize('(4) / 2').map((t) => t.type)).toContain('operator')
  })

  it('keeps a slash inside a character class', () => {
    expect(ev('/[/]x/.matches("a/x")')).toBe(true)
  })

  it('matches()', () => {
    expect(ev('/^a.c$/.matches("abc")')).toBe(true)
    expect(ev('/^a.c$/.matches("abd")')).toBe(false)
  })

  it('replace with a regex: g flag controls first versus all', () => {
    expect(ev('"a-b-c".replace(/-/, "+")')).toBe('a+b-c')
    expect(ev('"a-b-c".replace(/-/g, "+")')).toBe('a+b+c')
    expect(ev('"a-b-c".replace("-", "+")')).toBe('a+b+c')
  })

  it('split with a regex and a limit', () => {
    expect(ev('"a1b22c".split(/[0-9]+/)')).toEqual(['a', 'b', 'c'])
    expect(ev('"a,b,c".split(",", 2)')).toEqual(['a', 'b'])
  })
})

describe('regex limits', () => {
  it('an oversized pattern is a visible error, not a silent "no match"', () => {
    const big = 'a'.repeat(300)
    expect(() => ev(`/${big}/.matches("${big}")`)).toThrow(/longer than 200/)
  })
  it('an invalid pattern is a visible error', () => {
    expect(() => ev('/(/.matches("x")')).toThrow(/Invalid regex/)
  })
  it('refuses a nested quantifier in the browser engine instead of hanging', () => {
    expect(() => ev('"aaaaaaaaaaaaaaaaaaaaaaaaaaaaa!".replace(/(a+)+$/, "x")')).toThrow(/nested quantifier/)
  })
})

describe('string / number / date methods', () => {
  it('string helpers', () => {
    expect(ev('"ab".repeat(3)')).toBe('ababab')
    expect(ev('"abc".reverse()')).toBe('cba')
    expect(ev('"hello world".title()')).toBe('Hello World')
    expect(ev('"abcdef".slice(1, 3)')).toBe('bc')
    expect(ev('"hello".containsAll("he", "lo")')).toBe(true)
    expect(ev('"hello".containsAny("x", "ell")')).toBe(true)
    expect(ev('"".isEmpty()')).toBe(true)
  })

  it('number helpers', () => {
    expect(ev('(2.1).ceil()')).toBe(3)
    expect(ev('x.floor()', { x: 2.9 })).toBe(2)
    expect(ev('x.isEmpty()', { x: 0 })).toBe(false)
  })

  it('date relative()', () => {
    expect(ev('(now() - "2 days").relative()')).toMatch(/ago/)
  })
})

describe('list methods', () => {
  const tags: FormulaValue = ['b', 'a', 'b', 'c']
  it('unique / sort / reverse / slice / flat', () => {
    expect(ev('t.unique()', { t: tags })).toEqual(['b', 'a', 'c'])
    expect(ev('t.sort()', { t: tags })).toEqual(['a', 'b', 'b', 'c'])
    expect(ev('t.reverse()', { t: tags })).toEqual(['c', 'b', 'a', 'b'])
    expect(ev('t.slice(1, 3)', { t: tags })).toEqual(['a', 'b'])
    expect(ev('t.flat()', { t: [['x'], 'y'] })).toEqual(['x', 'y'])
  })

  it('containsAll / containsAny / isEmpty', () => {
    expect(ev('t.containsAll("a", "b")', { t: tags })).toBe(true)
    expect(ev('t.containsAny("x", "c")', { t: tags })).toBe(true)
    expect(ev('t.containsAll("a", "x")', { t: tags })).toBe(false)
    expect(ev('t.isEmpty()', { t: [] })).toBe(true)
  })

  it('sorts numbers numerically', () => {
    expect(ev('n.sort()', { n: [10, 9, 100] })).toEqual([9, 10, 100])
  })
})

describe('lambdas', () => {
  it('map / filter use value and index', () => {
    expect(ev('n.map(value * 2)', { n: [1, 2, 3] })).toEqual([2, 4, 6])
    expect(ev('n.filter(value > 1)', { n: [1, 2, 3] })).toEqual([2, 3])
    expect(ev('n.filter(index == 0)', { n: [7, 8] })).toEqual([7])
  })

  it('reduce uses acc with an initial value', () => {
    expect(ev('n.reduce(acc + value, 0)', { n: [1, 2, 3] })).toBe(6)
  })

  it('a lambda body can read row properties and members of value', () => {
    expect(ev('t.map(value + suffix)', { t: ['a', 'b'], suffix: '!' })).toEqual(['a!', 'b!'])
    expect(ev('t.filter(value.length > 1)', { t: ['a', 'bb'] })).toEqual(['bb'])
  })

  it('chains', () => {
    expect(ev('n.filter(value > 1).map(value * 10).reduce(acc + value, 0)', { n: [1, 2, 3] })).toBe(50)
  })
})

describe('global functions', () => {
  it('duration / escapeHTML / html / icon / random', () => {
    expect(ev('duration("2h")')).toEqual({ kind: 'duration', months: 0, ms: 7_200_000 })
    expect(ev('duration("5h") * 2')).toEqual({ kind: 'duration', months: 0, ms: 36_000_000 })
    expect(ev('escapeHTML("<a & \\"b\\">")')).toBe('&lt;a &amp; &quot;b&quot;&gt;')
    expect(ev('html("<b>x</b>")')).toEqual({ kind: 'html', html: '<b>x</b>' })
    expect(ev('icon("star")')).toEqual({ kind: 'icon', name: 'star' })
    const r = ev('random()')
    expect(typeof r === 'number' && r >= 0 && r < 1).toBe(true)
  })

  it('file() builds a link, image() an image value', () => {
    expect(ev('file("a/b.md").path')).toBe('a/b.md')
    expect(ev('image("pic.png")')).toEqual({ kind: 'image', path: 'pic.png' })
    expect(ev('image(link("Covers/a.png"))')).toEqual({ kind: 'image', path: 'Covers/a.png' })
  })

  it('html / icon / image read as text wherever text is expected', () => {
    expect(ev('html("<b>x</b>").contains("<b>")')).toBe(true)
    expect(ev('"got " + icon("star")')).toBe('got star')
    expect(ev('icon("star").isType("string")')).toBe(true)
    expect(ev('if(html(""), 1, 2)')).toBe(2)
  })
})

describe('durations', () => {
  const local = (y: number, mo: number, d: number, h = 0, mi = 0): Date => new Date(y, mo - 1, d, h, mi)

  it('adds a month by the calendar (the Obsidian docs example)', () => {
    expect(ev('date("2024-12-01") + "1M" + "4h" + "3m"')).toEqual(local(2025, 1, 1, 4, 3))
    expect(ev('date("2024-01-31") + "1M"')).toEqual(local(2024, 2, 29))
    expect(ev('date("2024-03-15") - "1y"')).toEqual(local(2023, 3, 15))
  })

  it('moves a date by a duration value, on either side of +', () => {
    expect(ev('date("2026-01-01") + duration("1d")')).toEqual(local(2026, 1, 2))
    expect(ev('duration("1d") + date("2026-01-01")')).toEqual(local(2026, 1, 2))
    expect(ev('date("2026-01-01") + (duration("1d") * 2)')).toEqual(local(2026, 1, 3))
    expect(ev('date("2026-01-03") - duration("2 days")')).toEqual(local(2026, 1, 1))
  })

  it('scales and combines durations', () => {
    expect(ev('(duration("1h") + duration("30m")).minutes')).toBe(90)
    // Division gives a plain number (milliseconds), so `(a - b) / 86400000` stays a day count.
    expect(ev('duration("3h") / 2')).toBe(5_400_000)
    expect(ev('(2 * duration("1h")).hours')).toBe(2)
    expect(ev('duration("1h") - "15m"')).toEqual({ kind: 'duration', months: 0, ms: 2_700_000 })
  })

  it('knows its type, truthiness and text form', () => {
    expect(ev('duration("1d").isType("duration")')).toBe(true)
    expect(ev('if(duration("0s"), "y", "n")')).toBe('n')
    expect(ev('"" + duration("1y") ')).toBe('1y')
    expect(ev('"" + (duration("26h") + duration("5m"))')).toBe('1d 2h 5m')
    expect(ev('"" + (date("2026-01-01") - date("2026-01-03"))')).toBe('-2d')
  })

  it('reads an unknown member of a duration as an error, not as a date field', () => {
    expect(evaluateFormula('duration("1d").year', ctxOf()).ok).toBe(false)
  })

  it('date.millisecond', () => {
    expect(ev('d.millisecond', { d: new Date(2026, 0, 1, 10, 0, 0, 123) })).toBe(123)
  })
})

describe('any-type and link methods', () => {
  it('isTruthy / isType', () => {
    expect(ev('"x".isTruthy()')).toBe(true)
    expect(ev('"".isTruthy()')).toBe(false)
    expect(ev('"x".isType("string")')).toBe(true)
    expect(ev('n.isType("list")', { n: [1] })).toBe(true)
    expect(ev('d.isType("date")', { d: new Date() })).toBe(true)
  })

  it('link asFile / linksTo', () => {
    expect(ev('link("Notes/A.md").linksTo("a")')).toBe(true)
    expect(ev('link("Notes/A.md").linksTo("b")')).toBe(false)
    expect(ev('link("x").asFile()')).toMatchObject({ kind: 'link', path: 'x' })
  })

  it('file.hasProperty / file.asLink go through the file API', () => {
    const api = {
      hasTag: () => false, inFolder: () => false, hasLink: () => false,
      hasProperty: (n: string) => n === 'status',
      asLink: (d?: string): FormulaValue => ({ kind: 'link', path: 'p.md', ...(d ? { display: d } : {}) }),
    }
    const run = (src: string) => {
      const r = evaluateFormula(src, ctxOf({}, api))
      if (!r.ok) throw new Error(r.error)
      return r.value
    }
    expect(run('file.hasProperty("status")')).toBe(true)
    expect(run('file.hasProperty("other")')).toBe(false)
    expect(run('file.asLink("Hi")')).toMatchObject({ path: 'p.md', display: 'Hi' })
  })
})

describe('duration members', () => {
  it('(date - date).days and friends', () => {
    expect(ev('(date("2026-01-11") - date("2026-01-01")).days')).toBe(10)
    expect(ev('(date("2026-01-01T12:00:00Z") - date("2026-01-01T00:00:00Z")).hours')).toBe(12)
    expect(ev('duration("90s").minutes')).toBe(1.5)
  })
  it('works on a property holding a duration and chains with number methods', () => {
    expect(ev('d.days.round()', { d: 86_400_000 * 2.4 })).toBe(2)
  })
})
