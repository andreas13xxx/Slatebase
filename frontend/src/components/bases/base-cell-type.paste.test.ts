import { describe, it, expect } from 'vitest'
import { parseCellPaste } from './base-cell-type'

describe('parseCellPaste', () => {
  it('clears on empty text', () => { expect(parseCellPaste('number', '  ')).toEqual([]) })
  it('accepts numbers, booleans and dates of the right shape', () => {
    expect(parseCellPaste('number', ' 3.5 ')).toEqual(['3.5'])
    expect(parseCellPaste('checkbox', 'TRUE')).toEqual(['true'])
    expect(parseCellPaste('date', '2026-01-05')).toEqual(['2026-01-05'])
  })
  it('rejects text that does not fit the type', () => {
    expect(parseCellPaste('number', 'abc')).toBeNull()
    expect(parseCellPaste('checkbox', 'yes')).toBeNull()
    expect(parseCellPaste('date', '5.1.2026')).toBeNull()
  })
  it('splits a list and joins lines of text', () => {
    expect(parseCellPaste('list', 'a, b\nc')).toEqual(['a', 'b', 'c'])
    expect(parseCellPaste('text', 'one\n two')).toEqual(['one two'])
  })
})
