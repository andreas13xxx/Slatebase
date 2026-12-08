import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { axe } from 'vitest-axe'
import { AppProvider, useAppContext } from '../../state'
import { TimelineSection } from './TimelineSection'
import type { IApiClient, TimelineImportResultInfo } from '../../api'

function VaultSeeder({ permission }: { permission: 'owner' | 'write' | 'read' }) {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const RESULT: TimelineImportResultInfo = {
  daysCreated: 2, daysUpdated: 1, daysUnchanged: 3, daysSkipped: [{ date: '2026-09-04', reason: 'Die Tabelle fehlt.' }],
  entriesAdded: 10, entriesSkipped: 4, rowsInvalid: [{ row: 7, reason: 'startTime fehlt' }], rowsInvalidTotal: 1, rowsIgnored: 5,
}

function createApi() {
  return {
    getTimelineConfig: vi.fn(async () => ({ targetFolder: 'Timeline', geocoder: 'none' as const, routes: false, googleKeySet: false })),
    saveTimelineConfig: vi.fn(async (_v: string, patch: object) => ({ targetFolder: 'Timeline', geocoder: 'none' as const, routes: false, googleKeySet: false, ...patch })),
    saveTimelineGoogleKey: vi.fn(async () => ({ targetFolder: 'Timeline', geocoder: 'none' as const, routes: false, googleKeySet: true })),
    removeTimelineGoogleKey: vi.fn(async () => ({ targetFolder: 'Timeline', geocoder: 'none' as const, routes: false, googleKeySet: false })),
    getTimelineNaming: vi.fn(async () => ({ state: 'idle' as const, done: 0, total: 0, failed: 0, filesChanged: 0 })),
    startTimelineNaming: vi.fn(async () => ({ state: 'running' as const, done: 1, total: 5, failed: 0, filesChanged: 0 })),
    importTimeline: vi.fn(async () => RESULT),
    fetchVaultTree: vi.fn(async () => ({ name: 'My Vault', path: '', type: 'directory', children: [] })),
  }
}

function renderSection(api: ReturnType<typeof createApi>, permission: 'owner' | 'write' | 'read' = 'owner') {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder permission={permission} />
      <TimelineSection />
    </AppProvider>,
  )
}

const pickFile = (name = 'Timeline.json') => {
  const input = screen.getByLabelText('Timeline.json') as HTMLInputElement
  const file = new File(['[]'], name, { type: 'application/json' })
  fireEvent.change(input, { target: { files: [file] } })
  return file
}

describe('TimelineSection', () => {
  beforeEach(() => vi.clearAllMocks())

  it('shows the saved settings and saves a change as owner', async () => {
    const api = createApi()
    renderSection(api)
    const input = (await screen.findByLabelText('Ordner')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('Timeline'))
    fireEvent.change(input, { target: { value: ' Reisen/Verlauf ' } })
    fireEvent.click(screen.getByLabelText(/Routen als GeoJSON/))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await waitFor(() => expect(api.saveTimelineConfig).toHaveBeenCalledWith('v1', { targetFolder: 'Reisen/Verlauf', routes: true }))
  })

  it('keeps the save button off while nothing changed', async () => {
    renderSection(createApi())
    await waitFor(() => expect((screen.getByLabelText('Ordner') as HTMLInputElement).value).toBe('Timeline'))
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeDisabled()
  })

  it('shows the reason when saving fails', async () => {
    const api = createApi()
    api.saveTimelineConfig.mockRejectedValueOnce(new Error('Ein Teil des Zielordners beginnt mit einem Punkt'))
    renderSection(api)
    const input = (await screen.findByLabelText('Ordner')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('Timeline'))
    fireEvent.change(input, { target: { value: '.x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('beginnt mit einem Punkt')
  })

  it('does not let a writer who is not the owner change the settings', async () => {
    renderSection(createApi(), 'write')
    await waitFor(() => expect(screen.getByLabelText('Ordner')).toBeDisabled())
    expect(screen.getByLabelText(/Routen als GeoJSON/)).toBeDisabled()
    expect(screen.getByText(/Nur wer den Vault besitzt/)).toBeInTheDocument()
    expect(screen.getByLabelText('Timeline.json')).toBeEnabled()
  })

  it('does not let a reader import', async () => {
    renderSection(createApi(), 'read')
    await waitFor(() => expect(screen.getByLabelText('Timeline.json')).toBeDisabled())
    expect(screen.getByText(/Schreibrecht/)).toBeInTheDocument()
  })

  it('imports the chosen file and shows what happened', async () => {
    const api = createApi()
    renderSection(api)
    await screen.findByLabelText('Ordner')
    const importButton = screen.getByRole('button', { name: 'Importieren' })
    expect(importButton).toBeDisabled()
    const file = pickFile()
    fireEvent.click(importButton)
    await waitFor(() => expect(api.importTimeline).toHaveBeenCalledWith('v1', file))
    expect(await screen.findByText(/2 neu, 1 ergänzt, 3 unverändert/)).toBeInTheDocument()
    expect(screen.getByText(/10 neu, 4 schon vorhanden/)).toBeInTheDocument()
    expect(screen.getByText('Zeile 7: startTime fehlt')).toBeInTheDocument()
    expect(screen.getByText('2026-09-04: Die Tabelle fehlt.')).toBeInTheDocument()
    await waitFor(() => expect(api.fetchVaultTree).toHaveBeenCalledWith('v1'))
  })

  it('shows why an import failed', async () => {
    const api = createApi()
    api.importTimeline.mockRejectedValueOnce(new Error('Die Datei muss eine JSON-Liste sein'))
    renderSection(api)
    await screen.findByLabelText('Ordner')
    pickFile()
    fireEvent.click(screen.getByRole('button', { name: 'Importieren' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('JSON-Liste')
  })

  it('chooses a service at once and warns that coordinates leave the server', async () => {
    const api = createApi()
    renderSection(api)
    const select = (await screen.findByLabelText('Dienst')) as HTMLSelectElement
    await waitFor(() => expect(select).toBeEnabled())
    expect(screen.getByText(/Koordinaten deiner Aufenthaltsorte an Dritte/)).toBeInTheDocument()
    fireEvent.change(select, { target: { value: 'osm' } })
    await waitFor(() => expect(api.saveTimelineConfig).toHaveBeenCalledWith('v1', { geocoder: 'osm' }))
  })

  it('shows the reason when Google refuses the key and clears nothing it did not store', async () => {
    const api = createApi()
    api.saveTimelineGoogleKey.mockRejectedValueOnce(new Error('Der Schlüssel funktioniert nicht: (403)'))
    renderSection(api)
    const field = (await screen.findByLabelText('Google-Schlüssel')) as HTMLInputElement
    fireEvent.change(field, { target: { value: 'BAD-KEY' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schlüssel prüfen und speichern' }))
    expect(await screen.findByText(/funktioniert nicht/)).toBeInTheDocument()
    expect(field.value).toBe('BAD-KEY')
  })

  it('stores a key, empties the field and never shows the key back', async () => {
    const api = createApi()
    renderSection(api)
    const field = (await screen.findByLabelText('Google-Schlüssel')) as HTMLInputElement
    fireEvent.change(field, { target: { value: ' GOOD ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Schlüssel prüfen und speichern' }))
    await waitFor(() => expect(api.saveTimelineGoogleKey).toHaveBeenCalledWith('v1', 'GOOD'))
    await waitFor(() => expect(field.value).toBe(''))
    expect(await screen.findByText('Ein Schlüssel ist gespeichert.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Schlüssel entfernen' })).toBeInTheDocument()
  })

  it('hides the key field from a writer who is not the owner', async () => {
    renderSection(createApi(), 'write')
    await screen.findByLabelText('Dienst')
    expect(screen.queryByLabelText('Google-Schlüssel')).toBeNull()
    expect(screen.getByLabelText('Dienst')).toBeDisabled()
  })

  it('starts naming and shows the progress', async () => {
    const api = createApi()
    api.getTimelineConfig.mockResolvedValue({ targetFolder: 'Timeline', geocoder: 'osm' as never, routes: false, googleKeySet: false } as never)
    renderSection(api)
    // Once started, the server reports the run on every poll too; an "idle" answer
    // here would race the start response and hide the progress line.
    api.startTimelineNaming.mockImplementation(async () => {
      const status = { state: 'running' as const, done: 1, total: 5, failed: 0, filesChanged: 0 }
      api.getTimelineNaming.mockResolvedValue(status as never)
      return status
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Fehlende Namen jetzt ergänzen' }))
    await waitFor(() => expect(api.startTimelineNaming).toHaveBeenCalledWith('v1'))
    expect(await screen.findByText('Namen werden ergänzt: 1 von 5')).toBeInTheDocument()
  })

  it('tells why a run stopped', async () => {
    const api = createApi()
    api.getTimelineNaming.mockResolvedValue({ state: 'error' as never, done: 2, total: 9, failed: 1, filesChanged: 1, error: 'Limit erreicht' } as never)
    renderSection(api)
    expect(await screen.findByText('Der Lauf wurde beendet: Limit erreicht')).toBeInTheDocument()
    expect(screen.getByText(/1 Orte konnten diesmal nicht abgefragt werden/)).toBeInTheDocument()
  })

  it('has no accessibility violations', async () => {
    const { container } = renderSection(createApi())
    await waitFor(() => expect((screen.getByLabelText('Ordner') as HTMLInputElement).value).toBe('Timeline'))
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)
})
