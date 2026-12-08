/**
 * MonthView — a six-week grid. Each day shows its first events as chips; the rest hides behind
 * "+N more", which opens that day.
 */

import { useMemo, type CSSProperties } from 'react'
import { useTranslation } from '../../i18n'
import { dayLong, timeText, weekdayShort } from './calendarFormat'
import { isoWeekNumber, isSameDay, monthGrid, toDayKey, weekDays, type NormalizedEvent } from './calendarMath'

export interface MonthViewProps {
  anchor: Date
  groups: Map<string, NormalizedEvent[]>
  today: Date
  colorOf: (item: NormalizedEvent) => string
  onSelectEvent: (item: NormalizedEvent, trigger: HTMLElement) => void
  onOpenDay: (day: Date) => void
  label: string
}

const MAX_CHIPS = 3

export function MonthView({ anchor, groups, today, colorOf, onSelectEvent, onOpenDay, label }: MonthViewProps) {
  const { t, locale } = useTranslation()
  const grid = useMemo(() => monthGrid(anchor), [anchor])
  const headings = useMemo(() => weekDays(new Date(2026, 0, 5)), [])

  return (
    <div className="cal-month" role="grid" aria-label={label}>
      <div className="cal-month__row cal-month__row--head" role="row">
        <div className="cal-month__weeknum" role="columnheader">{t('calendar.weekHeader')}</div>
        {headings.map((day) => (
          <div key={day.getDay()} className="cal-month__heading" role="columnheader">{weekdayShort(day, locale)}</div>
        ))}
      </div>
      {grid.map((week) => (
        <div key={toDayKey(week[0] ?? anchor)} className="cal-month__row" role="row">
          <div className="cal-month__weeknum" role="rowheader">{t('calendar.weekShort', { week: isoWeekNumber(week[0] ?? anchor) })}</div>
          {week.map((day) => {
            const items = groups.get(toDayKey(day)) ?? []
            const outside = day.getMonth() !== anchor.getMonth()
            const classes = ['cal-month__cell', outside ? 'cal-month__cell--outside' : '', isSameDay(day, today) ? 'cal-month__cell--today' : ''].filter(Boolean).join(' ')
            const shown = items.slice(0, MAX_CHIPS)
            return (
              <div key={toDayKey(day)} className={classes} role="gridcell">
                <button
                  type="button"
                  className="cal-month__daynum"
                  aria-label={items.length > 0
                    ? t('calendar.dayWithEvents', { date: dayLong(day, locale), count: items.length })
                    : t('calendar.dayNoEvents', { date: dayLong(day, locale) })}
                  onClick={() => onOpenDay(day)}
                >
                  {day.getDate()}
                </button>
                {shown.map((item) => (
                  <button
                    key={`${item.event.accountId}:${item.event.calendarId}:${item.event.id}`}
                    type="button"
                    className={`cal-chip${item.allDay ? ' cal-chip--allday' : ''}`}
                    style={{ '--cal-color': colorOf(item) || 'var(--accent)' } as CSSProperties}
                    onClick={(e) => onSelectEvent(item, e.currentTarget)}
                  >
                    {!item.allDay && <span className="cal-chip__time">{timeText(item.start, locale)}</span>}
                    <span className="cal-chip__title">{item.event.title || t('calendar.noTitle')}</span>
                  </button>
                ))}
                {items.length > MAX_CHIPS && (
                  <button type="button" className="cal-month__more" onClick={() => onOpenDay(day)}>
                    {t('calendar.moreEvents', { count: items.length - MAX_CHIPS })}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
