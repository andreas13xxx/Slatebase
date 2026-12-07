/**
 * EntryDialog — one dialog for the two things that need typing: changing the place of a stay and
 * adding an entry by hand. The place can be typed (name and coordinates) or picked from a search near
 * the coordinates, which asks the vault's place-name service.
 *
 * @module components/timeline/EntryDialog
 */
import { useState } from 'react'
import { MODE_ICON, MODE_LABEL, ALL_MODES } from '@slatebase/shared-contracts'
import { useTranslation, translateNow } from '../../i18n'
import { useFocusTrap } from '../../hooks/useFocusTrap'
import { extractErrorMessage } from '../../utils/error'
import { Button } from '../settings/ui'
import type { TimelineEntryInfo, TimelineModeId, TimelineNewEntryInfo, TimelinePlaceChoiceInfo, TimelinePointInfo } from '../../api'

export type EntryDialogRequest =
  | { kind: 'place'; entry: TimelineEntryInfo }
  | { kind: 'add' }

export interface EntryDialogProps {
  request: EntryDialogRequest
  /** Looks up places near a point. Rejects with the reason if no service is chosen. */
  search: (point: TimelinePointInfo, query: string) => Promise<TimelinePlaceChoiceInfo[]>
  onSavePlace: (entry: TimelineEntryInfo, name: string, point: TimelinePointInfo) => Promise<void>
  onSaveNew: (entry: TimelineNewEntryInfo) => Promise<void>
  onClose: () => void
}

/** Reads a coordinate field. Returns null if it is not a number in range. */
function readCoord(text: string, max: number): number | null {
  const n = Number(text.trim().replace(',', '.'))
  return text.trim() !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null
}

function readPoint(lat: string, lon: string): TimelinePointInfo | null {
  const a = readCoord(lat, 90)
  const b = readCoord(lon, 180)
  return a === null || b === null ? null : { lat: a, lon: b }
}

export function EntryDialog({ request, search, onSavePlace, onSaveNew, onClose }: EntryDialogProps) {
  const { t } = useTranslation()
  const isPlace = request.kind === 'place'
  const entry = request.kind === 'place' ? request.entry : null
  const containerRef = useFocusTrap<HTMLDivElement>({ isActive: true, onEscape: onClose })

  const [kind, setKind] = useState<'visit' | 'trip'>(entry?.kind ?? 'visit')
  const [name, setName] = useState(entry?.name ?? '')
  const [lat, setLat] = useState(entry?.point ? String(entry.point.lat) : '')
  const [lon, setLon] = useState(entry?.point ? String(entry.point.lon) : '')
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [endNextDay, setEndNextDay] = useState(false)
  const [mode, setMode] = useState<TimelineModeId>('car')
  const [fromLat, setFromLat] = useState('')
  const [fromLon, setFromLon] = useState('')
  const [toLat, setToLat] = useState('')
  const [toLon, setToLon] = useState('')
  const [km, setKm] = useState('')
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<TimelinePlaceChoiceInfo[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const asVisit = kind === 'visit'

  async function handleSearch() {
    const point = readPoint(lat, lon)
    if (!point) {
      setError(translateNow('timeline.pointInvalid'))
      return
    }
    setSearching(true)
    setError(null)
    try {
      setFound(await search(point, query))
    } catch (err: unknown) {
      setFound(null)
      setError(extractErrorMessage(err, translateNow('timeline.searchNeedsService')))
    } finally {
      setSearching(false)
    }
  }

  function pick(choice: TimelinePlaceChoiceInfo) {
    setName(choice.name)
    setLat(String(choice.point.lat))
    setLon(String(choice.point.lon))
  }

  async function handleSave() {
    setError(null)
    try {
      setSaving(true)
      if (entry) {
        const point = readPoint(lat, lon)
        if (!point) throw new Error(translateNow('timeline.pointInvalid'))
        await onSavePlace(entry, name, point)
      } else if (asVisit) {
        const point = readPoint(lat, lon)
        if (!point) throw new Error(translateNow('timeline.pointInvalid'))
        await onSaveNew({ kind: 'visit', startTime, endTime, endNextDay, name, point })
      } else {
        const from = readPoint(fromLat, fromLon)
        const to = readPoint(toLat, toLon)
        if (!from || !to) throw new Error(translateNow('timeline.pointInvalid'))
        const distance = km.trim() === '' ? undefined : Number(km.replace(',', '.')) * 1000
        if (distance !== undefined && (!Number.isFinite(distance) || distance < 0)) throw new Error(translateNow('timeline.pointInvalid'))
        await onSaveNew({ kind: 'trip', startTime, endTime, endNextDay, mode, from, to, ...(distance !== undefined ? { distanceM: distance } : {}) })
      }
    } catch (err: unknown) {
      setError(extractErrorMessage(err, translateNow('timeline.changeFailed')))
    } finally {
      setSaving(false)
    }
  }

  const title = isPlace ? t('timeline.placeDialogTitle') : t('timeline.addDialogTitle')
  const field = (id: string, label: string, value: string, set: (v: string) => void, extra: { type?: string; inputMode?: 'decimal' } = {}) => (
    <div className="timeline-dialog__field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={extra.type ?? 'text'} inputMode={extra.inputMode} value={value} onChange={(e) => set(e.target.value)} disabled={saving} />
    </div>
  )

  return (
    <div className="timeline-dialog-overlay">
      <div ref={containerRef} className="timeline-dialog" role="dialog" aria-modal="true" aria-labelledby="timeline-dialog-title">
        <h3 id="timeline-dialog-title">{title}</h3>

        {!isPlace && (
          <fieldset className="timeline-dialog__kind">
            <legend>{t('timeline.fieldKind')}</legend>
            <label><input type="radio" name="timeline-kind" checked={asVisit} onChange={() => setKind('visit')} /> {t('timeline.kindVisit')}</label>
            <label><input type="radio" name="timeline-kind" checked={!asVisit} onChange={() => setKind('trip')} /> {t('timeline.kindTrip')}</label>
          </fieldset>
        )}

        {!isPlace && (
          <div className="timeline-dialog__row">
            {field('timeline-start', t('timeline.fieldStart'), startTime, setStartTime, { type: 'time' })}
            {field('timeline-end', t('timeline.fieldEnd'), endTime, setEndTime, { type: 'time' })}
            <label className="timeline-dialog__check">
              <input type="checkbox" checked={endNextDay} onChange={(e) => setEndNextDay(e.target.checked)} /> {t('timeline.fieldEndNextDay')}
            </label>
          </div>
        )}

        {asVisit ? (
          <>
            {field('timeline-name', t('timeline.fieldName'), name, setName)}
            <div className="timeline-dialog__row">
              {field('timeline-lat', t('timeline.fieldLat'), lat, setLat, { inputMode: 'decimal' })}
              {field('timeline-lon', t('timeline.fieldLon'), lon, setLon, { inputMode: 'decimal' })}
            </div>
            <div className="timeline-dialog__search">
              {field('timeline-query', t('timeline.searchLabel'), query, setQuery)}
              <p className="timeline-dialog__hint">{t('timeline.searchHint')}</p>
              <Button variant="secondary" size="sm" onClick={() => void handleSearch()} disabled={searching || saving}>
                {searching ? t('timeline.searching') : t('timeline.searchButton')}
              </Button>
              {found !== null && found.length === 0 && <p role="status">{t('timeline.searchNone')}</p>}
              {found !== null && found.length > 0 && (
                <ul className="timeline-dialog__results" aria-label={t('timeline.searchResults')}>
                  {found.map((choice) => (
                    <li key={`${choice.point.lat},${choice.point.lon},${choice.label}`}>
                      <button type="button" onClick={() => pick(choice)}>{choice.label}</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="timeline-dialog__field">
              <label htmlFor="timeline-mode">{t('timeline.fieldMode')}</label>
              <select id="timeline-mode" value={mode} onChange={(e) => setMode(e.target.value as TimelineModeId)} disabled={saving}>
                {ALL_MODES.map((m) => <option key={m} value={m}>{MODE_ICON[m]} {MODE_LABEL[m]}</option>)}
              </select>
            </div>
            <div className="timeline-dialog__row">
              {field('timeline-from-lat', t('timeline.fieldFromLat'), fromLat, setFromLat, { inputMode: 'decimal' })}
              {field('timeline-from-lon', t('timeline.fieldFromLon'), fromLon, setFromLon, { inputMode: 'decimal' })}
            </div>
            <div className="timeline-dialog__row">
              {field('timeline-to-lat', t('timeline.fieldToLat'), toLat, setToLat, { inputMode: 'decimal' })}
              {field('timeline-to-lon', t('timeline.fieldToLon'), toLon, setToLon, { inputMode: 'decimal' })}
            </div>
            {field('timeline-km', t('timeline.fieldDistance'), km, setKm, { inputMode: 'decimal' })}
          </>
        )}

        {error && <p className="timeline-dialog__error" role="alert">{error}</p>}
        <div className="timeline-dialog__actions">
          <Button variant="secondary" onClick={onClose} disabled={saving}>{t('timeline.cancel')}</Button>
          <Button variant="primary" onClick={() => void handleSave()} disabled={saving || (!isPlace && (startTime === '' || endTime === ''))}>
            {t('timeline.save')}
          </Button>
        </div>
      </div>
    </div>
  )
}
