/**
 * Reads the Google Maps timeline export (array format with `visit` / `activity` / `timelinePath`)
 * into timeline entries. Pure: no file or network access.
 *
 * @module timeline/google-parser
 */
import { modeFromGoogle } from './modes.js'
import type { ParsedGoogleTimeline, TimelineEntry, TimelinePoint, TimelineSemantic } from './types.js'
import { localOf, offsetOf, toOffset, TIMELINE_ZONE } from './zone.js'
import type { ZonedParts } from './zone.js'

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
  // Old export: `Home`/`Work`. New export: `HOME`, `INFERRED_HOME`, `WORK`, `INFERRED_WORK`.
  const v = typeof value === 'string' ? value.toUpperCase().replace(/^INFERRED_/, '') : ''
  if (v === 'HOME') return 'home'
  if (v === 'WORK') return 'work'
  return 'other'
}

/** Reads `50.1°, 8.4°` (semanticSegments) into a point. Null for anything else or out-of-range numbers. */
export function parseLatLng(value: unknown): TimelinePoint | null {
  if (typeof value !== 'string' || value.length > 100) return null
  const parts = value.split(',')
  if (parts.length !== 2) return null
  // Plain split instead of a regex: the input is foreign and a regex here was flagged as ReDoS-prone.
  const [lat, lon] = parts.map((p) => {
    const t = p.replace('°', '').trim()
    return t === '' ? Number.NaN : Number(t)
  }) as [number, number]
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat, lon }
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
 * @throws TimelineFormatError when the data is neither the array format nor an object with `semanticSegments`.
 */
export function parseGoogleTimeline(json: unknown, zone: string = TIMELINE_ZONE): ParsedGoogleTimeline {
  if (isRecord(json) && json['semanticSegments'] !== undefined) return parseSemanticSegments(json, zone)
  if (!Array.isArray(json)) {
    // Foreign key names: at most 8, each cut and quoted, so the message stays short and free of control characters.
    const keys = isRecord(json) ? Object.keys(json).slice(0, 8).map((k) => JSON.stringify(k.slice(0, 40))).join(', ') : typeof json
    throw new TimelineFormatError(
      `Unbekanntes Format: erwartet wird eine JSON-Liste mit "visit"/"activity" oder ein Objekt mit "semanticSegments" (Google-Export "Timeline.json"). Gefunden: ${keys || 'leeres Objekt'}.`,
    )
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

/** Local parts of a segment time: the offset in the text wins, then the segment's offset minutes, then `zone`. */
function localOfSegment(text: string, ms: number, minutes: unknown, zone: string): ZonedParts {
  if (offsetOf(text) === null && typeof minutes === 'number' && Number.isFinite(minutes) && Math.abs(minutes) <= 18 * 60) {
    return toOffset(ms, minutes)
  }
  return localOf(text, ms, zone)
}

/**
 * Reads the on-device export (`{ "semanticSegments": [...] }`): visits and activities with ISO times,
 * coordinates as `"lat°, lng°"`. Produces the same entries as the array format, so one stay exported
 * in both formats gets the same local day and key.
 */
function parseSemanticSegments(json: Record<string, unknown>, zone: string): ParsedGoogleTimeline {
  const segments = json['semanticSegments']
  if (!Array.isArray(segments)) {
    throw new TimelineFormatError('"semanticSegments" muss eine Liste sein.')
  }
  const entries: TimelineEntry[] = []
  const invalid: ParsedGoogleTimeline['invalid'] = []
  let ignored = 0

  segments.forEach((raw: unknown, index) => {
    const row = index + 1
    if (!isRecord(raw)) {
      invalid.push({ row, reason: 'Eintrag ist kein Objekt' })
      return
    }
    if (raw['visit'] === undefined && raw['activity'] === undefined) {
      // Path-only and memory segments carry no stay or trip.
      if (raw['timelinePath'] !== undefined || raw['timelineMemory'] !== undefined) ignored += 1
      else invalid.push({ row, reason: 'weder visit noch activity' })
      return
    }
    const times = readTimes(raw)
    if (typeof times === 'string') {
      invalid.push({ row, reason: times })
      return
    }
    const s = localOfSegment(times.startText, times.startMs, raw['startTimeTimezoneUtcOffsetMinutes'], zone)
    const e = localOfSegment(times.endText, times.endMs, raw['endTimeTimezoneUtcOffsetMinutes'], zone)
    const base = { start: s.iso, end: e.iso, startMs: times.startMs, endMs: times.endMs, sortKey: s.time, edited: false }

    const visit = raw['visit']
    if (isRecord(visit)) {
      const top = isRecord(visit['topCandidate']) ? visit['topCandidate'] : {}
      const loc = isRecord(top['placeLocation']) ? top['placeLocation'] : {}
      const point = parseLatLng(loc['latLng'])
      if (!point) {
        invalid.push({ row, reason: 'placeLocation.latLng fehlt oder ist ungültig' })
        return
      }
      entries.push({ kind: 'visit', ...base, point, semantic: semanticOf(top['semanticType']), name: '' })
      return
    }

    const activity = raw['activity']
    if (isRecord(activity)) {
      const top = isRecord(activity['topCandidate']) ? activity['topCandidate'] : {}
      const from = parseLatLng(isRecord(activity['start']) ? activity['start']['latLng'] : undefined)
      const to = parseLatLng(isRecord(activity['end']) ? activity['end']['latLng'] : undefined)
      if (!from || !to) {
        invalid.push({ row, reason: 'start.latLng oder end.latLng der Fahrt fehlt oder ist ungültig' })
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

    invalid.push({ row, reason: 'visit oder activity ist kein Objekt' })
  })

  return { entries, invalid, ignored }
}
