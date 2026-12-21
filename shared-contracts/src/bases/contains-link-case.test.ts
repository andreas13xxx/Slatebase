import { describe, it, expect } from 'vitest'
import { evaluateFormulaColumn, wireRowToBaseRow } from './base-eval.js'

const row = wireRowToBaseRow({ path: 'a.md', fileName: 'a', values: { status: ['Todo'] } })
const ev = (formula: string) => {
  const r = evaluateFormulaColumn({ formulas: { f: formula }, views: [] }, row, 'f')
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe('contains() and link equality ignore case, as in Obsidian', () => {
  it('text contains, containsAll, containsAny', () => {
    expect(ev('status.contains("todo")')).toBe(true)
    expect(ev('"Hello World".containsAll("hello", "WORLD")')).toBe(true)
    expect(ev('"Hello".containsAny("x", "ELL")')).toBe(true)
    expect(ev('"Hello".contains("z")')).toBe(false)
  })
  it('two links to the same file are equal however cased', () => {
    expect(ev('link("Notes/A") == link("notes/a")')).toBe(true)
    expect(ev('link("A.md") == link("a")')).toBe(true)
    expect(ev('link("A") == link("B")')).toBe(false)
    expect(ev('link("A") != link("a")')).toBe(false)
  })
})
