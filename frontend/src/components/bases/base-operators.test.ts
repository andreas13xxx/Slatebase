import { describe, it, expect } from 'vitest'
import { operatorsForType, sortLabelKeys } from './base-operators'
import { columnType } from './base-column-type'
import type { BaseDocument, BaseRow } from '@slatebase/shared-contracts'

describe('operatorsForType', () => {
  it('offers ordering operators for numbers and dates, not text matching', () => {
    for (const type of ['number', 'date', 'time'] as const) {
      const ops = operatorsForType(type)
      expect(ops).toContain('gt')
      expect(ops).not.toContain('startsWith')
    }
  })
  it('offers text matching for text, not ordering', () => {
    const ops = operatorsForType('text')
    expect(ops).toContain('startsWith')
    expect(ops).not.toContain('lt')
  })
  it('limits a checkbox to is / is not / empty and a list to contains / empty', () => {
    expect(operatorsForType('checkbox')).not.toContain('contains')
    expect(operatorsForType('list')).toEqual(['contains', 'notContains', 'empty', 'notEmpty', 'hasTag', 'inFolder'])
  })
  it('keeps the operator an existing condition already uses', () => {
    expect(operatorsForType('number', 'startsWith')[0]).toBe('startsWith')
  })
  it('offers every comparison for a formula', () => {
    expect(operatorsForType('formula')).toEqual(expect.arrayContaining(['contains', 'gt']))
  })
})

describe('sortLabelKeys', () => {
  it('picks labels per type', () => {
    expect(sortLabelKeys('number')).toEqual({ asc: 'dir19', desc: 'dir91' })
    expect(sortLabelKeys('date').asc).toBe('dirOldNew')
    expect(sortLabelKeys('checkbox').asc).toBe('dirUncheckedFirst')
    expect(sortLabelKeys('text').asc).toBe('dirAZ')
    expect(sortLabelKeys('list').asc).toBe('dirAZ')
  })
})

describe('columnType', () => {
  const doc = {} as BaseDocument
  const rows = [{ path: 'a.md', fileName: 'a', values: { price: ['10'], due: ['2024-01-05'] } }] as unknown as BaseRow[]
  it('infers from observed values and file columns', () => {
    expect(columnType(doc, 'price', rows)).toBe('number')
    expect(columnType(doc, 'due', rows)).toBe('date')
    expect(columnType(doc, 'file.size', rows)).toBe('number')
  })
})
