import { describe, it, expect, vi, afterEach } from 'vitest'
import { evaluateFormula, evaluateCondition } from './evaluator.js'
import { setRegexFactory, regexCacheSize, UnsupportedRegexError, type RegexFactory } from './functions.js'

const ctx = { resolve: () => null }

function ev(src: string) {
  return evaluateFormula(src, ctx)
}

afterEach(() => setRegexFactory(null))

describe('regex factory and compile cache', () => {
  it('compiles a pattern once, not once per evaluation', () => {
    const factory = vi.fn<RegexFactory>((s, f) => new RegExp(s, f))
    setRegexFactory(factory)
    for (let i = 0; i < 100; i++) expect(ev('/^a.c$/.matches("abc")')).toEqual({ ok: true, value: true })
    expect(factory).toHaveBeenCalledTimes(1)
    expect(factory).toHaveBeenCalledWith('^a.c$', '')
  })

  it('keys the cache on source and flags', () => {
    const factory = vi.fn<RegexFactory>((s, f) => new RegExp(s, f))
    setRegexFactory(factory)
    ev('"a-b".replace(/-/, "+")')
    ev('"a-b".replace(/-/g, "+")')
    ev('"a-b".replace(/-/g, "+")')
    expect(factory.mock.calls).toEqual([['-', ''], ['-', 'g']])
  })

  it('stays bounded', () => {
    setRegexFactory(null)
    for (let i = 0; i < 300; i++) ev(`/x${i}/.matches("x")`)
    expect(regexCacheSize()).toBe(256)
  })

  it('setRegexFactory clears the cache', () => {
    ev('/a/.matches("a")')
    expect(regexCacheSize()).toBeGreaterThan(0)
    setRegexFactory(null)
    expect(regexCacheSize()).toBe(0)
  })

  it('a cached g regex starts every use at lastIndex 0', () => {
    expect(ev('/a/g.matches("a")')).toEqual({ ok: true, value: true })
    expect(ev('/a/g.matches("a")')).toEqual({ ok: true, value: true })
    expect(ev('"a-b-c".replace(/-/y, "+")')).toEqual({ ok: true, value: 'a-b-c' })
  })

  it('an invalid pattern is cached as a visible error', () => {
    const factory = vi.fn<RegexFactory>((s, f) => new RegExp(s, f))
    setRegexFactory(factory)
    expect(ev('/(/.matches("x")')).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid regex/) })
    expect(ev('/(/.matches("x")')).toMatchObject({ ok: false, error: expect.stringMatching(/Invalid regex/) })
    expect(factory).toHaveBeenCalledTimes(1)
  })
})

describe('a pattern the engine does not support', () => {
  const unsupported: RegexFactory = (s, f) => {
    if (s.includes('(?=')) throw new UnsupportedRegexError(`Regex /${s}/ is not supported`)
    return new RegExp(s, f)
  }

  it('is a visible formula error, not a silent false', () => {
    setRegexFactory(unsupported)
    expect(ev('/a(?=b)/.matches("ab")')).toEqual({ ok: false, error: 'Regex /a(?=b)/ is not supported', unsupportedRegex: true })
    expect(ev('"ab".replace(/a(?=b)/, "x")').ok).toBe(false)
    expect(ev('"ab".split(/a(?=b)/)').ok).toBe(false)
  })

  it('escapes evaluateCondition so the caller can report it', () => {
    setRegexFactory(unsupported)
    expect(() => evaluateCondition('/a(?=b)/.matches("ab")', ctx)).toThrow(UnsupportedRegexError)
    // Other failures in a condition still just exclude the row.
    expect(evaluateCondition('nope(', ctx)).toBe(false)
  })

  it('is cached: the engine is asked once per pattern', () => {
    const factory = vi.fn<RegexFactory>(unsupported)
    setRegexFactory(factory)
    for (let i = 0; i < 5; i++) expect(ev('/a(?=b)/.matches("ab")').ok).toBe(false)
    expect(factory).toHaveBeenCalledTimes(1)
  })

  it('keeps its kind through a dotted member of a formula (formula.x.length)', () => {
    setRegexFactory(unsupported)
    const formulaCtx = {
      resolve: (name: string) => {
        if (name !== 'formula.x') return null
        const r = ev('"ab".replace(/a(?=b)/, "x")')
        if (!r.ok) throw r.unsupportedRegex ? new UnsupportedRegexError(r.error) : new Error(r.error)
        return r.value
      },
    }
    expect(() => evaluateCondition('formula.x.foo', formulaCtx)).toThrow(UnsupportedRegexError)
  })

  it('works with the native default (the browser)', () => {
    expect(ev('/a(?=b)/.matches("ab")')).toEqual({ ok: true, value: true })
  })
})
