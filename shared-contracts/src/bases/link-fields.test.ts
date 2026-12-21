import { describe, it, expect } from 'vitest'
import { buildQuerySpec, buildHostQuerySpec } from './base-eval.js'
import type { BaseDocument } from './types.js'

const spec = (doc: Partial<BaseDocument>, view: Record<string, unknown> = { type: 'table' }) =>
  buildQuerySpec({ views: [], ...doc } as BaseDocument, view as never)

describe('linkFields: only the link lists the base reads', () => {
  it('asks for none when nothing reads them', () => {
    expect(spec({}, { type: 'table', order: ['file.name', 'status'] }).linkFields).toEqual([])
  })
  it('asks for a column, a filter, a formula, a sort and groupBy', () => {
    expect(spec({}, { type: 'table', order: ['file.backlinks'] }).linkFields).toEqual(['file.backlinks'])
    expect(spec({ filters: 'file.embeds.length > 0' }).linkFields).toEqual(['file.embeds'])
    expect(spec({ formulas: { n: 'file.links.length' } }).linkFields).toEqual(['file.links'])
    expect(spec({}, { type: 'table', sort: [{ column: 'file.backlinks', direction: 'asc' }] }).linkFields).toEqual(['file.backlinks'])
    expect(spec({}, { type: 'kanban', groupBy: { property: 'file.links' } }).linkFields).toEqual(['file.links'])
  })
  it('file.hasLink() needs the note\'s links', () => {
    expect(spec({ filters: 'file.hasLink("Projekt")' }).linkFields).toEqual(['file.links'])
  })
  it('the host query asks for what `this` reads', () => {
    const doc = { views: [], filters: 'this.file.backlinks.length > 0' } as BaseDocument
    expect(buildHostQuerySpec(doc, { type: 'table' } as never, 'a.md')?.linkFields).toEqual(['file.backlinks'])
    const hasLink = { views: [], filters: 'this.file.hasLink("x")' } as BaseDocument
    expect(buildHostQuerySpec(hasLink, { type: 'table' } as never, 'a.md')?.linkFields).toEqual(['file.links'])
  })
  it('a plugin view asking for them by extra columns gets all three', () => {
    const s = buildQuerySpec({ views: [] } as BaseDocument, { type: 'map' } as never, ['file.links', 'file.embeds', 'file.backlinks'])
    expect(s.linkFields).toEqual(['file.links', 'file.embeds', 'file.backlinks'])
    expect(s.columns).toEqual([])
  })
})
