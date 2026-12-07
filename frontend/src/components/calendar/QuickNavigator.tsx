/**
 * QuickNavigator — a small month for jumping to any day, plus a field that takes a typed date
 * ("24.12.", "2026-12-24", "heute"). The parent keys it by the shown month so it follows the
 * main view; the arrows only page through months here.
 */

import { useMemo, useState, type FormEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { dayLong, monthYear, weekdayShort } from './calendarFormat'
import { addMonths, isSameDay, monthGrid, parseJumpInput, startOfMonth, toDayKey, weekDays } from './calendarMath'

export interface QuickNavigatorProps {
  /** The day the main view is on. */
  selected: Date
  today: Date
  /** `YYYY-MM-DD` keys of days that have events (only those already loaded). */
  markedDays: ReadonlySet<string>
  onPick: (day: Date) => void
}

export function QuickNavigator({ selected, today, markedDays, onPick }: QuickNavigatorProps) {
  const { t, locale } = useTranslation()
  const [shown, setShown] = useState(() => startOfMonth(selected))
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)
  const grid = useMemo(() => monthGrid(shown), [shown])
  const headings = useMemo(() => weekDays(new Date(2026, 0, 5)), [])

  function submit(event: FormEvent): void {
    event.preventDefault()
    const day = parseJumpInput(text, today)
    if (!day) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setText('')
    onPick(day)
  }

  return (
    <section className="cal-nav" aria-label={t('calendar.quickNav')}>
      <div className="cal-nav__head">
        <button type="button" className="cal-nav__arrow" aria-label={t('calendar.quickNavPrev')} onClick={() => setShown(addMonths(shown, -1))}>
          <ChevronLeft size={14} aria-hidden="true" />
        </button>
        <span className="cal-nav__title" aria-live="polite">{monthYear(shown, locale)}</span>
        <button type="button" className="cal-nav__arrow" aria-label={t('calendar.quickNavNext')} onClick={() => setShown(addMonths(shown, 1))}>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="cal-nav__grid">
        {headings.map((day) => (
          <span key={day.getDay()} className="cal-nav__weekday" aria-hidden="true">{weekdayShort(day, locale).slice(0, 2)}</span>
        ))}
        {grid.flat().map((day) => {
          const classes = [
            'cal-nav__day',
            day.getMonth() !== shown.getMonth() ? 'cal-nav__day--outside' : '',
            isSameDay(day, today) ? 'cal-nav__day--today' : '',
            isSameDay(day, selected) ? 'cal-nav__day--selected' : '',
            markedDays.has(toDayKey(day)) ? 'cal-nav__day--marked' : '',
          ].filter(Boolean).join(' ')
          return (
            <button
              key={toDayKey(day)}
              type="button"
              className={classes}
              aria-label={dayLong(day, locale)}
              aria-current={isSameDay(day, selected) ? 'date' : undefined}
              onClick={() => onPick(day)}
            >
              {day.getDate()}
            </button>
          )
        })}
      </div>
      <form className="cal-nav__jump" onSubmit={submit}>
        <input
          type="text"
          className="cal-nav__input"
          value={text}
          aria-label={t('calendar.jumpLabel')}
          aria-invalid={invalid}
          aria-describedby={invalid ? 'cal-nav-error' : undefined}
          placeholder={t('calendar.jumpPlaceholder')}
          onChange={(e) => { setText(e.target.value); setInvalid(false) }}
        />
        <button type="submit" className="cal-nav__go">{t('calendar.jumpGo')}</button>
        {invalid && <p id="cal-nav-error" className="cal-nav__error" role="alert">{t('calendar.jumpInvalid')}</p>}
      </form>
    </section>
  )
}
