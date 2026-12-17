/**
 * CalendarView — the calendar tab: day, week, month and year views over the calendars of the
 * vault's connected accounts, with a quick navigator and a list of calendars to show.
 * Read-only. Everything shown is derived from the current vault/window/calendar key, so a switch
 * drops the old data without state being reset inside an effect, and a stale answer is ignored.
 *
 * Keys: ←/→ step, T today, D/W/M/Y switch the view.
 */

import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, PanelLeft } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import type { CalendarAccountInfo, CalendarEventInfo, CalendarInfo, CalendarPartialErrorInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { useVaultSetting, updateVaultSettings } from '../../state/vaultSettingsStore'
import { CalendarSidebar } from './CalendarSidebar'
import { calendarKey, colorOfCalendar } from './calendarColors'
import { dayLong, monthYear, rangeText, viewTitle } from './calendarFormat'
import {
  addDays, groupByDay, normalizeEvents, shiftAnchor, startOfDay, startOfWeek, viewRange, type CalendarViewKind, type NormalizedEvent,
} from './calendarMath'
import { EventDialog } from './EventDialog'
import { MonthView } from './MonthView'
import { QuickNavigator } from './QuickNavigator'
import { TimeGrid } from './TimeGrid'
import { YearView } from './YearView'
import './CalendarView.css'

const VIEWS: readonly CalendarViewKind[] = ['day', 'week', 'month', 'year']
const VIEW_KEYS: Record<string, CalendarViewKind> = { d: 'day', w: 'week', m: 'month', y: 'year' }
const NOW_TICK_MS = 60_000

/** True for the abort a newer request causes on purpose. */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

interface CalendarsState {
  key: string
  accounts: CalendarAccountInfo[]
  calendars: CalendarInfo[]
  errors: CalendarPartialErrorInfo[]
  error: string | null
}

interface EventsState {
  key: string
  events: CalendarEventInfo[]
  errors: CalendarPartialErrorInfo[]
  error: string | null
}

export function CalendarView() {
  const { t, locale } = useTranslation()
  const { apiClient, state: appState } = useAppContext()
  const vaultId = appState.selectedVaultId

  const [view, setView] = useState<CalendarViewKind>('month')
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()))
  const [now, setNow] = useState(() => new Date())
  const hiddenList = useVaultSetting('hiddenCalendars')
  const hidden = useMemo<ReadonlySet<string>>(() => new Set(hiddenList), [hiddenList])
  const [tick, setTick] = useState(0)
  const [calendarsState, setCalendarsState] = useState<CalendarsState | null>(null)
  const [eventsState, setEventsState] = useState<EventsState | null>(null)
  const [selected, setSelected] = useState<NormalizedEvent | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), NOW_TICK_MS)
    return () => window.clearInterval(id)
  }, [])

  // --- Calendars (accounts + their calendars), once per vault and retry ---
  const calendarsKey = vaultId ? `${vaultId}\n${tick}` : null
  useEffect(() => {
    if (!vaultId || !apiClient || calendarsKey === null) return
    const controller = new AbortController()
    Promise.all([apiClient.listCalendarAccounts(vaultId), apiClient.listCalendars(vaultId, controller.signal)])
      .then(([{ accounts }, { calendars, errors }]) => {
        if (!controller.signal.aborted) setCalendarsState({ key: calendarsKey, accounts, calendars, errors, error: null })
      })
      .catch((error: unknown) => {
        if (isAbort(error) || controller.signal.aborted) return
        setCalendarsState({ key: calendarsKey, accounts: [], calendars: [], errors: [], error: extractErrorMessage(error, t('calendar.unknownReason')) })
      })
    return () => controller.abort()
  }, [apiClient, vaultId, calendarsKey, t])

  const loadedCalendars = calendarsState?.key === calendarsKey ? calendarsState : null
  const accounts = loadedCalendars?.accounts ?? []
  const calendars = loadedCalendars?.calendars ?? []
  const visible = useMemo(() => calendars.filter((c) => !hidden.has(calendarKey(c.accountId, c.id))), [calendars, hidden])
  const calendarByKey = useMemo(() => new Map(calendars.map((c) => [calendarKey(c.accountId, c.id), c])), [calendars])

  // --- Events of the window ---
  const range = useMemo(() => viewRange(view, anchor), [view, anchor])
  const refsKey = visible.map((c) => calendarKey(c.accountId, c.id)).join(',')
  const eventsKey = vaultId && loadedCalendars && refsKey !== '' ? `${vaultId}\n${range.from.getTime()}\n${range.to.getTime()}\n${refsKey}\n${tick}` : null
  useEffect(() => {
    if (!vaultId || !apiClient || eventsKey === null) return
    const controller = new AbortController()
    const refs = visible.map((c) => ({ accountId: c.accountId, calendarId: c.id }))
    apiClient.listCalendarEvents(vaultId, { from: range.from.toISOString(), to: range.to.toISOString(), calendars: refs }, controller.signal)
      .then(({ events, errors }) => {
        if (!controller.signal.aborted) setEventsState({ key: eventsKey, events, errors, error: null })
      })
      .catch((error: unknown) => {
        if (isAbort(error) || controller.signal.aborted) return
        setEventsState({ key: eventsKey, events: [], errors: [], error: extractErrorMessage(error, t('calendar.unknownReason')) })
      })
    return () => controller.abort()
    // `visible` and `range` are covered by `eventsKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient, vaultId, eventsKey, t])

  const current = eventsState?.key === eventsKey ? eventsState : null
  const loading = eventsKey !== null && current === null
  const items = useMemo(() => normalizeEvents(current?.events ?? []), [current])
  const groups = useMemo(() => groupByDay(items, range.from, range.to), [items, range])
  const markedDays = useMemo(() => new Set([...groups].filter(([, list]) => list.length > 0).map(([key]) => key)), [groups])

  const colorOf = useCallback((item: NormalizedEvent): string => {
    const calendar = calendarByKey.get(calendarKey(item.event.accountId, item.event.calendarId))
    return calendar ? colorOfCalendar(calendar) : ''
  }, [calendarByKey])

  const accountName = useCallback((accountId: string): string => accounts.find((a) => a.id === accountId)?.name ?? accountId, [accounts])
  const errors = [...(loadedCalendars?.errors ?? []), ...(current?.errors ?? [])]

  function openDay(day: Date): void {
    setAnchor(startOfDay(day))
    setView('day')
  }

  function openMonth(month: Date): void {
    setAnchor(startOfDay(month))
    setView('month')
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const target = event.target as HTMLElement
    if (event.ctrlKey || event.metaKey || event.altKey || target.closest('input, textarea, select, [role="dialog"]')) return
    if (event.key === 'ArrowLeft') setAnchor(shiftAnchor(view, anchor, -1))
    else if (event.key === 'ArrowRight') setAnchor(shiftAnchor(view, anchor, 1))
    else if (event.key.toLowerCase() === 't') setAnchor(startOfDay(new Date()))
    else if (VIEW_KEYS[event.key.toLowerCase()]) setView(VIEW_KEYS[event.key.toLowerCase()] ?? view)
    else return
    event.preventDefault()
  }

  if (!vaultId) return null

  const title = viewTitle(view, anchor, locale)
  const gridLabel = view === 'day' ? t('calendar.dayGridLabel', { date: dayLong(anchor, locale) })
    : view === 'week' ? t('calendar.weekGridLabel', { range: rangeText(startOfWeek(anchor), addDays(startOfWeek(anchor), 6), locale) })
    : view === 'month' ? t('calendar.monthGridLabel', { month: monthYear(anchor, locale) })
    : t('calendar.yearGridLabel', { year: anchor.getFullYear() })
  const weekOfDays = Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i))

  if (loadedCalendars && loadedCalendars.error === null && accounts.length === 0) {
    return (
      <div className="cal-view cal-view--message" role="status">
        <p>{t('calendar.noAccounts')}</p>
        <p className="cal-view__hint">{t('calendar.noAccountsHint')}</p>
      </div>
    )
  }

  return (
    <div className="cal-view" data-sidebar={sidebarOpen ? 'open' : 'closed'} onKeyDown={onKeyDown} role="group" aria-label={t('calendar.calendarLabel')}>
      <aside className="cal-view__sidebar">
        <QuickNavigator
          key={`${anchor.getFullYear()}-${anchor.getMonth()}`}
          selected={anchor}
          today={now}
          markedDays={markedDays}
          onPick={(day) => setAnchor(startOfDay(day))}
        />
        <CalendarSidebar
          accounts={accounts}
          calendars={calendars}
          hidden={hidden}
          colorOfCalendar={colorOfCalendar}
          onToggle={(key) => {
            const next = new Set(hidden)
            if (next.has(key)) next.delete(key)
            else next.add(key)
            updateVaultSettings({ hiddenCalendars: [...next] })
          }}
        />
      </aside>

      <div className="cal-view__main">
        <div className="cal-toolbar">
          <button type="button" className="cal-toolbar__btn cal-toolbar__sidebar" aria-pressed={sidebarOpen} aria-label={t('calendar.quickNav')} onClick={() => setSidebarOpen((open) => !open)}>
            <PanelLeft size={16} aria-hidden="true" />
          </button>
          <button type="button" className="cal-toolbar__btn" onClick={() => setAnchor(startOfDay(new Date()))}>{t('calendar.today')}</button>
          <button type="button" className="cal-toolbar__btn cal-toolbar__icon" aria-label={t('calendar.previous')} onClick={() => setAnchor(shiftAnchor(view, anchor, -1))}>
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button type="button" className="cal-toolbar__btn cal-toolbar__icon" aria-label={t('calendar.next')} onClick={() => setAnchor(shiftAnchor(view, anchor, 1))}>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
          <h2 className="cal-toolbar__title" aria-live="polite">{title}</h2>
          <div className="cal-toolbar__views" role="group" aria-label={t('calendar.viewSwitcher')}>
            {VIEWS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={`cal-toolbar__btn${kind === view ? ' cal-toolbar__btn--active' : ''}`}
                aria-pressed={kind === view}
                onClick={() => setView(kind)}
              >
                {t(`calendar.view${kind.charAt(0).toUpperCase()}${kind.slice(1)}` as 'calendar.viewDay')}
              </button>
            ))}
          </div>
        </div>

        {loadedCalendars?.error && (
          <div className="cal-banner cal-banner--error" role="alert">
            {t('calendar.calendarsError', { reason: loadedCalendars.error })}{' '}
            <button type="button" className="cal-banner__retry" onClick={() => setTick((n) => n + 1)}>{t('calendar.retry')}</button>
          </div>
        )}
        {current?.error && (
          <div className="cal-banner cal-banner--error" role="alert">
            {t('calendar.loadError', { reason: current.error })}{' '}
            <button type="button" className="cal-banner__retry" onClick={() => setTick((n) => n + 1)}>{t('calendar.retry')}</button>
          </div>
        )}
        {errors.map((error) => (
          <div key={`${error.accountId}:${error.calendarId ?? ''}:${error.code}`} className="cal-banner cal-banner--warn" role="alert">
            {t('calendar.partialError', { account: accountName(error.accountId), reason: error.message })}
          </div>
        ))}
        {loading && <div className="cal-banner" role="status">{t('calendar.loading')}</div>}
        {loadedCalendars && loadedCalendars.error === null && calendars.length > 0 && refsKey === '' && <div className="cal-banner" role="status">{t('calendar.noCalendarsSelected')}</div>}

        <div className="cal-view__body">
          {view === 'day' && (
            <TimeGrid days={[anchor]} groups={groups} today={now} colorOf={colorOf} label={gridLabel} onOpenDay={openDay} onSelectEvent={(item) => setSelected(item)} />
          )}
          {view === 'week' && (
            <TimeGrid days={weekOfDays} groups={groups} today={now} colorOf={colorOf} label={gridLabel} onOpenDay={openDay} onSelectEvent={(item) => setSelected(item)} />
          )}
          {view === 'month' && (
            <MonthView anchor={anchor} groups={groups} today={now} colorOf={colorOf} label={gridLabel} onOpenDay={openDay} onSelectEvent={(item) => setSelected(item)} />
          )}
          {view === 'year' && (
            <YearView anchor={anchor} groups={groups} today={now} label={gridLabel} onOpenDay={openDay} onOpenMonth={openMonth} />
          )}
        </div>
      </div>

      {selected && (
        <EventDialog
          item={selected}
          calendarName={calendarByKey.get(calendarKey(selected.event.accountId, selected.event.calendarId))?.name ?? ''}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  )
}
