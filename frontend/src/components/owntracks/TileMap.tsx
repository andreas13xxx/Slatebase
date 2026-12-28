/**
 * TileMap — a small slippy map: OpenStreetMap tiles, drag to move, wheel / buttons to zoom, markers.
 * Written for the places view so the app needs no map library. Tiles are plain `<img>` elements; the
 * page's image policy already allows https images.
 *
 * @module components/owntracks/TileMap
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import { Layers } from 'lucide-react'
import { useTranslation } from '../../i18n'
import { MAP_LAYERS, MAX_LAT, MAX_ZOOM, MIN_ZOOM, TILE, fitMarkers, project, unproject } from './mapMath'
import './TileMap.css'

/** The hint of the layer switch: the layer the next click shows. */
const LAYER_HINT = {
  street: 'ownTracksPlaces.layerStreet',
  satellite: 'ownTracksPlaces.layerSatellite',
  terrain: 'ownTracksPlaces.layerTerrain',
} as const

export interface MapMarker {
  id: string
  lat: number
  lon: number
  label: string
  /** Marker colour class: confirmed places are the accent, unconfirmed ones amber, spots muted. */
  kind: 'place' | 'unconfirmed' | 'spot'
  /** Shown in the marker; the list row of the same place carries the same number. */
  number?: number
}

interface Props {
  markers: MapMarker[]
  selectedId: string | null
  /** Radius in meters drawn around the selected marker, or `null`. */
  radiusM: number | null
  onSelect: (id: string) => void
}

export function TileMap({ markers, selectedId, radiusM, onSelect }: Props) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  /** Set once the user moves or zooms the map or picks a marker; until then the map fits all markers. */
  const [userView, setUserView] = useState<{ lat: number; lon: number; zoom: number } | null>(null)
  const [seenSelected, setSeenSelected] = useState<string | null>(null)
  const [layerIndex, setLayerIndex] = useState(0)
  const layer = MAP_LAYERS[layerIndex] ?? MAP_LAYERS[0]!
  const nextLayer = MAP_LAYERS[(layerIndex + 1) % MAP_LAYERS.length] ?? MAP_LAYERS[0]!
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const fitted = useMemo(
    () => (size.width > 0 && markers.length > 0 ? fitMarkers(markers, size.width, size.height) : null),
    [markers, size],
  )
  const view = userView ?? fitted

  // A newly selected marker is brought into view (state adjusted while rendering, not in an effect).
  if (selectedId !== seenSelected) {
    setSeenSelected(selectedId)
    const marker = markers.find((m) => m.id === selectedId)
    if (marker && view) setUserView({ lat: marker.lat, lon: marker.lon, zoom: Math.max(view.zoom, 15) })
  }

  const zoomBy = useCallback((delta: number) => {
    setUserView((current) => {
      const base = current ?? fitted
      return base ? { ...base, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, base.zoom + delta)) } : current
    })
  }, [fitted])

  // A wheel listener has to be non-passive to keep the page from scrolling along.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      zoomBy(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [zoomBy])

  const pan = useCallback((dx: number, dy: number) => {
    setUserView((current) => {
      const base = current ?? fitted
      if (!base) return current
      const c = project(base.lat, base.lon, base.zoom)
      const next = unproject(c.x - dx, c.y - dy, base.zoom)
      return { ...base, lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, next.lat)), lon: next.lon }
    })
  }, [fitted])

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return
    drag.current = { x: e.clientX, y: e.clientY, moved: false }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    pan(e.clientX - d.x, e.clientY - d.y)
    d.x = e.clientX
    d.y = e.clientY
    d.moved = true
  }
  const onPointerUp = () => { drag.current = null }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 80
    if (e.key === 'ArrowLeft') pan(step, 0)
    else if (e.key === 'ArrowRight') pan(-step, 0)
    else if (e.key === 'ArrowUp') pan(0, step)
    else if (e.key === 'ArrowDown') pan(0, -step)
    else if (e.key === '+' || e.key === '=') zoomBy(1)
    else if (e.key === '-') zoomBy(-1)
    else return
    e.preventDefault()
  }

  const tiles: Array<{ key: string; x: number; y: number; src: string }> = []
  const dots: Array<{ marker: MapMarker; x: number; y: number }> = []
  let circle: { x: number; y: number; d: number } | null = null
  if (view && size.width > 0) {
    const c = project(view.lat, view.lon, view.zoom)
    const originX = c.x - size.width / 2
    const originY = c.y - size.height / 2
    const count = 2 ** view.zoom
    for (let ty = Math.floor(originY / TILE); ty <= Math.floor((originY + size.height) / TILE); ty++) {
      if (ty < 0 || ty >= count) continue
      for (let tx = Math.floor(originX / TILE); tx <= Math.floor((originX + size.width) / TILE); tx++) {
        const wrapped = ((tx % count) + count) % count
        tiles.push({ key: `${view.zoom}/${tx}/${ty}`, x: tx * TILE - originX, y: ty * TILE - originY, src: layer.tileUrl(view.zoom, wrapped, ty) })
      }
    }
    for (const marker of markers) {
      const p = project(marker.lat, marker.lon, view.zoom)
      const x = p.x - originX
      const y = p.y - originY
      if (x < -20 || y < -20 || x > size.width + 20 || y > size.height + 20) continue
      dots.push({ marker, x, y })
      if (marker.id === selectedId && radiusM !== null) {
        const metersPerPixel = (156543.03392 * Math.cos((marker.lat * Math.PI) / 180)) / 2 ** view.zoom
        circle = { x, y, d: Math.max(8, (radiusM * 2) / metersPerPixel) }
      }
    }
  }

  return (
    <div
      ref={ref}
      className="tile-map"
      role="application"
      aria-label={t('ownTracksPlaces.mapLabel')}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    >
      {tiles.map((tile) => (
        <img key={tile.key} className="tile-map__tile" src={tile.src} alt="" draggable={false} style={{ left: tile.x, top: tile.y }} />
      ))}
      {circle && <div className="tile-map__radius" style={{ left: circle.x, top: circle.y, width: circle.d, height: circle.d }} />}
      {dots.map(({ marker, x, y }) => (
        <button
          key={marker.id}
          type="button"
          className={`tile-map__marker tile-map__marker--${marker.kind}${marker.id === selectedId ? ' tile-map__marker--selected' : ''}`}
          style={{ left: x, top: y }}
          aria-label={marker.number ? `${marker.number} ${marker.label}` : marker.label}
          title={marker.number ? `${marker.number} ${marker.label}` : marker.label}
          onClick={() => onSelect(marker.id)}
        >
          {marker.number}
        </button>
      ))}
      <div className="tile-map__zoom">
        <button type="button" aria-label={t('ownTracksPlaces.zoomIn')} onClick={() => zoomBy(1)}>+</button>
        <button type="button" aria-label={t('ownTracksPlaces.zoomOut')} onClick={() => zoomBy(-1)}>−</button>
        <button
          type="button"
          className="tile-map__layer"
          aria-label={t('ownTracksPlaces.layerSwitch')}
          title={t(LAYER_HINT[nextLayer.id])}
          onClick={() => setLayerIndex((i) => (i + 1) % MAP_LAYERS.length)}
        >
          <Layers size={16} aria-hidden="true" />
        </button>
      </div>
      <a className="tile-map__credit" href={layer.creditUrl} target="_blank" rel="noopener noreferrer">{layer.credit}</a>
    </div>
  )
}
