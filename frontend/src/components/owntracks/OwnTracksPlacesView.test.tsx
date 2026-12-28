import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { axe } from 'vitest-axe'
import { AppProvider, useAppContext } from '../../state'
import { OwnTracksPlacesView } from './OwnTracksPlacesView'
import { parseDraft } from './placeDraft'
import type { IApiClient } from '../../api'

function VaultSeeder() {
  const { dispatch } = useAppContext()
  useEffect(() => {
    dispatch({ type: 'VAULTS_LOADED', payload: [{ id: 'v1', name: 'My Vault', permission: 'owner' }] })
    dispatch({ type: 'VAULT_SELECTED', payload: 'v1' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return null
}

const PLACE = { id: 'aaaaaaaaaaaa', lat: 51.5, lon: 9.5, radius: 50, name: 'Finkenherd', confirmed: false }
const SPOT = { lat: 50.1464, lon: 8.4936, visits: 4, ms: 7_200_000, name: null, lastDate: '2026-12-26' }
const STATUS = { lastPointAt: null, lastDevice: null, pointsToday: 0, rejected: { invalid: 0, future: 0, accuracy: 0, duplicate: 0, limit: 0 }, lastError: null, rewrite: null }

function createApi() {
  return {
    getOwnTracksPlaces: vi.fn(async () => [PLACE]),
    getOwnTracksSpots: vi.fn(async () => [SPOT]),
    addOwnTracksPlace: vi.fn(async (_v: string, p: object) => ({ id: 'bbbbbbbbbbbb', ...p })),
    updateOwnTracksPlace: vi.fn(async (_v: string, id: string, p: object) => ({ id, ...p })),
    removeOwnTracksPlace: vi.fn(async () => {}),
    lookupOwnTracksPlaces: vi.fn(async () => [{ name: 'Café Mitte (Hauptstr. 1, Berlin)', lat: 50.1465, lon: 8.4937 }]),
    getOwnTracksStatus: vi.fn(async () => STATUS),
  }
}

function renderView(api: ReturnType<typeof createApi>) {
  return render(
    <AppProvider apiClient={api as unknown as IApiClient}>
      <VaultSeeder />
      <OwnTracksPlacesView />
    </AppProvider>,
  )
}

describe('OwnTracksPlacesView', () => {
  it('lists known places and spots that only have coordinates', async () => {
    renderView(createApi())
    expect(await screen.findByText('Finkenherd')).toBeTruthy()
    expect(screen.getByText(/50\.14640, 8\.49360/)).toBeTruthy()
    expect(screen.getAllByRole('application').length).toBe(1)
    expect(screen.getByText(/^(Nicht bestätigt|Not confirmed)$/)).toBeTruthy()
  })

  it('gives a row and its map marker the same number', async () => {
    // jsdom has no layout: give the map a size so it draws its markers.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 600 })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 400 })
    renderView(createApi())
    await screen.findByText('Finkenherd')
    expect(screen.getByRole('button', { name: /^1 Finkenherd/ }).textContent).toBe('1')
    expect(screen.getByRole('button', { name: /^2 / }).textContent).toBe('2')
  })

  it('changes a place and starts the status polling', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Finkenherd')
    fireEvent.click(screen.getAllByRole('button', { name: /^(Bearbeiten|Edit)$/ })[0]!)
    const group = screen.getByRole('group')
    fireEvent.change(within(group).getByLabelText(/Radius/), { target: { value: '120' } })
    fireEvent.click(within(group).getByRole('button', { name: /^(Speichern|Save)$/ }))
    await waitFor(() => expect(api.updateOwnTracksPlace).toHaveBeenCalledWith('v1', 'aaaaaaaaaaaa', { name: 'Finkenherd', lat: 51.5, lon: 9.5, radius: 120, confirmed: true }))
    await waitFor(() => expect(api.getOwnTracksStatus).toHaveBeenCalled())
  })

  it('turns a spot into a place with a name from the lookup', async () => {
    const api = createApi()
    renderView(api)
    await screen.findByText('Finkenherd')
    fireEvent.click(screen.getAllByRole('button', { name: /^(Bearbeiten|Edit)$/ })[1]!)
    const group = screen.getByRole('group')
    fireEvent.click(within(group).getByRole('button', { name: /Namen suchen|Look up names/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Café Mitte (Hauptstr. 1, Berlin)' }))
    fireEvent.click(within(group).getByRole('button', { name: /^(Speichern|Save)$/ }))
    await waitFor(() => expect(api.addOwnTracksPlace).toHaveBeenCalledWith('v1', { name: 'Café Mitte (Hauptstr. 1, Berlin)', lat: 50.1464, lon: 8.4936, radius: 50, confirmed: true }))
    expect(api.lookupOwnTracksPlaces).toHaveBeenCalledWith('v1', 50.1464, 8.4936)
  })

  it('shows the reason when the lookup fails', async () => {
    const api = createApi()
    api.lookupOwnTracksPlaces.mockRejectedValueOnce(new Error('Kein Namensdienst'))
    renderView(api)
    await screen.findByText('Finkenherd')
    fireEvent.click(screen.getAllByRole('button', { name: /^(Bearbeiten|Edit)$/ })[0]!)
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: /Namen suchen|Look up names/ }))
    expect((await screen.findByText(/Kein Namensdienst/))).toBeTruthy()
  })

  it('has no axe violations', async () => {
    const { container } = renderView(createApi())
    await screen.findByText('Finkenherd')
    expect(await axe(container)).toHaveNoViolations()
  }, 30_000)
})

describe('parseDraft', () => {
  it('accepts a valid draft and rejects wrong values', () => {
    expect(parseDraft({ name: ' A ', lat: '51,5', lon: '9.5', radius: '50', confirmed: false })).toEqual({ name: 'A', lat: 51.5, lon: 9.5, radius: 50, confirmed: false })
    expect(parseDraft({ name: '', lat: '51', lon: '9', radius: '50', confirmed: true })).toBeNull()
    expect(parseDraft({ name: 'A', lat: '91', lon: '9', radius: '50', confirmed: true })).toBeNull()
    expect(parseDraft({ name: 'A', lat: '51', lon: '9', radius: '5', confirmed: true })).toBeNull()
  })
})
