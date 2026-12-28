import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TileMap } from './TileMap'

describe('TileMap layers', () => {
  it('opens on the street map and cycles through satellite and terrain', () => {
    // jsdom has no layout: give the map a size so it draws tiles.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, value: 600 })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, value: 400 })
    const { container } = render(<TileMap markers={[{ id: 'a', lat: 51.3, lon: 9.5, label: 'A', kind: 'place' }]} selectedId={null} radiusM={null} onSelect={() => undefined} />)
    const sources = () => [...container.querySelectorAll('img.tile-map__tile')].map((img) => img.getAttribute('src') ?? '')
    expect(sources().length).toBeGreaterThan(0)
    expect(sources().every((s) => s.startsWith('https://tile.openstreetmap.org/'))).toBe(true)
    expect(screen.getByText('© OpenStreetMap')).toBeTruthy()

    const toggle = screen.getByRole('button', { name: 'Kartenansicht wechseln' })
    fireEvent.click(toggle)
    expect(sources().every((s) => s.startsWith('https://server.arcgisonline.com/'))).toBe(true)
    expect(screen.getByText(/Esri/)).toBeTruthy()

    fireEvent.click(toggle)
    expect(sources().every((s) => s.startsWith('https://tile.opentopomap.org/'))).toBe(true)
    expect(screen.getByText(/OpenTopoMap/)).toBeTruthy()

    fireEvent.click(toggle)
    expect(sources().every((s) => s.startsWith('https://tile.openstreetmap.org/'))).toBe(true)
  })
})
