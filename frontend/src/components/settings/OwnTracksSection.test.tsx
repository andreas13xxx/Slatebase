import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { axe } from 'vitest-axe'
import { AppProvider, useAppContext } from '../../state'
import { OwnTracksSection } from './OwnTracksSection'
import type { IApiClient } from '../../api'

function VaultSeeder({ permission }: { permission: 'owner' | 'write' | 'read' }) {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const CONFIG = { folder: 'OwnTracks', dailyNote: true, minStayMinutes: 10, maxAccuracyM: 100, timezone: 'Europe/Berlin', placeNames: false, routes: true, tokenSet: false }
const STATUS = { lastPointAt: null, lastDevice: null, pointsToday: 0, rejected: { invalid: 0, future: 0, accuracy: 0, duplicate: 0, limit: 0 }, lastError: null, rewrite: null }

function createApi() {
  return {
    getOwnTracksConfig: vi.fn(async () => CONFIG),
    saveOwnTracksConfig: vi.fn(async (_v: string, patch: object) => ({ ...CONFIG, ...patch })),
    createOwnTracksToken: vi.fn(async () => 'secret-token-123'),
    removeOwnTracksToken: vi.fn(async () => {}),
    getOwnTracksStatus: vi.fn(async () => STATUS),
    getOwnTracksRecent: vi.fn(async () => [] as object[]),
    getOwnTracksPlaces: vi.fn(async () => [{ id: 'aaaaaaaaaaaa', lat: 51.5, lon: 9.5, radius: 50, name: 'Finkenherd' }]),
    addOwnTracksPlace: vi.fn(async (_v: string, p: object) => ({ id: 'bbbbbbbbbbbb', ...p })),
    updateOwnTracksPlace: vi.fn(async (_v: string, id: string, p: object) => ({ id, ...p })),
    removeOwnTracksPlace: vi.fn(async () => {}),
    rewriteOwnTracksDays: vi.fn(async () => ({ total: 3 })),
  }
}

function renderSection(api: ReturnType<typeof createApi>, permission: 'owner' | 'write' | 'read' = 'owner') {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder permission={permission} />
      <OwnTracksSection />
    </AppProvider>,
  )
}

describe('OwnTracksSection', () => {
  it('shows only a hint to a non-owner and loads nothing', async () => {
    const api = createApi()
    renderSection(api, 'write')
    expect(await screen.findByText(/Besitzer|owner/i)).toBeTruthy()
    expect(api.getOwnTracksConfig).not.toHaveBeenCalled()
  })

  it('loads settings and saves a change', async () => {
    const api = createApi()
    renderSection(api)
    const folder = (await screen.findByLabelText(/Zielordner|Target folder/)) as HTMLInputElement
    await waitFor(() => expect(folder.value).toBe('OwnTracks'))
    fireEvent.change(folder, { target: { value: 'Orte' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Speichern|Save)$/ }))
    await waitFor(() => expect(api.saveOwnTracksConfig).toHaveBeenCalledWith('v1', expect.objectContaining({ folder: 'Orte', minStayMinutes: 10, maxAccuracyM: 100, timezone: 'Europe/Berlin' })))
  })

  it('shows the reason when saving fails', async () => {
    const api = createApi()
    api.saveOwnTracksConfig.mockRejectedValueOnce(new Error('Ein Teil des Ordners beginnt mit einem Punkt'))
    renderSection(api)
    const folder = (await screen.findByLabelText(/Zielordner|Target folder/)) as HTMLInputElement
    await waitFor(() => expect(folder.value).toBe('OwnTracks'))
    fireEvent.change(folder, { target: { value: '.x' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Speichern|Save)$/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('beginnt mit einem Punkt')
  })

  it('shows a new token once and can remove it', async () => {
    const api = createApi()
    renderSection(api)
    fireEvent.click(await screen.findByRole('button', { name: /Token erzeugen|Create token/ }))
    expect(await screen.findByDisplayValue('secret-token-123')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /Token entfernen|Remove token/ }))
    await waitFor(() => expect(api.removeOwnTracksToken).toHaveBeenCalledWith('v1'))
    await waitFor(() => expect(screen.queryByDisplayValue('secret-token-123')).toBeNull())
  })

  it('shows status numbers and the last error', async () => {
    const api = createApi()
    api.getOwnTracksStatus.mockResolvedValue({ ...STATUS, lastPointAt: 1_700_000_000_000, lastDevice: 'phone', pointsToday: 7, rejected: { ...STATUS.rejected, accuracy: 2 }, lastError: 'Datei gesperrt' })
    renderSection(api)
    expect(await screen.findByText(/phone/)).toBeTruthy()
    expect(screen.getByText(/7/)).toBeTruthy()
    expect(screen.getByText(/Datei gesperrt/)).toBeTruthy()
  })

  it('lists the latest requests with result and raw body', async () => {
    const api = createApi()
    api.getOwnTracksRecent.mockResolvedValue([
      { receivedAt: 1_700_000_000_000, device: 'phone', result: 'accuracy', raw: '{"_type":"location","acc":900}', truncated: false },
    ])
    renderSection(api)
    expect(await screen.findByText(/Genauigkeit schlechter|accuracy worse/)).toBeTruthy()
    expect(screen.getByText('{"_type":"location","acc":900}')).toBeTruthy()
  })

  it('has no axe violations', async () => {
    const api = createApi()
    const { container } = renderSection(api)
    await screen.findByLabelText(/Zielordner|Target folder/)
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)

  it('lists the known places and changes one', async () => {
    const api = createApi()
    renderSection(api)
    expect(await screen.findByText('Finkenherd')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^(Bearbeiten|Edit)$/ }))
    const radius = screen.getByLabelText(/Radius/) as HTMLInputElement
    fireEvent.change(radius, { target: { value: '120' } })
    const group = screen.getByRole('group')
    fireEvent.click(Array.from(group.querySelectorAll('button')).find((b) => /Speichern|Save/.test(b.textContent ?? ''))!)
    await waitFor(() => expect(api.updateOwnTracksPlace).toHaveBeenCalledWith('v1', 'aaaaaaaaaaaa', { name: 'Finkenherd', lat: 51.5, lon: 9.5, radius: 120 }))
  })

  it('refuses a place with a wrong radius', async () => {
    const api = createApi()
    renderSection(api)
    await screen.findByText('Finkenherd')
    fireEvent.click(screen.getByRole('button', { name: /^(Ort hinzufügen|Add place)$/ }))
    const group = screen.getByRole('group')
    const save = Array.from(group.querySelectorAll('button')).find((b) => /Speichern|Save/.test(b.textContent ?? ''))!
    expect((save as HTMLButtonElement).disabled).toBe(true)
  })

  it('starts the rewrite of all days', async () => {
    const api = createApi()
    renderSection(api)
    await screen.findByText('Finkenherd')
    fireEvent.click(screen.getAllByRole('button', { name: /Alle Tage neu schreiben|Rewrite all days/ })[0]!)
    await waitFor(() => expect(api.rewriteOwnTracksDays).toHaveBeenCalledWith('v1'))
  })
})
