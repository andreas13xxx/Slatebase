/**
 * TimelineDayView — one day of the timeline as a list that can be changed: another place for a stay,
 * another means of transport for a trip, delete an entry, add one. The view keeps no data of its own:
 * every change goes to the server, which writes the day's markdown file and answers with the new state.
 * Each change names the version of the file it was made on, so a change on stale data is refused.
 *
 * @module components/timeline/TimelineDayView
 */
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FileText, MapPin, Pencil, Plus, Trash2 } from 'lucide-react'
import { ALL_MODES, MODE_ICON, MODE_LABEL } from '@slatebase/shared-contracts'
import { useTranslation, translateNow } from '../../i18n'
import { useAppContext } from '../../state'
import { extractErrorMessage } from '../../utils/error'
import { ConfirmModal } from '../ConfirmModal'
import { Button } from '../settings/ui'
import { EntryDialog } from './EntryDialog'
import type { EntryDialogRequest } from './EntryDialog'
import { dayNotePath } from './timelineTab'
import type { TimelineDayInfo, TimelineEntryInfo, TimelineModeId, TimelineNewEntryInfo, TimelinePointInfo } from '../../api'
import './timeline.css'
import { warnFailure } from '../../utils/reportFailure'

export interface TimelineDayViewProps {
  date: string
  /** Shows another day (opens or re-points its tab). */
  onNavigate: (date: string) => void
  /** Opens a vault note in a tab. */
  onOpenNote: (vaultId: string, path: string) => void
}

function isConflict(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'CONFLICT'
}

function entryLabel(e: TimelineEntryInfo): string {
  if (e.kind === 'trip') {
    const mode: TimelineModeId = e.mode ?? 'other'
    return `${MODE_ICON[mode]} ${MODE_LABEL[mode]}`
  }
  if (e.semantic === 'home') return `🏠 ${translateNow('timeline.home')}`
  if (e.semantic === 'work') return `💼 ${translateNow('timeline.work')}`
  return `📍 ${e.name !== '' ? e.name : translateNow('timeline.unnamedPlace')}`
}

function pointText(p: TimelinePointInfo): string {
  return `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`
}

function details(e: TimelineEntryInfo): string {
  if (e.kind === 'visit') return e.point ? pointText(e.point) : ''
  const km = e.distanceM !== null ? `${(e.distanceM / 1000).toFixed(1)} km` : ''
  const route = e.from && e.to ? `${pointText(e.from)} → ${pointText(e.to)}` : ''
  return [km, route].filter(Boolean).join(' · ')
}

export function TimelineDayView({ date, onNavigate, onOpenNote }: TimelineDayViewProps) {
  const { t } = useTranslation()
  const { state, apiClient } = useAppContext()
  const vaultId = state.selectedVaultId
  const canWrite = state.vaults.find((v) => v.id === vaultId)?.permission !== 'read'

  const [day, setDay] = useState<TimelineDayInfo | null>(null)
  const [days, setDays] = useState<string[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [dialog, setDialog] = useState<EntryDialogRequest | null>(null)
  const [deleting, setDeleting] = useState<TimelineEntryInfo | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!vaultId || !apiClient) return
    let cancelled = false
    Promise.all([apiClient.getTimelineDay(vaultId, date), apiClient.listTimelineDays(vaultId)])
      .then(([loaded, list]) => {
        if (cancelled) return
        setDay(loaded)
        setDays(list)
        setLoadError(null)
      })
      .catch((err: unknown) => { if (!cancelled) setLoadError(extractErrorMessage(err, translateNow('timeline.viewLoadFailed'))) })
    return () => { cancelled = true }
  }, [vaultId, apiClient, date, tick])

  /** Runs a change and shows its result. A stale day is reloaded, never overwritten. */
  const run = useCallback(async (change: (etag: string) => Promise<TimelineDayInfo>): Promise<void> => {
    if (!day) return
    setMessage(null)
    try {
      setDay(await change(day.etag))
    } catch (err: unknown) {
      if (isConflict(err)) {
        setTick((n) => n + 1)
        setMessage(translateNow('timeline.conflictReloaded'))
      } else {
        warnFailure('timeline', err)
        setMessage(extractErrorMessage(err, translateNow('timeline.changeFailed')))
      }
      throw err
    }
  }, [day])

  if (!vaultId || !apiClient) return null

  const index = days.indexOf(date)
  const prev = index > 0 ? days[index - 1] : index === -1 ? [...days].reverse().find((d) => d < date) : undefined
  const next = index >= 0 && index < days.length - 1 ? days[index + 1] : index === -1 ? days.find((d) => d > date) : undefined

  const handleMode = (entry: TimelineEntryInfo, mode: TimelineModeId) =>
    run((etag) => apiClient.patchTimelineEntry(vaultId, date, entry.key, { mode }, etag)).catch(() => undefined)

  const confirmDelete = async () => {
    const target = deleting
    setDeleting(null)
    if (!target) return
    await run((etag) => apiClient.deleteTimelineEntry(vaultId, date, target.key, etag)).catch(() => undefined)
  }

  const openNote = () => {
    void apiClient.getTimelineConfig(vaultId)
      .then((cfg) => onOpenNote(vaultId, dayNotePath(cfg.targetFolder, date)))
      .catch((err: unknown) => setMessage(extractErrorMessage(err, translateNow('timeline.changeFailed'))))
  }

  return (
    <section className="timeline-day" aria-labelledby="timeline-day-title">
      <header className="timeline-day__header">
        <h2 id="timeline-day-title">{t('timeline.viewTitle', { date })}</h2>
        <div className="timeline-day__nav">
          <Button size="sm" variant="secondary" onClick={() => prev && onNavigate(prev)} disabled={!prev} aria-label={t('timeline.prevDay')}>
            <ChevronLeft size={14} aria-hidden="true" />
          </Button>
          <label className="timeline-day__date">
            <span className="timeline-day__date-label">{t('timeline.dayLabel')}</span>
            <input type="date" value={date} onChange={(e) => e.target.value && onNavigate(e.target.value)} />
          </label>
          <Button size="sm" variant="secondary" onClick={() => next && onNavigate(next)} disabled={!next} aria-label={t('timeline.nextDay')}>
            <ChevronRight size={14} aria-hidden="true" />
          </Button>
          {day?.exists && (
            <Button size="sm" variant="secondary" onClick={openNote}>
              <FileText size={14} aria-hidden="true" /> {t('timeline.openNote')}
            </Button>
          )}
          {canWrite && (
            <Button size="sm" variant="primary" onClick={() => setDialog({ kind: 'add' })} disabled={!day}>
              <Plus size={14} aria-hidden="true" /> {t('timeline.addEntry')}
            </Button>
          )}
        </div>
      </header>

      {!canWrite && <p className="timeline-day__hint">{t('timeline.readOnlyHint')}</p>}
      {loadError && <p className="settings-error" role="alert">{loadError}</p>}
      {message && <p className="settings-error" role="alert">{message}</p>}

      {day && day.entries.length === 0 && <p className="timeline-day__empty" role="status">{t('timeline.noEntries')}</p>}

      {day && day.entries.length > 0 && (
        <div className="timeline-day__scroll">
          <table className="timeline-day__table">
            <thead>
              <tr>
                <th scope="col">{t('timeline.colTime')}</th>
                <th scope="col">{t('timeline.colWhat')}</th>
                <th scope="col">{t('timeline.colDetails')}</th>
                {canWrite && <th scope="col">{t('timeline.colActions')}</th>}
              </tr>
            </thead>
            <tbody>
              {day.entries.map((e) => {
                const label = entryLabel(e)
                return (
                  <tr key={e.key}>
                    <td>{e.startTime}–{e.endTime}{e.endNextDay ? ` (${t('timeline.nextDayEnd')})` : ''}</td>
                    <td>
                      {label}
                      {e.edited && <span className="timeline-day__edited" title={t('timeline.edited')} aria-label={t('timeline.edited')}> ✎</span>}
                    </td>
                    <td>{details(e)}</td>
                    {canWrite && (
                      <td className="timeline-day__actions">
                        {e.kind === 'visit' && e.semantic === 'other' && (
                          <Button size="sm" variant="secondary" aria-label={t('timeline.changePlaceFor', { what: label })} onClick={() => setDialog({ kind: 'place', entry: e })}>
                            <MapPin size={14} aria-hidden="true" /> <Pencil size={12} aria-hidden="true" /> {t('timeline.changePlace')}
                          </Button>
                        )}
                        {e.kind === 'trip' && (
                          <select
                            aria-label={t('timeline.modeFor', { what: label })}
                            value={e.mode ?? 'other'}
                            onChange={(ev) => void handleMode(e, ev.target.value as TimelineModeId)}
                          >
                            {ALL_MODES.map((m) => <option key={m} value={m}>{MODE_ICON[m]} {MODE_LABEL[m]}</option>)}
                          </select>
                        )}
                        <Button size="sm" variant="danger" aria-label={t('timeline.deleteEntryFor', { what: label })} onClick={() => setDeleting(e)}>
                          <Trash2 size={14} aria-hidden="true" /> {t('timeline.deleteEntry')}
                        </Button>
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialog && (
        <EntryDialog
          request={dialog}
          search={(point, query) => apiClient.searchTimelinePlaces(vaultId, point, query)}
          onClose={() => setDialog(null)}
          onSavePlace={async (entry, name, point) => {
            await run((etag) => apiClient.patchTimelineEntry(vaultId, date, entry.key, { name, point }, etag))
            setDialog(null)
          }}
          onSaveNew={async (entry: TimelineNewEntryInfo) => {
            await run((etag) => apiClient.addTimelineEntry(vaultId, date, entry, etag))
            setDialog(null)
          }}
        />
      )}

      <ConfirmModal
        open={deleting !== null}
        title={t('timeline.confirmDeleteTitle')}
        message={t('timeline.confirmDeleteMessage', { what: deleting ? entryLabel(deleting) : '' })}
        confirmLabel={t('timeline.deleteEntry')}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </section>
  )
}
