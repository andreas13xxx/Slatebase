/**
 * CalendarSidebar — which calendars are shown, grouped by account. Hiding a calendar only changes
 * the view; nothing is written to the provider.
 */

import type { CSSProperties } from 'react'
import { useTranslation } from '../../i18n'
import type { CalendarAccountInfo, CalendarInfo } from '../../api'
import { calendarKey } from './calendarColors'

export interface CalendarSidebarProps {
  accounts: CalendarAccountInfo[]
  calendars: CalendarInfo[]
  hidden: ReadonlySet<string>
  colorOfCalendar: (calendar: CalendarInfo) => string
  onToggle: (key: string) => void
}

export function CalendarSidebar({ accounts, calendars, hidden, colorOfCalendar, onToggle }: CalendarSidebarProps) {
  const { t } = useTranslation()
  return (
    <section className="cal-side" aria-label={t('calendar.calendarsHeading')}>
      <h3 className="cal-side__heading">{t('calendar.calendarsHeading')}</h3>
      {accounts.map((account) => {
        const own = calendars.filter((c) => c.accountId === account.id)
        return (
          <div key={account.id} className="cal-side__account">
            <div className="cal-side__accountname">
              {account.name}
              {account.needsReauth && <span className="cal-side__warn"> · {t('calendar.needsReauthShort')}</span>}
            </div>
            <ul className="cal-side__list">
              {own.map((calendar) => {
                const key = calendarKey(calendar.accountId, calendar.id)
                return (
                  <li key={key}>
                    <label className="cal-side__item" style={{ '--cal-color': colorOfCalendar(calendar) } as CSSProperties}>
                      <input
                        type="checkbox"
                        checked={!hidden.has(key)}
                        aria-label={t('calendar.toggleCalendar', { name: calendar.name })}
                        onChange={() => onToggle(key)}
                      />
                      <span className="cal-side__swatch" aria-hidden="true" />
                      <span className="cal-side__name">{calendar.name}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
