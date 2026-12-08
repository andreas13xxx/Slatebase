/**
 * TimeGrid — the day and week views: an all-day row on top, then one column per day with the
 * timed events placed by clock time. Overlapping events share the column width.
 */

import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import { useTranslation } from '../../i18n'
import { dayLong, eventTimeText, hourText, weekdayShort } from './calendarFormat'
import { isSameDay, layoutDay, MINUTES_PER_DAY, toDayKey, type NormalizedEvent } from './calendarMath'

export interface TimeGridProps {
  days: Date[]
  groups: Map<string, NormalizedEvent[]>
  today: Date
  /** Colour of an event's calendar (`#rrggbb`), or empty for the accent colour. */
  colorOf: (item: NormalizedEvent) => string
  onSelectEvent: (item: NormalizedEvent, trigger: HTMLElement) => void
  onOpenDay: (day: Date) => void
  label: string
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

export function TimeGrid({ days, groups, today, colorOf, onSelectEvent, onOpenDay, label }: TimeGridProps) {
  const { t, locale } = useTranslation()
  const placedByDay = useMemo(
    () => new Map(days.map((day) => [toDayKey(day), layoutDay(groups.get(toDayKey(day)) ?? [], day)])),
    [days, groups],
  )
  const multi = days.length > 1
  const scrollRef = useRef<HTMLDivElement>(null)
  // Start the day at 07:00 instead of midnight, where nothing happens.
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = (el.scrollHeight * 7) / 24
  }, [])

  return (
    <div className="cal-timegrid" role="group" aria-label={label} data-columns={days.length}>
      <div className="cal-timegrid__head">
        <div className="cal-timegrid__gutter" />
        {days.map((day) => (
          <div key={toDayKey(day)} className={`cal-timegrid__daylabel${isSameDay(day, today) ? ' cal-timegrid__daylabel--today' : ''}`}>
            {multi ? (
              <button type="button" className="cal-timegrid__daybtn" aria-label={t('calendar.openDay', { date: dayLong(day, locale) })} onClick={() => onOpenDay(day)}>
                <span className="cal-timegrid__weekday">{weekdayShort(day, locale)}</span>
                <span className="cal-timegrid__daynum">{day.getDate()}</span>
              </button>
            ) : (
              <span className="cal-timegrid__weekday">{weekdayShort(day, locale)} {day.getDate()}</span>
            )}
          </div>
        ))}
      </div>

      <div className="cal-timegrid__allday">
        <div className="cal-timegrid__gutter cal-timegrid__gutter--label">{t('calendar.allDay')}</div>
        {days.map((day) => (
          <div key={toDayKey(day)} className="cal-timegrid__allday-cell">
            {(groups.get(toDayKey(day)) ?? []).filter((item) => item.allDay).map((item) => (
              <button
                key={`${item.event.accountId}:${item.event.calendarId}:${item.event.id}`}
                type="button"
                className="cal-chip"
                style={{ '--cal-color': colorOf(item) || 'var(--accent)' } as CSSProperties}
                onClick={(e) => onSelectEvent(item, e.currentTarget)}
              >
                {item.event.title || t('calendar.noTitle')}
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="cal-timegrid__body" ref={scrollRef}>
       <div className="cal-timegrid__rows">
        <div className="cal-timegrid__gutter">
          {HOURS.map((hour) => (
            <div key={hour} className="cal-timegrid__hour">{hour === 0 ? '' : hourText(hour, locale)}</div>
          ))}
        </div>
        {days.map((day) => (
          <div key={toDayKey(day)} className="cal-timegrid__column">
            {HOURS.map((hour) => <div key={hour} className="cal-timegrid__slot" />)}
            {isSameDay(day, today) && (
              <div className="cal-timegrid__now" aria-hidden="true" style={{ '--cal-top': `${((today.getHours() * 60 + today.getMinutes()) / MINUTES_PER_DAY) * 100}%` } as CSSProperties} />
            )}
            {(placedByDay.get(toDayKey(day)) ?? []).map((placed) => {
              const { item } = placed
              const color = colorOf(item)
              return (
                <button
                  key={`${item.event.accountId}:${item.event.calendarId}:${item.event.id}`}
                  type="button"
                  className="cal-event"
                  style={{
                    '--cal-color': color || 'var(--accent)',
                    '--cal-top': `${(placed.startMinute / MINUTES_PER_DAY) * 100}%`,
                    '--cal-height': `${((placed.endMinute - placed.startMinute) / MINUTES_PER_DAY) * 100}%`,
                    '--cal-left': `${(placed.column / placed.columns) * 100}%`,
                    '--cal-width': `${100 / placed.columns}%`,
                  } as CSSProperties}
                  onClick={(e) => onSelectEvent(item, e.currentTarget)}
                >
                  <span className="cal-event__title">{item.event.title || t('calendar.noTitle')}</span>
                  <span className="cal-event__time">{eventTimeText(item, locale)}</span>
                </button>
              )
            })}
          </div>
        ))}
       </div>
      </div>
    </div>
  )
}
