import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { useEffect } from 'react'
import { AppProvider, useAppContext } from '../../state'
import { CalendarView } from './CalendarView'
import { setActiveVault, getVaultSettings, _reset as resetVaultSettings } from '../../state/vaultSettingsStore'
import type { IApiClient } from '../../api'

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault' }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const ACCOUNT = { id: 'aaaaaaaaaaaa', provider: 'google', name: 'me@example.invalid', needsReauth: false }
const CALENDARS = [
  { id: 'primary', accountId: ACCOUNT.id, name: 'Privat', color: '#336699', primary: true },
  { id: 'work', accountId: ACCOUNT.id, name: 'Arbeit', color: '', primary: false },
]

function event(id: string, title: string, start: string, end: string, extra: Record<string, unknown> = {}) {
  return { id, accountId: ACCOUNT.id, calendarId: 'primary', title, start, end, allDay: false, location: '', description: '', htmlLink: '', ...extra }
}

function createApi(overrides: Record<string, unknown> = {}) {
  return {
    listCalendarAccounts: vi.fn(async () => ({ accounts: [ACCOUNT] })),
    listCalendars: vi.fn(async () => ({ calendars: CALENDARS, errors: [] })),
    listCalendarEvents: vi.fn(async () => ({
      events: [
        event('1', 'Zahnarzt', new Date(2026, 11, 8, 9, 0).toISOString(), new Date(2026, 11, 8, 10, 0).toISOString(), { location: 'Praxis', htmlLink: 'https://calendar.google.com/e/1' }),
        event('2', 'Betriebsferien', '2026-12-24', '2026-12-27', { allDay: true }),
      ],
      errors: [],
    })),
    ...overrides,
  }
}

function renderView(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <CalendarView />
    </AppProvider>,
  )
}

describe('CalendarView', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0))
    localStorage.clear()
    resetVaultSettings()
    await setActiveVault('v1')
  })
  afterEach(() => {
    vi.useRealTimers()
    resetVaultSettings()
  })

  it('shows a hint when no account is connected', async () => {
    renderView(createApi({ listCalendarAccounts: vi.fn(async () => ({ accounts: [] })) }))
    expect(await screen.findByText('Noch kein Kalender verbunden.')).toBeInTheDocument()
  })

  it('opens on the month of today and shows timed and all-day events', async () => {
    const api = createApi()
    renderView(api)
    expect(await screen.findByText('Zahnarzt')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Dezember 2026')
    expect(screen.getAllByText('Betriebsferien').length).toBeGreaterThan(0)
    const call = api.listCalendarEvents.mock.calls[0] as unknown as [string, { from: string; to: string; calendars: unknown[] }]
    expect(call[0]).toBe('v1')
    expect(call[1].calendars).toEqual([{ accountId: ACCOUNT.id, calendarId: 'primary' }, { accountId: ACCOUNT.id, calendarId: 'work' }])
    // The month window covers six full weeks around December 2026.
    expect(new Date(call[1].from).getTime()).toBe(new Date(2026, 10, 30).getTime())
    expect(new Date(call[1].to).getTime()).toBe(new Date(2027, 0, 11).getTime())
  })

  it('steps through months with the buttons and the arrow keys, and returns with Today', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Zahnarzt')
    fireEvent.click(screen.getByRole('button', { name: 'Weiter' }))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Januar 2027')
    fireEvent.keyDown(screen.getByRole('group', { name: 'Kalender' }), { key: 'ArrowLeft' })
    fireEvent.keyDown(screen.getByRole('group', { name: 'Kalender' }), { key: 'ArrowLeft' })
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('November 2026')
    fireEvent.click(screen.getByRole('button', { name: 'Heute' }))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Dezember 2026')
    await waitFor(() => expect(api.listCalendarEvents).toHaveBeenCalled())
  })

  it('switches between day, week, month and year', async () => {
    renderView(createApi())
    await screen.findByText('Zahnarzt')
    fireEvent.click(screen.getByRole('button', { name: 'Woche' }))
    expect(screen.getByRole('group', { name: /Wochenansicht/ })).toBeInTheDocument()
    expect(await screen.findByText('Zahnarzt')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }))
    expect(screen.getByRole('group', { name: /Tagesansicht/ })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Jahr' }))
    expect(screen.getByRole('group', { name: 'Jahresansicht 2026' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2026')
    fireEvent.click(screen.getByRole('button', { name: 'Monat Dezember öffnen' }))
    expect(screen.getByRole('grid', { name: /Monatsansicht/ })).toBeInTheDocument()
  })

  it('switches the view with a key and ignores keys typed into the date field', async () => {
    renderView(createApi())
    await screen.findByText('Zahnarzt')
    fireEvent.keyDown(screen.getByRole('group', { name: 'Kalender' }), { key: 'w' })
    expect(screen.getByRole('group', { name: /Wochenansicht/ })).toBeInTheDocument()
    fireEvent.keyDown(screen.getByLabelText('Zu Datum springen'), { key: 'y' })
    expect(screen.getByRole('group', { name: /Wochenansicht/ })).toBeInTheDocument()
  })

  it('jumps to a typed date and rejects one that does not exist', async () => {
    renderView(createApi())
    await screen.findByText('Zahnarzt')
    const input = screen.getByLabelText('Zu Datum springen')
    fireEvent.change(input, { target: { value: '31.02.2027' } })
    fireEvent.click(screen.getByRole('button', { name: 'Springen' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Das ist kein Datum.')
    fireEvent.change(input, { target: { value: '24.1.2027' } })
    fireEvent.click(screen.getByRole('button', { name: 'Springen' }))
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Januar 2027')
  })

  it('opens a month day in the day view', async () => {
    renderView(createApi())
    await screen.findByText('Zahnarzt')
    fireEvent.click(within(screen.getByRole('grid', { name: /Monatsansicht/ })).getByRole('button', { name: /Dienstag, 8\. Dezember 2026, Termine: 1/ }))
    expect(screen.getByRole('group', { name: /Tagesansicht/ })).toBeInTheDocument()
  })

  it('shows event details as plain text with a provider link, and closes on Escape', async () => {
    renderView(createApi())
    fireEvent.click(await screen.findByText('Zahnarzt'))
    const dialog = screen.getByRole('dialog', { name: 'Zahnarzt' })
    expect(within(dialog).getByText('Praxis')).toBeInTheDocument()
    expect(within(dialog).getByText('Privat')).toBeInTheDocument()
    const link = within(dialog).getByRole('link')
    expect(link).toHaveAttribute('href', 'https://calendar.google.com/e/1')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('drops an event link that is not http(s)', async () => {
    renderView(createApi({
      listCalendarEvents: vi.fn(async () => ({
        events: [event('1', 'Evil', new Date(2026, 11, 8, 9, 0).toISOString(), new Date(2026, 11, 8, 10, 0).toISOString(), { htmlLink: 'javascript:alert(1)' })],
        errors: [],
      })),
    }))
    fireEvent.click(await screen.findByText('Evil'))
    expect(within(screen.getByRole('dialog')).queryByRole('link')).toBeNull()
  })

  it('does not claim "no calendar selected" when the calendars could not be read', async () => {
    renderView(createApi({
      listCalendars: vi.fn(async () => ({ calendars: [], errors: [{ accountId: ACCOUNT.id, code: 'CALENDAR_PROVIDER_FAILED', message: 'Google Calendar refused the request: HTTP 403' }] })),
    }))
    expect(await screen.findByText(/HTTP 403/)).toBeInTheDocument()
    expect(screen.queryByText('Kein Kalender ausgewählt.')).toBeNull()
  })

  it('hides a calendar and asks only for the shown ones', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Zahnarzt')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kalender Arbeit anzeigen' }))
    await waitFor(() => expect(api.listCalendarEvents).toHaveBeenCalledTimes(2))
    const last = api.listCalendarEvents.mock.calls[1] as unknown as [string, { calendars: unknown[] }]
    expect(last[1].calendars).toEqual([{ accountId: ACCOUNT.id, calendarId: 'primary' }])
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kalender Privat anzeigen' }))
    expect(await screen.findByText('Kein Kalender ausgewählt.')).toBeInTheDocument()
  })

  it('remembers hidden calendars per vault and restores them on the next visit', async () => {
    const first = renderView(createApi())
    await screen.findByText('Zahnarzt')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Kalender Arbeit anzeigen' }))
    expect(getVaultSettings().hiddenCalendars).toEqual([`${ACCOUNT.id}:work`])
    first.unmount()

    renderView(createApi())
    await screen.findByText('Zahnarzt')
    expect(screen.getByRole('checkbox', { name: 'Kalender Arbeit anzeigen' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Kalender Privat anzeigen' })).toBeChecked()
  })

  it('names the reason when events cannot be loaded and retries', async () => {
    const listCalendarEvents = vi.fn()
      .mockRejectedValueOnce(new Error('Google Calendar refused the request: HTTP 500'))
      .mockResolvedValueOnce({ events: [], errors: [] })
    renderView(createApi({ listCalendarEvents }))
    expect(await screen.findByText(/HTTP 500/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    await waitFor(() => expect(listCalendarEvents).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(/HTTP 500/)).toBeNull())
  })

  it('shows the reason for one failing account next to the events of the others', async () => {
    renderView(createApi({
      listCalendarEvents: vi.fn(async () => ({
        events: [event('1', 'Zahnarzt', new Date(2026, 11, 8, 9, 0).toISOString(), new Date(2026, 11, 8, 10, 0).toISOString())],
        errors: [{ accountId: ACCOUNT.id, calendarId: 'work', code: 'CALENDAR_PROVIDER_FAILED', message: 'Google Calendar refused the request: HTTP 403' }],
      })),
    }))
    expect(await screen.findByText('Zahnarzt')).toBeInTheDocument()
    expect(screen.getByText(/me@example\.invalid: Google Calendar refused the request: HTTP 403/)).toBeInTheDocument()
  })

  it('has no accessibility violations in the month view', async () => {
    const { container } = renderView(createApi())
    await screen.findByText('Zahnarzt')
    vi.useRealTimers()
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)

  it('has no accessibility violations in the week and year views', async () => {
    const { container } = renderView(createApi())
    await screen.findByText('Zahnarzt')
    vi.useRealTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Woche' }))
    expect(await axe(container)).toHaveNoViolations()
    fireEvent.click(screen.getByRole('button', { name: 'Jahr' }))
    expect(await axe(container)).toHaveNoViolations()
  }, 60_000)
})
