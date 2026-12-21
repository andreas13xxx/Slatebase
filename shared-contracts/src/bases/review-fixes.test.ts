/**
 * Regression tests for the Bases review (2026-12): behaviour the Obsidian docs show that the
 * engine got wrong without an error.
 */
import { describe, it, expect } from 'vitest'
import { evaluateFormulaColumn, wireRowToBaseRow, buildQuerySpec, filterRows } from './base-eval.js'
import { buildPrefilterNode } from './prefilter.js'
import { computeSummaries } from './summaries.js'
import type { BaseDocument, BaseQueryRowWire } from './types.js'

const wire = (path: string, values: Record<string, string[]>, extra: Partial<BaseQueryRowWire> = {}): BaseQueryRowWire => ({
  path,
  fileName: path.replace(/^.*\//, '').replace(/\.md$/, ''),
  values,
  ...extra,
})

const row = (values: Record<string, string[]>, extra: Partial<BaseQueryRowWire> = {}) => wireRowToBaseRow(wire('Notes/a.md', values, extra))

const ev = (formula: string, r = row({}), thisRow?: ReturnType<typeof row>) => {
  const doc: BaseDocument = { formulas: { f: formula }, views: [] }
  const res = evaluateFormulaColumn(doc, r, 'f', thisRow)
  if (!res.ok) throw new Error(res.error)
  return res.value
}

describe('method and function lookup', () => {
  it('toString() works on every value type', () => {
    expect(ev('(123).toString()')).toBe('123')
    expect(ev('"abc".toString()')).toBe('abc')
    expect(ev('[1, 2].toString()')).toBe('1, 2')
  })
  it('Object.prototype names are not methods or functions', () => {
    expect(() => ev('constructor(1)')).toThrow(/Unknown function/)
    expect(() => ev('"a".valueOf()')).toThrow(/Unknown method/)
    expect(() => ev('now().constructor')).toThrow()
  })
})

describe('literals', () => {
  it('list literals', () => {
    expect(ev('[1, 2, 3].contains(2)')).toBe(true)
    expect(ev('[1, 2, 3].reduce(acc + value, 0)')).toBe(6)
    expect(ev('[3, 1, 2].sort()')).toEqual([1, 2, 3])
    expect(ev('[1, [2, 3]].flat()')).toEqual([1, 2, 3])
    expect(ev('[].isEmpty()')).toBe(true)
  })
  it('true/false/null take methods', () => {
    expect(ev('true.isType("boolean")')).toBe(true)
    expect(ev('null.isEmpty()')).toBe(true)
    expect(ev('null')).toBe(null)
  })
  it('string escapes follow JavaScript', () => {
    expect(ev('"say \\"hi\\""')).toBe('say "hi"')
  })
})

describe('typed index values', () => {
  it('false is false, numbers are numbers', () => {
    const r = row({ done: ['false'], price: ['10'], zip: ['007'] })
    expect(ev('if(done, "yes", "no")', r)).toBe('no')
    expect(ev('price.isType("number")', r)).toBe(true)
    expect(ev('price.toFixed(2)', r)).toBe('10.00')
    expect(ev('zip', r)).toBe('007')
  })
  it('number methods work on a number written as text', () => {
    expect(ev('price.toFixed(1)', row({ price: ['1.50'] }))).toBe('1.5')
  })
  it('a date property is a date', () => {
    expect(ev('due.isType("date")', row({ due: ['2026-01-02'] }))).toBe(true)
    expect(ev('date("5")')).toBe(null)
  })
})

describe('if() is lazy', () => {
  it('does not evaluate the branch it does not take', () => {
    expect(ev('if(price, price.toFixed(2) + " dollars")', row({}))).toBe(null)
    expect(ev('if(price, price.toFixed(2) + " dollars")', row({ price: ['3'] }))).toBe('3.00 dollars')
  })
})

describe('this and links', () => {
  const host = row({}, {})
  it('bare this equals a link to the host note', () => {
    const r = row({ author: ['[[a]]'], authors: ['[[b]]', '[[Notes/a]]'] })
    expect(ev('author == this', r, host)).toBe(true)
    expect(ev('authors.contains(this)', r, host)).toBe(true)
  })
})

describe('file.hasTag', () => {
  it('matches nested tags', () => {
    const r = row({}, { tags: ['proj/sub'] })
    expect(ev('file.hasTag("proj")', r)).toBe(true)
    expect(ev('file.hasTag("pro")', r)).toBe(false)
  })
})

describe('title()', () => {
  it('keeps umlauts and accents', () => {
    expect(ev('"überraschung ärger élan".title()')).toBe('Überraschung Ärger Élan')
  })
})

describe('prefilter and sort spec', () => {
  it('never pushes a formula name as a property', () => {
    expect(buildPrefilterNode('ppu', new Set(['ppu']))).toBe(null)
    expect(buildPrefilterNode('ppu')).toEqual({ property: 'ppu', op: 'exists' })
  })
  it('a filter on a bare formula keeps its rows', () => {
    const doc: BaseDocument = { formulas: { ppu: 'price / 2' }, filters: 'ppu', views: [{ type: 'table', name: 'T' }] }
    const spec = buildQuerySpec(doc, doc.views[0]!)
    expect(spec.filters).toBeUndefined()
    const out = filterRows([wire('a.md', { price: ['4'] })], doc, doc.views[0]!)
    expect(out.rows).toHaveLength(1)
  })
  it('sorts by the row key of a note. column and leaves formula sorts to the client', () => {
    const doc: BaseDocument = { formulas: { f: '1' }, views: [{ type: 'table', name: 'T', sort: [{ column: 'note.status', direction: 'desc' }, { column: 'formula.f' }] }] }
    expect(buildQuerySpec(doc, doc.views[0]!).sort).toEqual([{ column: 'status', direction: 'desc' }])
  })
})

describe('errors are reported, not swallowed', () => {
  it('filterRows lists a filter that cannot be evaluated', () => {
    const doc: BaseDocument = { filters: 'status.nope(', views: [{ type: 'table', name: 'T' }] }
    const out = filterRows([wire('a.md', { status: ['x'] })], doc, doc.views[0]!)
    expect(out.rows).toHaveLength(0)
    expect(out.filterErrors).toHaveLength(1)
    expect(out.filterErrors[0]!.filter).toBe('status.nope(')
  })
  it('summaries carry the error of a broken custom summary and of an unknown name', () => {
    const doc: BaseDocument = { summaries: { bad: 'values.nope()' }, views: [{ type: 'table', name: 'T', summaries: { price: 'bad', title: 'Wat' } }] }
    const rows = [row({ price: ['1'] })]
    const s = computeSummaries(rows, doc.views[0]!, doc)
    expect(s['price']!.error).toMatch(/nope/)
    expect(s['title']!.error).toMatch(/Unknown summary/)
  })
  it('sorts by a formula before the view limit', () => {
    const doc: BaseDocument = { formulas: { neg: '0 - n' }, views: [{ type: 'table', name: 'T', sort: [{ column: 'formula.neg' }], limit: 1 }] }
    const out = filterRows([wire('a.md', { n: ['1'] }), wire('b.md', { n: ['5'] })], doc, doc.views[0]!)
    expect(out.rows.map((r) => r.path)).toEqual(['b.md'])
  })
})

describe('links as file references', () => {
  it('file(x) and link.asFile() have the path fields', () => {
    expect(ev('file("Notes/Sub/a.md").name')).toBe('a.md')
    expect(ev('file("Notes/Sub/a.md").basename')).toBe('a')
    expect(ev('file("Notes/Sub/a.md").folder')).toBe('Notes/Sub')
    expect(ev('link("Notes/a.md").asFile().ext')).toBe('md')
  })
})

describe('quality fixes', () => {
  it('+ concatenates text like JavaScript and adds numbers', () => {
    expect(ev('"1" + "2"')).toBe('12')
    expect(ev('price + 1', row({ price: ['2'] }))).toBe(3)
  })
  it('lambda variables are not requested as columns', () => {
    const doc: BaseDocument = { formulas: { f: 'tags.map(value.upper())' }, views: [{ type: 'table', name: 'T' }] }
    expect(buildQuerySpec(doc, doc.views[0]!).columns).toEqual(['tags'])
  })
  it('does not push a folder with glob characters', () => {
    expect(buildPrefilterNode('file.inFolder("a[1]")')).toBe(null)
    expect(buildPrefilterNode('file.inFolder("Projects")')).toEqual({ path: 'Projects/**' })
  })
})
