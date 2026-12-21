import { describe, it, expect } from 'vitest'
import { evaluateFormulaColumn, filterRows, wireRowToBaseRow } from './base-eval.js'
import type { BaseDocument } from './types.js'

const row = wireRowToBaseRow({ path: 'a.md', fileName: 'a', values: { status: ['Todo'], tags: ['Project'] } })
const ev = (formula: string) => {
  const r = evaluateFormulaColumn({ formulas: { f: formula }, views: [] }, row, 'f')
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe('== and != on text are case-sensitive, as in Obsidian', () => {
  it('compares text exactly', () => {
    expect(ev('status == "Todo"')).toBe(true)
    expect(ev('status == "todo"')).toBe(false)
    expect(ev('status != "todo"')).toBe(true)
    expect(ev('"Ä" == "ä"')).toBe(false)
  })
  it('lower() gives a case-blind test', () => {
    expect(ev('status.lower() == "todo"')).toBe(true)
  })
  it('a number still equals its text', () => {
    expect(ev('"10" == 10')).toBe(true)
  })
  it('filters use the same rule', () => {
    const doc: BaseDocument = { filters: 'status == "todo"', views: [{ type: 'table' }] }
    expect(filterRows([row], doc, doc.views[0]!).rows).toHaveLength(0)
  })
})
