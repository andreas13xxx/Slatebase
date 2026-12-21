// M4: `.base` regexes run on RE2 server-side, so a pathological pattern cannot stall the event loop.

import { describe, it, expect, afterAll } from 'vitest'
import { evaluateFormula, setRegexFactory, UnsupportedRegexError } from '@slatebase/shared-contracts'
import { re2RegexFactory, installRe2RegexEngine } from './regex-engine.js'

const ctx = { resolve: () => null }
const ev = (src: string) => evaluateFormula(src, ctx)

afterAll(() => installRe2RegexEngine())

describe('RE2 regex engine for .base formulas', () => {
  it('matches the catastrophic-backtracking pattern in linear time', () => {
    // Native RegExp: ~20 s of blocked event loop for 27 a's (doubles per extra a).
    installRe2RegexEngine()
    const subject = 'a'.repeat(27) + 'b'
    const start = performance.now()
    expect(ev(`/(a+)+$/.matches("${subject}")`)).toEqual({ ok: true, value: false })
    expect(ev(`"${subject}".replace(/(a+)+$/, "x")`)).toEqual({ ok: true, value: subject })
    expect(performance.now() - start).toBeLessThan(1000)
  })

  it('gives the same results as the native engine for matches, replace and split', () => {
    const cases = [
      '/^a.c$/.matches("abc")',
      '/^a.c$/.matches("abd")',
      '/[/]x/.matches("a/x")',
      '/ÄRGER/i.matches("ärger")',
      '/\\bw/.matches("wörld straße")',
      '"a-b-c".replace(/-/, "+")',
      '"a-b-c".replace(/-/g, "+")',
      '"Ab aB".replace(/ab/gi, "x")',
      '"a1b22c".split(/[0-9]+/)',
      '"a, b,c".split(/,\\s*/, 2)',
    ]
    setRegexFactory(null)
    const native = cases.map(ev)
    installRe2RegexEngine()
    const re2 = cases.map(ev)
    expect(re2).toEqual(native)
    expect(native.every((r) => r.ok)).toBe(true)
    // An invalid pattern is the same visible error on both engines.
    setRegexFactory(null)
    const nativeInvalid = ev('/(/.matches("x")')
    installRe2RegexEngine()
    expect(ev('/(/.matches("x")')).toEqual(nativeInvalid)
    expect(nativeInvalid.ok).toBe(false)
  })

  it('reports lookaround and backreferences as unsupported', () => {
    for (const source of ['a(?=b)', 'a(?!b)', '(?<=a)b', '(?<!a)b', '(a)\\1']) {
      expect(() => re2RegexFactory(source, '')).toThrow(UnsupportedRegexError)
    }
    installRe2RegexEngine()
    const r = ev('/a(?=b)/.matches("ab")')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toContain('not supported on the server')
  })

  it('keeps an invalid pattern (invalid in JS too) as a plain syntax error, not "unsupported"', () => {
    expect(() => re2RegexFactory('(', '')).toThrow()
    expect(() => re2RegexFactory('(', '')).not.toThrow(UnsupportedRegexError)
  })

  it('rejects a flag JavaScript does not know, like the browser (RE2 alone accepts /a/x)', () => {
    expect(() => re2RegexFactory('a', 'x')).toThrow(SyntaxError)
    installRe2RegexEngine()
    expect(ev('/a/x.matches("a")')).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid regex/) })
  })
})
