/**
 * YearView — twelve small months. A day shows how busy it is (no titles); a click opens the day,
 * the month's name opens the month. Day buttons stay out of the tab order (365 stops would bury
 * the keyboard user); the month names and the quick navigator are the keyboard path.
 */

import { useMemo } from 'react'
import { useTranslation } from '../../i18n'
import { dayLong, monthName, weekdayShort } from './calendarFormat'
import { countByDay, isSameDay, monthGrid, toDayKey, weekDays, type NormalizedEvent } from './calendarMath'

export interface YearViewProps {
  anchor: Date
  groups: Map<string, NormalizedEvent[]>
  today: Date
  onOpenDay: (day: Date) => void
  onOpenMonth: (month: Date) => void
  label: string
}

/** 0 = free, 1-3 = busier. */
function level(count: number): number {
  return count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : 3
}

export function YearView({ anchor, groups, today, onOpenDay, onOpenMonth, label }: YearViewProps) {
  const { t, locale } = useTranslation()
  const counts = useMemo(() => countByDay(groups), [groups])
  const months = useMemo(() => Array.from({ length: 12 }, (_, month) => new Date(anchor.getFullYear(), month, 1)), [anchor])
  const headings = useMemo(() => weekDays(new Date(2026, 0, 5)), [])

  return (
    <div className="cal-year" role="group" aria-label={label}>
      {months.map((month) => (
        <section key={month.getMonth()} className="cal-year__month">
          <h3 className="cal-year__title">
            <button type="button" className="cal-year__titlebtn" aria-label={t('calendar.openMonth', { month: monthName(month, locale) })} onClick={() => onOpenMonth(month)}>
              {monthName(month, locale)}
            </button>
          </h3>
          <div className="cal-year__grid">
            {headings.map((day) => (
              <span key={day.getDay()} className="cal-year__weekday" aria-hidden="true">{weekdayShort(day, locale).slice(0, 2)}</span>
            ))}
            {monthGrid(month).flat().map((day) => {
              if (day.getMonth() !== month.getMonth()) return <span key={toDayKey(day)} className="cal-year__blank" />
              const count = counts.get(toDayKey(day)) ?? 0
              return (
                <button
                  key={toDayKey(day)}
                  type="button"
                  tabIndex={-1}
                  className={`cal-year__day${isSameDay(day, today) ? ' cal-year__day--today' : ''}`}
                  data-level={level(count)}
                  aria-label={count > 0 ? t('calendar.dayWithEvents', { date: dayLong(day, locale), count }) : t('calendar.dayNoEvents', { date: dayLong(day, locale) })}
                  onClick={() => onOpenDay(day)}
                >
                  {day.getDate()}
                </button>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
