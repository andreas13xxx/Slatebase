/**
 * OwnTracksPlacesView — the tab with all places OwnTracks knows: a list (known places and spots that only
 * have coordinates so far), a map with all of them, and an editor with a name lookup. Saving a place
 * makes the server write every day and overview again that has a stay there.
 *
 * @module components/owntracks/OwnTracksPlacesView
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import { useAppContext } from '../../state'
import type { OwnTracksPlaceInfo, OwnTracksSpotInfo, OwnTracksStatusInfo, OwnTracksSuggestionInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { Button } from '../settings/ui'
import { TileMap } from './TileMap'
import { parseDraft } from './placeDraft'
import type { Draft } from './placeDraft'
import type { MapMarker } from './TileMap'
import './OwnTracksPlacesView.css'

const DEFAULT_RADIUS = '50'

/** A row of the list: a known place, or a spot that has no place yet. */
type Row = { key: string; place: OwnTracksPlaceInfo; spot?: undefined } | { key: string; spot: OwnTracksSpotInfo; place?: undefined }

function placeDraft(place: OwnTracksPlaceInfo): Draft {
  // Opening a place to edit it and saving it counts as checking it.
  return { name: place.name, lat: String(place.lat), lon: String(place.lon), radius: String(place.radius), confirmed: true }
}

function spotDraft(spot: OwnTracksSpotInfo): Draft {
  return { name: spot.name ?? '', lat: spot.lat.toFixed(5), lon: spot.lon.toFixed(5), radius: DEFAULT_RADIUS, confirmed: true }
}

/** The marker kind of a row; the dot in the list has the colour of the marker on the map. */
function kindOf(row: Row): MapMarker['kind'] {
  if (!row.place) return 'spot'
  return row.place.confirmed ? 'place' : 'unconfirmed'
}

function coordinates(lat: number, lon: number): string {
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`
}

function hours(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function OwnTracksPlacesView() {
  const { t } = useTranslation()
  const { state, apiClient } = useAppContext()
  const vaultId = state.selectedVaultId
  const [places, setPlaces] = useState<OwnTracksPlaceInfo[] | null>(null)
  const [spots, setSpots] = useState<OwnTracksSpotInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  /** What the editor edits: the key of a row, or `new` for a place typed from scratch. */
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft>({ name: '', lat: '', lon: '', radius: DEFAULT_RADIUS, confirmed: true })
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [suggestions, setSuggestions] = useState<OwnTracksSuggestionInfo[] | null>(null)
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [status, setStatus] = useState<OwnTracksStatusInfo | null>(null)

  const load = useCallback(() => {
    if (!vaultId || !apiClient) return () => {}
    let cancelled = false
    apiClient.getOwnTracksPlaces(vaultId)
      .then((list) => { if (!cancelled) { setPlaces(list); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('ownTracksPlaces.loadFailed'))) })
    apiClient.getOwnTracksSpots(vaultId)
      .then((list) => { if (!cancelled) setSpots(list) })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('ownTracksPlaces.spotsFailed'))) })
    return () => { cancelled = true }
  }, [vaultId, apiClient])

  useEffect(() => load(), [load])

  /** While the server writes the days again, its progress is read every two seconds. */
  const pollStatus = useCallback(() => {
    if (!vaultId || !apiClient) return
    const tick = () => {
      apiClient.getOwnTracksStatus(vaultId)
        .then((loaded) => {
          setStatus(loaded)
          if (loaded.rewrite?.running) window.setTimeout(tick, 2000)
        })
        .catch((err: unknown) => setError(extractErrorMessage(err, translateNow('owntracks.statusFailed'))))
    }
    tick()
  }, [vaultId, apiClient])

  /** Every row in list order, unfiltered: the number of a row stays the same while the filter changes. */
  const ordered = useMemo<Row[]>(() => {
    const list: Row[] = []
    for (const place of places ?? []) list.push({ key: `p:${place.id}`, place })
    for (const spot of spots ?? []) list.push({ key: `s:${spot.lat.toFixed(5)},${spot.lon.toFixed(5)}`, spot })
    // Named places first, by name; spots below, longest stay first (the server sorts them so).
    return [...list.filter((r) => r.place).sort((a, b) => (a.place?.name ?? '').localeCompare(b.place?.name ?? '')), ...list.filter((r) => r.spot)]
  }, [places, spots])

  /** The number a row carries in the list and on its map marker. */
  const numbers = useMemo(() => new Map(ordered.map((row, i) => [row.key, i + 1])), [ordered])

  const rows = useMemo<Row[]>(() => {
    const needle = filter.trim().toLowerCase()
    const text = (row: Row) => (row.place ? row.place.name : `${row.spot.name ?? ''} ${coordinates(row.spot.lat, row.spot.lon)}`).toLowerCase()
    return needle === '' ? ordered : ordered.filter((row) => text(row).includes(needle))
  }, [ordered, filter])

  const markers = useMemo<MapMarker[]>(
    () => ordered.map((row) => row.place
      ? { id: row.key, lat: row.place.lat, lon: row.place.lon, label: row.place.name, kind: row.place.confirmed ? 'place' : 'unconfirmed', number: numbers.get(row.key) ?? 0 }
      : { id: row.key, lat: row.spot.lat, lon: row.spot.lon, label: row.spot.name ?? coordinates(row.spot.lat, row.spot.lon), kind: 'spot', number: numbers.get(row.key) ?? 0 }),
    [ordered, numbers],
  )

  const selectedRow = rows.find((r) => r.key === selected) ?? null
  const radiusM = selectedRow?.place ? selectedRow.place.radius : editing === selected && editing !== null ? (parseDraft(draft)?.radius ?? null) : null

  const startEdit = (row: Row) => {
    setSelected(row.key)
    setEditing(row.key)
    setDraft(row.place ? placeDraft(row.place) : spotDraft(row.spot))
    setSuggestions(null)
    setLookupError(null)
    setQuery('')
  }
  const startNew = () => {
    setEditing('new')
    setSelected(null)
    setDraft({ name: '', lat: '', lon: '', radius: DEFAULT_RADIUS, confirmed: true })
    setSuggestions(null)
    setLookupError(null)
    setQuery('')
  }
  const field = (key: Exclude<keyof Draft, 'confirmed'>) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }))

  const parsed = parseDraft(draft)
  const draftSpot = (() => {
    const lat = Number(draft.lat.replace(',', '.'))
    const lon = Number(draft.lon.replace(',', '.'))
    return draft.lat.trim() !== '' && draft.lon.trim() !== '' && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null
  })()

  const handleLookup = useCallback(async () => {
    if (!vaultId || !apiClient || !draftSpot) return
    setLookupBusy(true)
    setLookupError(null)
    try {
      const text = query.trim()
      setSuggestions(text === ''
        ? await apiClient.lookupOwnTracksPlaces(vaultId, draftSpot.lat, draftSpot.lon)
        : await apiClient.lookupOwnTracksPlaces(vaultId, draftSpot.lat, draftSpot.lon, text))
    } catch (err: unknown) {
      setSuggestions(null)
      setLookupError(extractErrorMessage(err, translateNow('ownTracksPlaces.lookupFailed')))
    } finally {
      setLookupBusy(false)
    }
  }, [vaultId, apiClient, draftSpot, query])

  const handleSave = useCallback(async () => {
    const values = parseDraft(draft)
    if (!values || !vaultId || !apiClient || editing === null) return
    setBusy(true)
    setError(null)
    try {
      const row = rows.find((r) => r.key === editing)
      if (row?.place) await apiClient.updateOwnTracksPlace(vaultId, row.place.id, values)
      else await apiClient.addOwnTracksPlace(vaultId, values)
      showToast('success', translateNow('ownTracksPlaces.saved'))
      setEditing(null)
      setSelected(null)
      load()
      pollStatus()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('ownTracksPlaces.saveFailed')))
    } finally {
      setBusy(false)
    }
  }, [draft, vaultId, apiClient, editing, rows, load, pollStatus])

  const handleRemove = useCallback(async (place: OwnTracksPlaceInfo) => {
    if (!vaultId || !apiClient) return
    setBusy(true)
    setError(null)
    try {
      await apiClient.removeOwnTracksPlace(vaultId, place.id)
      setEditing(null)
      setSelected(null)
      load()
      pollStatus()
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('ownTracksPlaces.removeFailed')))
    } finally {
      setBusy(false)
    }
  }, [vaultId, apiClient, load, pollStatus])

  if (!vaultId) return null
  const rewrite = status?.rewrite ?? null
  const editingRow = rows.find((r) => r.key === editing) ?? null

  return (
    <div className="ot-places">
      <div className="ot-places__list-pane">
        <header className="ot-places__head">
          <h2>{t('ownTracksPlaces.title')}</h2>
          <p className="ot-places__hint">{t('ownTracksPlaces.hint')}</p>
        </header>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        <div className="ot-places__bar">
          <input type="search" className="st-input" aria-label={t('ownTracksPlaces.filter')} placeholder={t('ownTracksPlaces.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <Button variant="primary" onClick={startNew} disabled={busy}>{t('ownTracksPlaces.add')}</Button>
        </div>
        <div role="status" aria-live="polite" className="ot-places__status">
          {rewrite?.running && <span>{t('owntracks.rewriteRunning', { done: rewrite.done, total: rewrite.total })}</span>}
          {rewrite && !rewrite.running && <span>{t('ownTracksPlaces.rewriteDone', { total: rewrite.total })}</span>}
        </div>

        {editing !== null && (
          <div className="ot-places__form" role="group" aria-label={editingRow?.place ? t('ownTracksPlaces.edit') : t('ownTracksPlaces.add')}>
            <label className="ot-places__wide">
              <span>{t('ownTracksPlaces.name')}</span>
              <input type="text" className="st-input" maxLength={160} value={draft.name} onChange={field('name')} />
            </label>
            <label>
              <span>{t('ownTracksPlaces.lat')}</span>
              <input type="text" inputMode="decimal" className="st-input" value={draft.lat} onChange={field('lat')} />
            </label>
            <label>
              <span>{t('ownTracksPlaces.lon')}</span>
              <input type="text" inputMode="decimal" className="st-input" value={draft.lon} onChange={field('lon')} />
            </label>
            <label>
              <span>{t('ownTracksPlaces.radius')}</span>
              <input type="number" className="st-input" min={10} max={2000} value={draft.radius} onChange={field('radius')} />
            </label>

            <label className="ot-places__wide ot-places__check">
              <input type="checkbox" checked={draft.confirmed} onChange={(e) => setDraft((d) => ({ ...d, confirmed: e.target.checked }))} />
              <span>{t('ownTracksPlaces.confirmed')}</span>
            </label>

            <div className="ot-places__wide ot-places__lookup">
              <label>
                <span>{t('ownTracksPlaces.lookupQuery')}</span>
                <input type="text" className="st-input" maxLength={120} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void handleLookup() } }} />
              </label>
              <Button variant="secondary" onClick={() => void handleLookup()} disabled={!draftSpot || lookupBusy}>
                {lookupBusy ? t('ownTracksPlaces.lookupBusy') : t('ownTracksPlaces.lookup')}
              </Button>
            </div>
            {lookupError && <p className="st-message st-message--error ot-places__wide" role="alert">{lookupError}</p>}
            {suggestions !== null && (
              <div className="ot-places__wide" role="status" aria-live="polite">
                {suggestions.length === 0 && <p className="ot-places__hint">{t('ownTracksPlaces.noSuggestions')}</p>}
                {suggestions.length > 0 && (
                  <ul className="ot-places__suggestions" aria-label={t('ownTracksPlaces.suggestions')}>
                    {suggestions.map((s, i) => (
                      <li key={`${i}-${s.name}`}>
                        <button type="button" className="ot-places__suggestion" onClick={() => setDraft((d) => ({ ...d, name: s.name }))}>{s.name}</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {parsed === null && <p className="ot-places__hint ot-places__wide">{t('ownTracksPlaces.invalid')}</p>}
            <p className="ot-places__hint ot-places__wide">{t('ownTracksPlaces.saveNote')}</p>
            <div className="st-actions ot-places__wide">
              <Button variant="primary" onClick={() => void handleSave()} disabled={parsed === null || busy}>{t('ownTracksPlaces.save')}</Button>
              <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy}>{t('ownTracksPlaces.cancel')}</Button>
              {editingRow?.place && <Button variant="danger" onClick={() => void handleRemove(editingRow.place)} disabled={busy}>{t('ownTracksPlaces.remove')}</Button>}
            </div>
          </div>
        )}

        {places !== null && spots !== null && rows.length === 0 && <p className="ot-places__hint">{t('ownTracksPlaces.none')}</p>}
        <ul className="ot-places__list" aria-label={t('ownTracksPlaces.title')}>
          {rows.map((row) => (
            <li key={row.key} className={`ot-places__row${row.key === selected ? ' ot-places__row--selected' : ''}`}>
              <button type="button" className="ot-places__pick" onClick={() => setSelected(row.key)}>
                <span className="ot-places__row-name">
                  <span className={`ot-places__dot ot-places__dot--${kindOf(row)}`} aria-hidden="true">{numbers.get(row.key)}</span>
                  {row.place ? row.place.name : (row.spot.name ?? t('ownTracksPlaces.unnamed'))}
                  {row.place && <span className={`ot-places__badge${row.place.confirmed ? ' ot-places__badge--ok' : ''}`}>{row.place.confirmed ? t('ownTracksPlaces.confirmed') : t('ownTracksPlaces.unconfirmed')}</span>}
                </span>
                <span className="ot-places__row-meta">
                  {row.place
                    ? `${coordinates(row.place.lat, row.place.lon)} · ${row.place.radius} m`
                    : `${coordinates(row.spot.lat, row.spot.lon)} · ${t('ownTracksPlaces.visits', { n: row.spot.visits })} · ${hours(row.spot.ms)}`}
                </span>
              </button>
              <Button variant="secondary" onClick={() => startEdit(row)} disabled={busy}>{t('ownTracksPlaces.edit')}</Button>
            </li>
          ))}
        </ul>
      </div>
      <div className="ot-places__map-pane">
        <TileMap markers={markers} selectedId={selected} radiusM={radiusM} onSelect={setSelected} />
      </div>
    </div>
  )
}
