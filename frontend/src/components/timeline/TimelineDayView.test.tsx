import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { axe } from 'vitest-axe'
import { AppProvider, useAppContext } from '../../state'
import { TimelineDayView } from './TimelineDayView'
import { dateOfDayNote, dateOfTimelineTab, dayNotePath, timelineTabPath, todayLocal } from './timelineTab'
import type { IApiClient, TimelineDayInfo } from '../../api'

const DATE = '2026-09-01'

function Seeder({ permission }: { permission: 'owner' | 'write' | 'read' }) {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const DAY: TimelineDayInfo = {
  date: DATE, exists: true, etag: 'e1',
  entries: [
    { key: 't,2026-09-01T08:00', kind: 'trip', startTime: '08:00', endTime: '08:30', endNextDay: false, name: '', semantic: null, point: null, mode: 'car', distanceM: 5000, from: { lat: 50.1, lon: 8.5 }, to: { lat: 50.2, lon: 8.6 }, edited: false },
    { key: 'v,2026-09-01T08:30', kind: 'visit', startTime: '08:30', endTime: '10:00', endNextDay: false, name: '', semantic: 'other', point: { lat: 50.2, lon: 8.6 }, mode: null, distanceM: null, from: null, to: null, edited: false },
    { key: 'v,2026-09-01T10:00', kind: 'visit', startTime: '10:00', endTime: '07:00', endNextDay: true, name: '', semantic: 'home', point: { lat: 50.1, lon: 8.4 }, mode: null, distanceM: null, from: null, to: null, edited: true },
  ],
}

function createApi() {
  return {
    getTimelineDay: vi.fn(async () => DAY),
    listTimelineDays: vi.fn(async () => ['2026-08-31', DATE, '2026-09-03']),
    patchTimelineEntry: vi.fn(async () => ({ ...DAY, etag: 'e2' })),
    deleteTimelineEntry: vi.fn(async () => ({ ...DAY, etag: 'e3', entries: DAY.entries.slice(1) })),
    addTimelineEntry: vi.fn(async () => ({ ...DAY, etag: 'e4' })),
    searchTimelinePlaces: vi.fn(async () => [{ label: 'Café Luise (Hauptstr. 1)', name: 'Café Luise (Hauptstr. 1)', point: { lat: 50.21, lon: 8.61 } }]),
    getTimelineConfig: vi.fn(async () => ({ targetFolder: 'Timeline', geocoder: 'osm', routes: false, googleKeySet: false })),
  }
}

function renderView(api: ReturnType<typeof createApi>, permission: 'owner' | 'write' | 'read' = 'write', extra: { onNavigate?: (d: string) => void; onOpenNote?: (v: string, p: string) => void } = {}) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <Seeder permission={permission} />
      <TimelineDayView date={DATE} onNavigate={extra.onNavigate ?? (() => {})} onOpenNote={extra.onOpenNote ?? (() => {})} />
    </AppProvider>,
  )
}

describe('timelineTab helpers', () => {
  it('round-trips a date and rejects what is not one', () => {
    expect(dateOfTimelineTab(timelineTabPath(DATE))).toBe(DATE)
    expect(dateOfTimelineTab('__timeline::nope')).toBeNull()
    expect(dateOfTimelineTab('__graph__')).toBeNull()
    expect(dateOfDayNote('Timeline/2026/09/2026-09-01.md')).toBe(DATE)
    expect(dateOfDayNote('Notes/x.md')).toBeNull()
    expect(dayNotePath('Timeline', DATE)).toBe('Timeline/2026/09/2026-09-01.md')
    expect(todayLocal(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('TimelineDayView', () => {
  beforeEach(() => vi.clearAllMocks())

  it('lists the rows with times, places and the hand-changed mark', async () => {
    renderView(createApi())
    expect(await screen.findByText('08:00–08:30')).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '🚗 Auto' })).toBeInTheDocument()
    expect(screen.getByText('📍 Ort ohne Namen')).toBeInTheDocument()
    expect(screen.getByText(/🏠 Zuhause/)).toBeInTheDocument()
    expect(screen.getByText(/10:00–07:00 \(am Folgetag\)/)).toBeInTheDocument()
    expect(screen.getByLabelText('von Hand geändert')).toBeInTheDocument()
    expect(screen.getByText('5.0 km · 50.1000, 8.5000 → 50.2000, 8.6000')).toBeInTheDocument()
  })

  it('changes the means of transport on the version it read', async () => {
    const api = createApi()
    renderView(api)
    const select = await screen.findByLabelText(/Verkehrsmittel: 🚗 Auto/)
    fireEvent.change(select, { target: { value: 'train' } })
    await waitFor(() => expect(api.patchTimelineEntry).toHaveBeenCalledWith('v1', DATE, 't,2026-09-01T08:00', { mode: 'train' }, 'e1'))
  })

  it('offers no place change for home and none of the actions to a reader', async () => {
    renderView(createApi())
    await screen.findByText('08:00–08:30')
    expect(screen.getAllByRole('button', { name: /Ort ändern/ })).toHaveLength(1)
  })

  it('shows a reader the rows without any way to change them', async () => {
    renderView(createApi(), 'read')
    await screen.findByText('08:00–08:30')
    expect(screen.queryByRole('button', { name: /Löschen|Ort ändern|hinzufügen/ })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Aktionen' })).toBeNull()
    expect(screen.getByText(/nur Leserecht/)).toBeInTheDocument()
  })

  it('asks before deleting, and deletes on the version it read', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Eintrag löschen: 🚗 Auto/ }))
    expect(await screen.findByText('Eintrag löschen?')).toBeInTheDocument()
    expect(api.deleteTimelineEntry).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Löschen' }))
    await waitFor(() => expect(api.deleteTimelineEntry).toHaveBeenCalledWith('v1', DATE, 't,2026-09-01T08:00', 'e1'))
    await waitFor(() => expect(screen.queryByRole('cell', { name: '🚗 Auto' })).toBeNull())
  })

  it('reloads the day and says so when the file changed in the meantime', async () => {
    const api = createApi()
    api.patchTimelineEntry.mockRejectedValueOnce({ code: 'CONFLICT', message: 'Der Tag wurde inzwischen geändert' })
    renderView(api)
    fireEvent.change(await screen.findByLabelText(/Verkehrsmittel/), { target: { value: 'bus' } })
    expect(await screen.findByText(/inzwischen geändert und neu geladen/)).toBeInTheDocument()
    await waitFor(() => expect(api.getTimelineDay).toHaveBeenCalledTimes(2))
  })

  it('shows the reason when a change fails', async () => {
    const api = createApi()
    api.patchTimelineEntry.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Diese Änderung passt nicht zu dieser Art von Eintrag.' })
    renderView(api)
    fireEvent.change(await screen.findByLabelText(/Verkehrsmittel/), { target: { value: 'bus' } })
    expect(await screen.findByText('Diese Änderung passt nicht zu dieser Art von Eintrag.')).toBeInTheDocument()
  })

  it('changes a place by search, and saves name and point', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Ort ändern: 📍/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Suche in der Nähe'), { target: { value: 'Café' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suchen' }))
    await waitFor(() => expect(api.searchTimelinePlaces).toHaveBeenCalledWith('v1', { lat: 50.2, lon: 8.6 }, 'Café'))
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Café Luise (Hauptstr. 1)' }))
    expect((within(dialog).getByLabelText('Breitengrad') as HTMLInputElement).value).toBe('50.21')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(api.patchTimelineEntry).toHaveBeenCalledWith(
      'v1', DATE, 'v,2026-09-01T08:30', { name: 'Café Luise (Hauptstr. 1)', point: { lat: 50.21, lon: 8.61 } }, 'e1',
    ))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('tells why the search cannot run', async () => {
    const api = createApi()
    api.searchTimelinePlaces.mockRejectedValueOnce({ code: 'VALIDATION_ERROR', message: 'Die Suche in der Nähe braucht einen Ortsnamen-Dienst.' })
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Ort ändern: 📍/ }))
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Suchen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('braucht einen Ortsnamen-Dienst')
  })

  it('does not send coordinates that are not numbers', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Ort ändern: 📍/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Breitengrad'), { target: { value: '95' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Koordinaten sind ungültig')
    expect(api.patchTimelineEntry).not.toHaveBeenCalled()
  })

  it('adds a stay by hand', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Eintrag hinzufügen/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText('Beginn'), { target: { value: '07:00' } })
    fireEvent.change(within(dialog).getByLabelText('Ende'), { target: { value: '07:45' } })
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Bäcker' } })
    fireEvent.change(within(dialog).getByLabelText('Breitengrad'), { target: { value: '50,1' } })
    fireEvent.change(within(dialog).getByLabelText('Längengrad'), { target: { value: '8.5' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(api.addTimelineEntry).toHaveBeenCalledWith(
      'v1', DATE, { kind: 'visit', startTime: '07:00', endTime: '07:45', endNextDay: false, name: 'Bäcker', point: { lat: 50.1, lon: 8.5 } }, 'e1',
    ))
  })

  it('adds a trip by hand with its distance in meters', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Eintrag hinzufügen/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByLabelText('Fahrt'))
    fireEvent.change(within(dialog).getByLabelText('Beginn'), { target: { value: '11:00' } })
    fireEvent.change(within(dialog).getByLabelText('Ende'), { target: { value: '11:30' } })
    fireEvent.change(within(dialog).getByLabelText('Start, Breitengrad'), { target: { value: '1' } })
    fireEvent.change(within(dialog).getByLabelText('Start, Längengrad'), { target: { value: '2' } })
    fireEvent.change(within(dialog).getByLabelText('Ziel, Breitengrad'), { target: { value: '3' } })
    fireEvent.change(within(dialog).getByLabelText('Ziel, Längengrad'), { target: { value: '4' } })
    fireEvent.change(within(dialog).getByLabelText('Strecke in km'), { target: { value: '12,5' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(api.addTimelineEntry).toHaveBeenCalledWith(
      'v1', DATE, { kind: 'trip', startTime: '11:00', endTime: '11:30', endNextDay: false, mode: 'car', from: { lat: 1, lon: 2 }, to: { lat: 3, lon: 4 }, distanceM: 12500 }, 'e1',
    ))
  })

  it('closes a dialog with Escape without changing anything', async () => {
    const api = createApi()
    renderView(api)
    fireEvent.click(await screen.findByRole('button', { name: /Eintrag hinzufügen/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.addTimelineEntry).not.toHaveBeenCalled()
  })

  it('steps to the neighbouring days and opens the day note', async () => {
    const onNavigate = vi.fn()
    const onOpenNote = vi.fn()
    renderView(createApi(), 'write', { onNavigate, onOpenNote })
    fireEvent.click(await screen.findByRole('button', { name: 'Vorheriger Tag' }))
    expect(onNavigate).toHaveBeenCalledWith('2026-08-31')
    fireEvent.click(screen.getByRole('button', { name: 'Nächster Tag' }))
    expect(onNavigate).toHaveBeenCalledWith('2026-09-03')
    fireEvent.click(screen.getByRole('button', { name: /Notiz öffnen/ }))
    await waitFor(() => expect(onOpenNote).toHaveBeenCalledWith('v1', 'Timeline/2026/09/2026-09-01.md'))
  })

  it('says so for a day without entries and shows why a day could not be loaded', async () => {
    const api = createApi()
    api.getTimelineDay.mockResolvedValueOnce({ date: DATE, exists: false, etag: 'none', entries: [] })
    const { unmount } = renderView(api)
    expect(await screen.findByText(/noch keine Einträge/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Notiz öffnen/ })).toBeNull()
    unmount()
    api.getTimelineDay.mockRejectedValueOnce({ code: 'TIMELINE_DAY_UNREADABLE', message: 'Die Tabelle fehlt.' })
    renderView(api)
    expect(await screen.findByRole('alert')).toHaveTextContent('Die Tabelle fehlt.')
  })

  it('has no accessibility violations, with or without a dialog', async () => {
    const { container } = renderView(createApi())
    await screen.findByText('08:00–08:30')
    expect(await axe(container)).toHaveNoViolations()
    fireEvent.click(screen.getByRole('button', { name: /Eintrag hinzufügen/ }))
    await screen.findByRole('dialog')
    expect(await axe(document.body)).toHaveNoViolations()
  }, 30000)
})
