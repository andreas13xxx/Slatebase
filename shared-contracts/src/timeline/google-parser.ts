/**
 * Reads the Google Maps timeline export (array format with `visit` / `activity` / `timelinePath`)
 * into timeline entries. Pure: no file or network access.
 *
 * @module timeline/google-parser
 */
import { modeFromGoogle } from './modes.js'
import type { ParsedGoogleTimeline, TimelineEntry, TimelinePoint, TimelineSemantic } from './types.js'
import { localOf, TIMELINE_ZONE } from './zone.js'

/** Thrown when the data is not a Google timeline export we can read. */
export class TimelineFormatError extends Error {
  readonly code = 'TIMELINE_FORMAT'

  constructor(message: string) {
    super(message)
    this.name = 'TimelineFormatError'
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** Reads `geo:50.1,8.4`. Returns null for anything else or for out-of-range numbers. */
export function parseGeo(value: unknown): TimelinePoint | null {
  if (typeof value !== 'string' || !value.startsWith('geo:')) return null
  const [a, b] = value.slice(4).split(',')
  const lat = Number(a)
  const lon = Number(b)
  if (a === undefined || b === undefined || !Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
}

function semanticOf(value: unknown): TimelineSemantic {
  if (value === 'Home') return 'home'
  if (value === 'Work') return 'work'
  return 'other'
}

function readTimes(e: Record<string, unknown>): { startMs: number; endMs: number; startText: string; endText: string } | string {
  if (typeof e['startTime'] !== 'string') return 'startTime fehlt'
  if (typeof e['endTime'] !== 'string') return 'endTime fehlt'
  const startMs = Date.parse(e['startTime'])
  const endMs = Date.parse(e['endTime'])
  if (Number.isNaN(startMs)) return `startTime ist keine Zeit: ${e['startTime'].slice(0, 40)}`
  if (Number.isNaN(endMs)) return `endTime ist keine Zeit: ${e['endTime'].slice(0, 40)}`
  if (endMs < startMs) return 'endTime liegt vor startTime'
  return { startMs, endMs, startText: e['startTime'], endText: e['endTime'] }
}

/**
 * Converts the parsed JSON of a Google export. Rows that cannot be used are collected with a reason,
 * the rest is processed.
 *
 * @throws TimelineFormatError when the data is not an array, or is the newer `semanticSegments` format.
 */
export function parseGoogleTimeline(json: unknown, zone: string = TIMELINE_ZONE): ParsedGoogleTimeline {
  if (isRecord(json) && Array.isArray(json['semanticSegments'])) {
    throw new TimelineFormatError(
      'Dieses Format (semanticSegments) wird noch nicht gelesen. Erwartet wird die Datei mit "visit" und "activity" je Zeile.',
    )
  }
  if (!Array.isArray(json)) {
    throw new TimelineFormatError('Die Datei muss eine JSON-Liste sein (Google-Export "Timeline.json").')
  }
  const entries: TimelineEntry[] = []
  const invalid: ParsedGoogleTimeline['invalid'] = []
  let ignored = 0

  json.forEach((raw: unknown, index) => {
    const row = index + 1
    if (!isRecord(raw)) {
      invalid.push({ row, reason: 'Zeile ist kein Objekt' })
      return
    }
    if (raw['timelinePath'] !== undefined && raw['visit'] === undefined && raw['activity'] === undefined) {
      ignored += 1
      return
    }
    const times = readTimes(raw)
    if (typeof times === 'string') {
      invalid.push({ row, reason: times })
      return
    }
    // Each time is read in its own offset from the export; `zone` only covers a time without one.
    const s = localOf(times.startText, times.startMs, zone)
    const base = {
      start: s.iso, end: localOf(times.endText, times.endMs, zone).iso,
      startMs: times.startMs, endMs: times.endMs, sortKey: s.time, edited: false,
    }

    const visit = raw['visit']
    if (isRecord(visit)) {
      const top = isRecord(visit['topCandidate']) ? visit['topCandidate'] : {}
      const point = parseGeo(top['placeLocation'])
      if (!point) {
        invalid.push({ row, reason: 'placeLocation fehlt oder ist ungültig' })
        return
      }
      entries.push({ kind: 'visit', ...base, point, semantic: semanticOf(top['semanticType']), name: '' })
      return
    }

    const activity = raw['activity']
    if (isRecord(activity)) {
      const top = isRecord(activity['topCandidate']) ? activity['topCandidate'] : {}
      const from = parseGeo(activity['start'])
      const to = parseGeo(activity['end'])
      if (!from || !to) {
        invalid.push({ row, reason: 'start oder end der Fahrt fehlt oder ist ungültig' })
        return
      }
      const distance = Number(activity['distanceMeters'])
      entries.push({
        kind: 'trip',
        ...base,
        from,
        to,
        mode: modeFromGoogle(typeof top['type'] === 'string' ? top['type'] : ''),
        distanceM: Number.isFinite(distance) && distance >= 0 ? distance : 0,
      })
      return
    }

    invalid.push({ row, reason: 'weder visit noch activity' })
  })

  return { entries, invalid, ignored }
}
