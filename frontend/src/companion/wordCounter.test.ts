import { describe, expect, it } from 'vitest'
import { DailyWordCounter, MAX_JUMP_WORDS } from './wordCounter'

const day1 = new Date(2026, 5, 10, 12).getTime()
const day2 = new Date(2026, 5, 11, 9).getTime()

describe('DailyWordCounter', () => {
  it('counts nothing when a document is first seen', () => {
    const c = new DailyWordCounter()
    expect(c.observe('a', 4000, day1)).toBe(false)
    expect(c.total(day1)).toBe(0)
  })

  it('counts growth while writing', () => {
    const c = new DailyWordCounter()
    c.observe('a', 100, day1)
    expect(c.observe('a', 110, day1)).toBe(true)
    c.observe('a', 125, day1)
    expect(c.total(day1)).toBe(25)
  })

  it('does not count negative changes and keeps the lower baseline', () => {
    const c = new DailyWordCounter()
    c.observe('a', 100, day1)
    c.observe('a', 60, day1)
    c.observe('a', 70, day1)
    expect(c.total(day1)).toBe(10)
  })

  it('ignores a pasted block', () => {
    const c = new DailyWordCounter()
    c.observe('a', 10, day1)
    expect(c.observe('a', 10 + MAX_JUMP_WORDS + 1, day1)).toBe(false)
    expect(c.total(day1)).toBe(0)
  })

  it('resets the baseline when the document changes', () => {
    const c = new DailyWordCounter()
    c.observe('a', 10, day1)
    c.observe('b', 900, day1)
    c.observe('b', 905, day1)
    expect(c.total(day1)).toBe(5)
  })

  it('starts over after midnight', () => {
    const c = new DailyWordCounter()
    c.observe('a', 0, day1)
    c.observe('a', 40, day1)
    expect(c.total(day1)).toBe(40)
    expect(c.total(day2)).toBe(0)
  })

  it('reports the goal exactly once per day', () => {
    const c = new DailyWordCounter()
    c.observe('a', 0, day1)
    c.observe('a', 30, day1)
    expect(c.takeGoalReached(50, day1)).toBe(false)
    c.observe('a', 60, day1)
    expect(c.takeGoalReached(50, day1)).toBe(true)
    c.observe('a', 90, day1)
    expect(c.takeGoalReached(50, day1)).toBe(false)
  })

  it('stores numbers and a date only', () => {
    const c = new DailyWordCounter()
    c.observe('a', 1, day1)
    c.observe('a', 6, day1)
    expect(Object.keys(c.getState()).sort()).toEqual(['celebrated', 'count', 'date'])
  })
})
