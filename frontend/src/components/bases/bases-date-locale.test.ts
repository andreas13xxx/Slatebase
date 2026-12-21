/**
 * `relative()` and `format()` of the Bases engine follow the UI language, like Obsidian (which
 * formats with its app locale). They run on the app's single Moment instance: the Vite alias maps
 * shared-contracts' `moment` import onto it, and `setMomentLocale` switches it with the language.
 * This pins that wiring; a second Moment copy would silently fall back to English.
 */
import { afterEach, describe, it, expect } from 'vitest'
import { evaluateFormulaColumn, wireRowToBaseRow, type BaseDocument } from '@slatebase/shared-contracts'
import { setMomentLocale } from '../../utils/momentLocales'

const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000)
const row = wireRowToBaseRow({ path: 'a.md', fileName: 'a', values: { due: [threeDaysAgo.toISOString()] } })
const doc: BaseDocument = { formulas: { rel: 'due.relative()', day: 'due.format("dddd")' }, views: [] }
const ev = (key: string) => {
  const r = evaluateFormulaColumn(doc, row, key)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

describe('Bases date text follows the UI language', () => {
  afterEach(() => setMomentLocale('en'))

  it('German', () => {
    setMomentLocale('de')
    expect(ev('rel')).toBe('vor 3 Tagen')
    expect(ev('day')).toBe(threeDaysAgo.toLocaleDateString('de-DE', { weekday: 'long' }))
  })

  it('English', () => {
    setMomentLocale('en')
    expect(ev('rel')).toBe('3 days ago')
    expect(ev('day')).toBe(threeDaysAgo.toLocaleDateString('en-US', { weekday: 'long' }))
  })
})
