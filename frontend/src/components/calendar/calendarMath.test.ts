import { describe, it, expect } from 'vitest'
import type { CalendarEventInfo } from '../../api'
import {
  addDays, addMonths, countByDay, eventOnDay, groupByDay, isoWeekNumber, isSameDay, layoutDay, monthGrid, normalizeEvent,
  normalizeEvents, parseDayKey, parseJumpInput, shiftAnchor, startOfWeek, toDayKey, viewRange, weekDays, MIN_EVENT_MINUTES,
} from './calendarMath'

function ev(partial: Partial<CalendarEventInfo> & { start: string; end: string }): CalendarEventInfo {
  return { id: 'e', accountId: 'a', calendarId: 'c', title: 'T', allDay: false, location: '', description: '', htmlLink: '', ...partial }
}
const local = (y: number, m: number, d: number, h = 0, min = 0): Date => new Date(y, m - 1, d, h, min)
const iso = (date: Date): string => date.toISOString()

describe('dates', () => {
  it('starts the week on Monday', () => {
    expect(toDayKey(startOfWeek(local(2026, 12, 6)))).toBe('2026-11-30') // Sunday
    expect(toDayKey(startOfWeek(local(2026, 12, 7)))).toBe('2026-12-07') // Monday
    expect(weekDays(local(2026, 12, 9)).map(toDayKey)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'])
  })

  it('clamps month arithmetic and handles year ends', () => {
    expect(toDayKey(addMonths(local(2027, 1, 31), 1))).toBe('2027-02-28')
    expect(toDayKey(addMonths(local(2028, 1, 31), 1))).toBe('2028-02-29')
    expect(toDayKey(addMonths(local(2026, 12, 15), 1))).toBe('2027-01-15')
    expect(toDayKey(addMonths(local(2026, 1, 15), -1))).toBe('2025-12-15')
  })

  it('adds days across month and DST boundaries', () => {
    expect(toDayKey(addDays(local(2026, 12, 31), 1))).toBe('2027-01-01')
    expect(toDayKey(addDays(local(2026, 3, 28), 1))).toBe('2026-03-29')
    expect(toDayKey(addDays(local(2026, 3, 29), 1))).toBe('2026-03-30')
  })

  it('rejects dates that do not exist', () => {
    expect(parseDayKey('2026-02-30')).toBeNull()
    expect(parseDayKey('2026-2-3')).toBeNull()
    expect(parseDayKey('nope')).toBeNull()
    expect(toDayKey(parseDayKey('2028-02-29') ?? new Date(0))).toBe('2028-02-29')
  })

  it('numbers ISO weeks', () => {
    expect(isoWeekNumber(local(2026, 1, 1))).toBe(1)
    expect(isoWeekNumber(local(2026, 12, 31))).toBe(53)
    expect(isoWeekNumber(local(2027, 1, 1))).toBe(53)
    expect(isoWeekNumber(local(2027, 1, 4))).toBe(1)
    expect(isoWeekNumber(local(2026, 12, 7))).toBe(50)
  })

  it('builds a six-week month grid starting on a Monday', () => {
    const grid = monthGrid(local(2026, 12, 15))
    expect(grid).toHaveLength(6)
    expect(grid.every((week) => week.length === 7)).toBe(true)
    expect(toDayKey(grid[0]?.[0] ?? new Date(0))).toBe('2026-11-30')
    expect(toDayKey(grid[5]?.[6] ?? new Date(0))).toBe('2027-01-10')
  })
})

describe('views', () => {
  const anchor = local(2026, 12, 9)
  it('gives the window each view needs', () => {
    const range = (view: Parameters<typeof viewRange>[0]) => { const r = viewRange(view, anchor); return [toDayKey(r.from), toDayKey(r.to)] }
    expect(range('day')).toEqual(['2026-12-09', '2026-12-10'])
    expect(range('week')).toEqual(['2026-12-07', '2026-12-14'])
    expect(range('month')).toEqual(['2026-11-30', '2027-01-11'])
    expect(range('year')).toEqual(['2026-01-01', '2027-01-01'])
  })

  it('steps by one unit of the view', () => {
    expect(toDayKey(shiftAnchor('day', anchor, 1))).toBe('2026-12-10')
    expect(toDayKey(shiftAnchor('week', anchor, -1))).toBe('2026-12-02')
    expect(toDayKey(shiftAnchor('month', anchor, 1))).toBe('2027-01-09')
    expect(toDayKey(shiftAnchor('year', anchor, -1))).toBe('2025-12-09')
  })
})

describe('events', () => {
  it('normalizes all-day events with an exclusive end and skips unreadable ones', () => {
    const one = normalizeEvent(ev({ allDay: true, start: '2026-12-25', end: '2026-12-26' }))
    expect(one && toDayKey(one.end)).toBe('2026-12-26')
    const broken = normalizeEvent(ev({ allDay: true, start: '2026-12-25', end: 'x' }))
    expect(broken).toBeNull()
    const fixedEnd = normalizeEvent(ev({ allDay: true, start: '2026-12-25', end: '2026-12-25' }))
    expect(fixedEnd && toDayKey(fixedEnd.end)).toBe('2026-12-26')
    expect(normalizeEvents([ev({ start: 'bad', end: 'bad' }), ev({ start: iso(local(2026, 12, 1, 9)), end: iso(local(2026, 12, 1, 10)) })])).toHaveLength(1)
  })

  it('does not show an event on the day it ends at midnight', () => {
    const item = normalizeEvent(ev({ start: iso(local(2026, 12, 7, 22)), end: iso(local(2026, 12, 8, 0)) }))
    expect(item && eventOnDay(item, local(2026, 12, 7))).toBe(true)
    expect(item && eventOnDay(item, local(2026, 12, 8))).toBe(false)
  })

  it('puts a multi-day event on every day it covers, all-day first', () => {
    const items = normalizeEvents([
      ev({ id: 't', title: 'Timed', start: iso(local(2026, 12, 8, 9)), end: iso(local(2026, 12, 8, 10)) }),
      ev({ id: 'm', title: 'Trip', allDay: true, start: '2026-12-07', end: '2026-12-10' }),
      ev({ id: 'z', title: 'Zero', start: iso(local(2026, 12, 9, 8)), end: iso(local(2026, 12, 9, 8)) }),
    ])
    const groups = groupByDay(items, local(2026, 12, 7), local(2026, 12, 14))
    expect(groups.get('2026-12-07')?.map((i) => i.event.id)).toEqual(['m'])
    expect(groups.get('2026-12-08')?.map((i) => i.event.id)).toEqual(['m', 't'])
    expect(groups.get('2026-12-09')?.map((i) => i.event.id)).toEqual(['m', 'z'])
    expect(groups.get('2026-12-10')).toEqual([])
    expect(countByDay(groups).get('2026-12-08')).toBe(2)
    expect(countByDay(groups).has('2026-12-10')).toBe(false)
  })

  it('clips events that started before the window', () => {
    const items = normalizeEvents([ev({ allDay: true, start: '2026-11-28', end: '2026-12-09' })])
    const groups = groupByDay(items, local(2026, 12, 7), local(2026, 12, 14))
    expect(groups.get('2026-12-07')).toHaveLength(1)
    expect(groups.get('2026-12-08')).toHaveLength(1)
    expect(groups.get('2026-12-09')).toHaveLength(0)
  })
})

describe('layoutDay', () => {
  const day = local(2026, 12, 8)
  const at = (id: string, from: [number, number], to: [number, number]) =>
    ev({ id, start: iso(local(2026, 12, 8, ...from)), end: iso(local(2026, 12, 8, ...to)) })
  const place = (events: CalendarEventInfo[]) => layoutDay(normalizeEvents(events), day)

  it('gives a lone event the full width', () => {
    const [only] = place([at('a', [9, 0], [10, 30])])
    expect(only).toMatchObject({ startMinute: 540, endMinute: 630, column: 0, columns: 1 })
  })

  it('puts overlapping events side by side and lets later ones reuse the width', () => {
    const placed = place([at('a', [9, 0], [11, 0]), at('b', [10, 0], [12, 0]), at('c', [10, 30], [11, 30]), at('d', [13, 0], [14, 0])])
    const byId = Object.fromEntries(placed.map((p) => [p.item.event.id, p]))
    expect(byId.a).toMatchObject({ column: 0, columns: 3 })
    expect(byId.b).toMatchObject({ column: 1, columns: 3 })
    expect(byId.c).toMatchObject({ column: 2, columns: 3 })
    expect(byId.d).toMatchObject({ column: 0, columns: 1 })
  })

  it('does not treat back-to-back events as overlapping', () => {
    const placed = place([at('a', [9, 0], [10, 0]), at('b', [10, 0], [11, 0])])
    expect(placed.map((p) => p.columns)).toEqual([1, 1])
  })

  it('clips events that cross midnight and gives zero-length events a minimum', () => {
    const night = ev({ id: 'n', start: iso(local(2026, 12, 7, 23)), end: iso(local(2026, 12, 8, 1)) })
    const tail = ev({ id: 'x', start: iso(local(2026, 12, 8, 23, 50)), end: iso(local(2026, 12, 9, 2)) })
    const zero = at('z', [12, 0], [12, 0])
    const byId = Object.fromEntries(place([night, tail, zero]).map((p) => [p.item.event.id, p]))
    expect(byId.n).toMatchObject({ startMinute: 0, endMinute: 60 })
    expect(byId.x).toMatchObject({ startMinute: 1430, endMinute: 1440 })
    expect((byId.z?.endMinute ?? 0) - (byId.z?.startMinute ?? 0)).toBe(MIN_EVENT_MINUTES)
  })

  it('leaves all-day events to the all-day row', () => {
    expect(place([ev({ allDay: true, start: '2026-12-08', end: '2026-12-09' })])).toEqual([])
  })
})

describe('parseJumpInput', () => {
  const today = local(2026, 12, 7, 15)
  const key = (text: string) => { const d = parseJumpInput(text, today); return d ? toDayKey(d) : null }

  it('reads ISO, German and keyword input', () => {
    expect(key('2027-03-04')).toBe('2027-03-04')
    expect(key('24.12.2026')).toBe('2026-12-24')
    expect(key('4.3.')).toBe('2026-03-04')
    expect(key(' Heute ')).toBe('2026-12-07')
    expect(key('morgen')).toBe('2026-12-08')
    expect(key('yesterday')).toBe('2026-12-06')
  })

  it('rejects nonsense and dates that do not exist', () => {
    for (const bad of ['', 'abc', '31.02.2026', '2026-13-01', '32.1.', '1.1.26']) expect(key(bad)).toBeNull()
  })

  it('returns local midnight', () => {
    const date = parseJumpInput('heute', today)
    expect(date && isSameDay(date, today)).toBe(true)
    expect(date?.getHours()).toBe(0)
  })
})
