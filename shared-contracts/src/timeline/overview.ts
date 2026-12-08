/**
 * The overview file of a timeline: period, kilometers per means of transport, most visited places, months.
 *
 * @module timeline/overview
 */
import { sanitizeLabel, visitLabel } from './day-file.js'
import { ALL_MODES, MODE_ICON, MODE_LABEL } from './modes.js'
import type { DaySummary, TimelineEntry, TimelineMode } from './types.js'
import { toZoned } from './zone.js'

const MONTH = ['', 'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']

/** Reduces the entries of a day to what the overview needs. */
export function summarizeDay(date: string, entries: TimelineEntry[]): DaySummary {
  const byMode: Partial<Record<TimelineMode, number>> = {}
  const stays: DaySummary['stays'] = []
  let km = 0
  let places = 0
  for (const e of entries) {
    if (e.kind === 'trip') {
      const mode = e.mode ?? 'other'
      byMode[mode] = (byMode[mode] ?? 0) + (e.distanceM ?? 0) / 1000
      km += (e.distanceM ?? 0) / 1000
    } else {
      places += 1
      const stay: DaySummary['stays'][number] = {
        label: sanitizeLabel(visitLabel(e)),
        minutes: (e.endMs - e.startMs) / 60000,
      }
      if (e.point) stay.point = e.point
      stays.push(stay)
    }
  }
  return { date, km, places, byMode, stays }
}

function hours(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return h ? `${h} Std ${String(m).padStart(2, '0')} Min` : `${m} Min`
}

/** Writes the overview. `dayLink(date)` gives the link target of a day (a vault path without `.md`). */
export function renderOverview(days: DaySummary[], dayLink: (date: string) => string): string {
  const sorted = [...days].sort((a, b) => (a.date < b.date ? -1 : 1))
  if (!sorted.length) return '---\ntimeline-overview: true\n---\n\n# Timeline\n\nNoch keine Tage.\n'
  const first = sorted[0]?.date ?? ''
  const last = sorted[sorted.length - 1]?.date ?? ''
  const fmt = (d: string): string => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`
  const totalKm = sorted.reduce((s, d) => s + d.km, 0)

  const modeKm: Partial<Record<TimelineMode, number>> = {}
  for (const d of sorted) for (const m of ALL_MODES) if (d.byMode[m]) modeKm[m] = (modeKm[m] ?? 0) + (d.byMode[m] ?? 0)

  const places = new Map<string, { label: string; n: number; minutes: number }>()
  for (const d of sorted) {
    for (const s of d.stays) {
      // Unnamed places group by position (about 100 m), named ones by name.
      const key = s.label !== '📍 Ort' ? s.label : s.point ? `${s.point.lat.toFixed(3)},${s.point.lon.toFixed(3)}` : s.label
      const label = s.label !== '📍 Ort' || !s.point ? s.label : `📍 Ort bei ${s.point.lat.toFixed(3)}, ${s.point.lon.toFixed(3)}`
      const p = places.get(key) ?? { label, n: 0, minutes: 0 }
      p.n += 1
      p.minutes += s.minutes
      places.set(key, p)
    }
  }

  const months = new Map<string, { days: number; km: number }>()
  for (const d of sorted) {
    const k = d.date.slice(0, 7)
    const m = months.get(k) ?? { days: 0, km: 0 }
    m.days += 1
    m.km += d.km
    months.set(k, m)
  }

  const out: string[] = [
    '---', 'timeline-overview: true', '---', '', '# Timeline', '',
    `Zeitraum: **${fmt(first)}** bis **${fmt(last)}**  `,
    `Tage mit Daten: **${sorted.length}**  `,
    `Strecke: **${totalKm.toFixed(1)} km**`,
    '', '## Verkehrsmittel', '', '| Mittel | Strecke |', '|---|---:|',
  ]
  for (const m of ALL_MODES.filter((x) => modeKm[x])) out.push(`| ${MODE_ICON[m]} ${MODE_LABEL[m]} | ${(modeKm[m] ?? 0).toFixed(1)} km |`)
  out.push('', '## Wichtigste Orte', '', '| Ort | Besuche | Gesamtzeit |', '|---|---:|---:|')
  for (const p of [...places.values()].sort((a, b) => b.minutes - a.minutes).slice(0, 20)) {
    out.push(`| ${p.label} | ${p.n} | ${hours(p.minutes)} |`)
  }
  out.push('', '## Tage')
  let month = ''
  for (const d of sorted) {
    const k = d.date.slice(0, 7)
    if (k !== month) {
      month = k
      const m = months.get(k)
      out.push('', `### ${MONTH[Number(k.slice(5, 7))]} ${k.slice(0, 4)} · ${m?.days} Tage · ${(m?.km ?? 0).toFixed(1)} km`, '')
    }
    const wd = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'][toZoned(Date.parse(`${d.date}T12:00:00Z`)).weekday]
    out.push(`- [[${dayLink(d.date)}|${wd}, ${fmt(d.date)}]] · ${d.km.toFixed(1)} km · ${d.places} Orte`)
  }
  return `${out.join('\n')}\n`
}
