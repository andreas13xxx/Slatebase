import { describe, it, expect } from 'vitest'
import { evaluateFormulaColumn, wireRowToBaseRow, filterRows } from './base-eval.js'
import type { BaseDocument } from './types.js'

const r = wireRowToBaseRow({
  path: 'Notes/a.md', fileName: 'a', values: {},
  links: ['Projects/Alpha.md', 'b.md'], embeds: ['img/x.png'], backlinks: ['Daily/2026-01-05.md'],
})

const ev = (formula: string) => {
  const doc: BaseDocument = { formulas: { f: formula }, views: [] }
  const res = evaluateFormulaColumn(doc, r, 'f')
  if (!res.ok) throw new Error(res.error)
  return res.value
}

describe('file.links / file.embeds / file.backlinks as link values', () => {
  it('holds links, not text', () => {
    expect(ev('file.links')).toEqual([{ kind: 'link', path: 'Projects/Alpha.md' }, { kind: 'link', path: 'b.md' }])
    expect(ev('file.embeds[0]')).toEqual({ kind: 'link', path: 'img/x.png' })
    expect(ev('file.backlinks.length')).toBe(1)
  })

  it('supports the link methods on each item', () => {
    expect(ev('file.links.map(value.asFile().name)')).toEqual(['Alpha.md', 'b.md'])
    expect(ev('file.links[0].linksTo("x")')).toBe(false)
  })

  it('still matches a path or a bare name as text', () => {
    expect(ev('file.links.contains("Alpha")')).toBe(true)
    expect(ev('file.links.contains("Projects/Alpha.md")')).toBe(true)
    expect(ev('file.links.contains(link("b"))')).toBe(true)
    expect(ev('file.links.contains("c")')).toBe(false)
  })

  it('keeps working in filters', () => {
    const doc: BaseDocument = { filters: 'file.backlinks.contains("2026-01-05")', views: [{ type: 'table' }] }
    expect(filterRows([r], doc, doc.views[0]!).rows).toHaveLength(1)
  })

  it('is an empty list without links', () => {
    const none = wireRowToBaseRow({ path: 'z.md', fileName: 'z', values: {} })
    const res = evaluateFormulaColumn({ formulas: { f: 'file.links.length' }, views: [] }, none, 'f')
    expect(res.ok && res.value).toBe(0)
  })
})
