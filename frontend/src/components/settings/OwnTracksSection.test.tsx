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

const CONFIG = { vaultId: 'v1' as string | null, feedId: 'u-1', folder: 'OwnTracks', dailyNote: true, minStayMinutes: 10, maxAccuracyM: 100, timezone: 'Europe/Berlin', placeNames: false, routes: true, tokenSet: false }
const STATUS = { lastPointAt: null, lastDevice: null, pointsToday: 0, rejected: { invalid: 0, future: 0, accuracy: 0, duplicate: 0, limit: 0 }, lastError: null, rewrite: null }

function createApi() {
  return {
    getOwnTracksConfig: vi.fn(async () => CONFIG),
    saveOwnTracksConfig: vi.fn(async (patch: object) => ({ ...CONFIG, ...patch })),
    createOwnTracksToken: vi.fn(async () => 'secret-token-123'),
    removeOwnTracksToken: vi.fn(async () => {}),
    getOwnTracksStatus: vi.fn(async () => STATUS),
    getOwnTracksRecent: vi.fn(async () => [] as object[]),
    getOwnTracksPlaces: vi.fn(async () => [{ id: 'aaaaaaaaaaaa', lat: 51.5, lon: 9.5, radius: 50, name: 'Finkenherd' }]),
    addOwnTracksPlace: vi.fn(async (p: object) => ({ id: 'bbbbbbbbbbbb', ...p })),
    updateOwnTracksPlace: vi.fn(async (id: string, p: object) => ({ id, ...p })),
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
  it('offers only own vaults as target and shows a hint without one', async () => {
    const api = createApi()
    api.getOwnTracksConfig.mockResolvedValue({ ...CONFIG, vaultId: null })
    renderSection(api, 'write')
    expect(await screen.findByText(/brauchst einen eigenen Vault|need a vault of your own/i)).toBeTruthy()
    const select = screen.getByLabelText(/Ziel-Vault|Target vault/) as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.value)).toEqual([''])
    expect(api.getOwnTracksStatus).not.toHaveBeenCalled()
  })

  it('saves the chosen target vault', async () => {
    const api = createApi()
    api.getOwnTracksConfig.mockResolvedValue({ ...CONFIG, vaultId: null })
    renderSection(api)
    const select = (await screen.findByLabelText(/Ziel-Vault|Target vault/)) as HTMLSelectElement
    await waitFor(() => expect(Array.from(select.options).map((o) => o.value)).toContain('v1'))
    fireEvent.change(select, { target: { value: 'v1' } })
    await waitFor(() => expect(api.saveOwnTracksConfig).toHaveBeenCalledWith({ vaultId: 'v1' }))
  })

  it('shows the address with the user id and works without a target vault', async () => {
    const api = createApi()
    api.getOwnTracksConfig.mockResolvedValue({ ...CONFIG, vaultId: null })
    renderSection(api)
    const url = (await screen.findByLabelText(/Adresse für die App|Address for the app/)) as HTMLInputElement
    await waitFor(() => expect(url.value).toMatch(/\/api\/v1\/owntracks\/u-1$/))
    expect(api.getOwnTracksStatus).not.toHaveBeenCalled()
  })

  it('loads settings and saves a change', async () => {
    const api = createApi()
    renderSection(api)
    const folder = (await screen.findByLabelText(/Zielordner|Target folder/)) as HTMLInputElement
    await waitFor(() => expect(folder.value).toBe('OwnTracks'))
    fireEvent.change(folder, { target: { value: 'Orte' } })
    fireEvent.click(screen.getByRole('button', { name: /^(Speichern|Save)$/ }))
    await waitFor(() => expect(api.saveOwnTracksConfig).toHaveBeenCalledWith(expect.objectContaining({ folder: 'Orte', minStayMinutes: 10, maxAccuracyM: 100, timezone: 'Europe/Berlin' })))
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
    await waitFor(() => expect(api.removeOwnTracksToken).toHaveBeenCalled())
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

  it('opens the places tab from the settings', async () => {
    const api = createApi()
    renderSection(api)
    const listener = vi.fn()
    window.addEventListener('slatebase:open-owntracks-places', listener)
    fireEvent.click(await screen.findByRole('button', { name: /Bekannte Orte öffnen|Open known places/ }))
    window.removeEventListener('slatebase:open-owntracks-places', listener)
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('starts the rewrite of all days', async () => {
    const api = createApi()
    renderSection(api)
    await screen.findByLabelText(/Zielordner|Target folder/)
    fireEvent.click(screen.getAllByRole('button', { name: /Alle Tage neu schreiben|Rewrite all days/ })[0]!)
    await waitFor(() => expect(api.rewriteOwnTracksDays).toHaveBeenCalled())
  })
})
