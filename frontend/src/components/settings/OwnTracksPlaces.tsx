/**
 * OwnTracksPlaces — the places OwnTracks knows by name (spot, radius, label), editable, plus the action
 * that writes every day again. Part of the OwnTracks settings; the vault owner's alone.
 *
 * @module components/settings/OwnTracksPlaces
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { translateNow, useTranslation } from '../../i18n'
import type { IApiClient, OwnTracksPlaceInfo, OwnTracksStatusInfo } from '../../api'
import { extractErrorMessage } from '../../utils/error'
import { showToast } from '../ToastNotification'
import { SettingSection, Button } from './ui'

type Draft = { name: string; lat: string; lon: string; radius: string }

const EMPTY_DRAFT: Draft = { name: '', lat: '', lon: '', radius: '50' }

function draftOf(place: OwnTracksPlaceInfo): Draft {
  return { name: place.name, lat: String(place.lat), lon: String(place.lon), radius: String(place.radius) }
}

/** The values of a draft, or `null` when one is not valid. Mirrors the server's limits. */
function parseDraft(draft: Draft): Omit<OwnTracksPlaceInfo, 'id'> | null {
  const name = draft.name.trim()
  const lat = Number(draft.lat.replace(',', '.'))
  const lon = Number(draft.lon.replace(',', '.'))
  const radius = Number(draft.radius)
  if (name === '' || name.length > 160 || draft.lat.trim() === '' || draft.lon.trim() === '') return null
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) return null
  if (!Number.isInteger(radius) || radius < 10 || radius > 2000) return null
  return { name, lat, lon, radius }
}

function mapLink(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`
}

interface Props {
  vaultId: string
  apiClient: IApiClient
  status: OwnTracksStatusInfo | null
  onRewriteStarted: () => void
}

export function OwnTracksPlaces({ vaultId, apiClient, status, onRewriteStarted }: Props) {
  const { t } = useTranslation()
  const [places, setPlaces] = useState<OwnTracksPlaceInfo[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [editingId, setEditingId] = useState<string | 'new' | null>(null)
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT)
  const [busy, setBusy] = useState(false)
  const [rewriteError, setRewriteError] = useState<string | null>(null)

  const load = useCallback(() => {
    let cancelled = false
    apiClient.getOwnTracksPlaces(vaultId)
      .then((list) => { if (!cancelled) { setPlaces(list); setError(null) } })
      .catch((err: unknown) => { if (!cancelled) setError(extractErrorMessage(err, translateNow('owntracks.placesFailed'))) })
    return () => { cancelled = true }
  }, [apiClient, vaultId])

  useEffect(() => load(), [load])

  const shown = useMemo(() => {
    if (places === null) return []
    const needle = filter.trim().toLowerCase()
    const list = needle === '' ? places : places.filter((p) => p.name.toLowerCase().includes(needle))
    return [...list].sort((a, b) => a.name.localeCompare(b.name))
  }, [places, filter])

  const parsed = parseDraft(draft)

  const handleSave = useCallback(async () => {
    const values = parseDraft(draft)
    if (!values || editingId === null) return
    setBusy(true)
    setError(null)
    try {
      if (editingId === 'new') {
        const added = await apiClient.addOwnTracksPlace(vaultId, values)
        setPlaces((current) => [...(current ?? []), added])
      } else {
        const changed = await apiClient.updateOwnTracksPlace(vaultId, editingId, values)
        setPlaces((current) => (current ?? []).map((p) => (p.id === changed.id ? changed : p)))
      }
      setEditingId(null)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('owntracks.placesSaveFailed')))
    } finally {
      setBusy(false)
    }
  }, [apiClient, vaultId, draft, editingId])

  const handleRemove = useCallback(async (place: OwnTracksPlaceInfo) => {
    setBusy(true)
    setError(null)
    try {
      await apiClient.removeOwnTracksPlace(vaultId, place.id)
      setPlaces((current) => (current ?? []).filter((p) => p.id !== place.id))
      if (editingId === place.id) setEditingId(null)
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('owntracks.placesRemoveFailed')))
    } finally {
      setBusy(false)
    }
  }, [apiClient, vaultId, editingId])

  const handleRewrite = useCallback(async () => {
    setRewriteError(null)
    try {
      const { total } = await apiClient.rewriteOwnTracksDays(vaultId)
      showToast('success', translateNow('owntracks.rewriteStarted', { n: total }))
      onRewriteStarted()
    } catch (err: unknown) {
      setRewriteError(extractErrorMessage(err, translateNow('owntracks.rewriteFailed')))
    }
  }, [apiClient, vaultId, onRewriteStarted])

  const startEdit = (place: OwnTracksPlaceInfo) => { setEditingId(place.id); setDraft(draftOf(place)) }
  const startNew = () => { setEditingId('new'); setDraft(EMPTY_DRAFT) }
  const field = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }))
  const rewrite = status?.rewrite ?? null

  return (
    <>
      <SettingSection title={t('owntracks.placesTitle')} description={t('owntracks.placesDesc')}>
        {error && <p className="st-message st-message--error" role="alert">{error}</p>}
        <div className="st-actions">
          <input
            type="search"
            className="st-input"
            aria-label={t('owntracks.placesFilter')}
            placeholder={t('owntracks.placesFilter')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <Button variant="primary" onClick={startNew} disabled={busy}>{t('owntracks.placeAdd')}</Button>
        </div>

        {editingId !== null && (
          <div className="owntracks-place-form" role="group" aria-label={editingId === 'new' ? t('owntracks.placeAdd') : t('owntracks.placeEdit')}>
            <label className="owntracks-place-form__wide">
              <span>{t('owntracks.placeName')}</span>
              <input type="text" className="st-input" maxLength={160} value={draft.name} onChange={field('name')} />
            </label>
            <label>
              <span>{t('owntracks.placeLat')}</span>
              <input type="text" inputMode="decimal" className="st-input" value={draft.lat} onChange={field('lat')} />
            </label>
            <label>
              <span>{t('owntracks.placeLon')}</span>
              <input type="text" inputMode="decimal" className="st-input" value={draft.lon} onChange={field('lon')} />
            </label>
            <label>
              <span>{t('owntracks.placeRadius')}</span>
              <input type="number" className="st-input" min={10} max={2000} value={draft.radius} onChange={field('radius')} />
            </label>
            {parsed === null && <p className="setting-row__hint owntracks-place-form__wide">{t('owntracks.placeInvalid')}</p>}
            <div className="st-actions owntracks-place-form__wide">
              <Button variant="primary" onClick={() => void handleSave()} disabled={parsed === null || busy}>{t('owntracks.placeSave')}</Button>
              <Button variant="secondary" onClick={() => setEditingId(null)} disabled={busy}>{t('owntracks.placeCancel')}</Button>
            </div>
          </div>
        )}

        {places !== null && places.length === 0 && <p className="setting-row__hint">{t('owntracks.placesNone')}</p>}
        {shown.length > 0 && (
          <div className="owntracks-places-wrap">
            <table className="owntracks-places">
              <thead>
                <tr>
                  <th>{t('owntracks.placeName')}</th>
                  <th>{t('owntracks.placeLat')}</th>
                  <th>{t('owntracks.placeLon')}</th>
                  <th>{t('owntracks.placeRadius')}</th>
                  <th><span className="owntracks-places__sr">{t('owntracks.placeActions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {shown.map((place) => (
                  <tr key={place.id}>
                    <td>{place.name}</td>
                    <td>{place.lat.toFixed(5)}</td>
                    <td>{place.lon.toFixed(5)}</td>
                    <td>{place.radius}</td>
                    <td className="owntracks-places__actions">
                      <a href={mapLink(place.lat, place.lon)} target="_blank" rel="noopener noreferrer">{t('owntracks.placeMap')}</a>
                      <Button variant="secondary" onClick={() => startEdit(place)} disabled={busy}>{t('owntracks.placeEdit')}</Button>
                      <Button variant="danger" onClick={() => void handleRemove(place)} disabled={busy}>{t('owntracks.placeRemove')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingSection>

      <SettingSection title={t('owntracks.rewriteTitle')} description={t('owntracks.rewriteDesc')}>
        {rewriteError && <p className="st-message st-message--error" role="alert">{rewriteError}</p>}
        <div role="status" aria-live="polite">
          {rewrite?.running && <p>{t('owntracks.rewriteRunning', { done: rewrite.done, total: rewrite.total })}</p>}
          {rewrite && !rewrite.running && <p>{t('owntracks.rewriteDone', { total: rewrite.total })}</p>}
        </div>
        <div className="st-actions">
          <Button variant="primary" onClick={() => void handleRewrite()} disabled={rewrite?.running === true}>{t('owntracks.rewriteStart')}</Button>
        </div>
      </SettingSection>
    </>
  )
}
