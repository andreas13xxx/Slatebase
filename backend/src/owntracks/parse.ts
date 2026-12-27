/**
 * Parsing of OwnTracks HTTP messages — pure, no file access.
 *
 * OwnTracks posts one JSON object per request. Slatebase uses `location` (a position) and `transition`
 * (the phone entered or left a region it knows by name). Everything else is ignored without an error,
 * because the app also sends types Slatebase has no use for and a 4xx would make it retry them.
 */

import type { OwnTracksPoint, ParsedMessage } from './types.js'

/** Latest accepted `tst`, relative to now: a phone with a wrong clock must not file points into next year. */
const MAX_FUTURE_SECONDS = 24 * 60 * 60
/** Earliest accepted `tst` (2000-01-01). Rejects a device that sends `0`. */
const MIN_TST = 946_684_800
const MAX_REGIONS = 5
/** Longer than the geocoder's names (120), so a looked-up place is never cut. */
const MAX_TEXT = 160

export interface ParseOptions {
  /** Current time in epoch ms. */
  nowMs: number
  /** Worst accuracy (m) that is still accepted. */
  maxAccuracyM: number
}

/**
 * Makes text safe for a Markdown table cell and a list line: no control characters, no `|`, no HTML comment
 * marks, no line breaks. Longer than {@link MAX_TEXT} is cut.
 */
export function cleanText(text: string, max: number = MAX_TEXT): string {
  // Control characters become spaces; `<` and `>` are dropped, so no HTML comment mark can be formed.
  const spaced = Array.from(text, (ch) => {
    const code = ch.charCodeAt(0)
    return code <= 0x1f || code === 0x7f ? ' ' : ch
  }).join('')
  return spaced
    .replace(/\|/g, '/')
    .replace(/[<>`[\]]/g, '')
    .replace(/!?-{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
}

/** A device name from the HTTP user name or the app's tracker id; never empty. */
export function cleanDevice(...candidates: Array<string | undefined>): string {
  for (const candidate of candidates) {
    const clean = candidate === undefined ? '' : cleanText(candidate, 40)
    if (clean !== '') return clean
  }
  return 'gerät'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Reads one request body.
 *
 * @param raw - The parsed JSON of the request.
 * @param device - The device name taken from the request (HTTP user name), if any.
 */
export function parseMessage(raw: unknown, device: string | undefined, options: ParseOptions): ParsedMessage {
  if (!isRecord(raw)) return { kind: 'rejected', reason: 'invalid' }
  const type = raw['_type']
  if (type !== 'location' && type !== 'transition') return { kind: 'ignored' }

  const lat = finiteNumber(raw['lat'])
  const lon = finiteNumber(raw['lon'])
  // A transition may come without a position (the phone had none yet); there is nothing to store then.
  if (type === 'transition' && (lat === null || lon === null)) return { kind: 'ignored' }
  if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return { kind: 'rejected', reason: 'invalid' }
  }

  const tst = finiteNumber(raw['tst'])
  if (tst === null || tst < MIN_TST) return { kind: 'rejected', reason: 'invalid' }
  if (tst * 1000 > options.nowMs + MAX_FUTURE_SECONDS * 1000) return { kind: 'rejected', reason: 'future' }

  const acc = finiteNumber(raw['acc'])
  if (acc !== null && acc > options.maxAccuracyM) return { kind: 'rejected', reason: 'accuracy' }

  const regions: string[] = []
  if (type === 'location' && Array.isArray(raw['inregions'])) {
    for (const entry of raw['inregions']) {
      if (typeof entry !== 'string') continue
      const clean = cleanText(entry)
      if (clean !== '') regions.push(clean)
      if (regions.length >= MAX_REGIONS) break
    }
  }
  // Entering a region is the one moment the app names the place itself.
  if (type === 'transition' && raw['event'] === 'enter' && typeof raw['desc'] === 'string') {
    const clean = cleanText(raw['desc'])
    if (clean !== '') regions.push(clean)
  }

  const point: OwnTracksPoint = {
    tst: Math.floor(tst),
    lat,
    lon,
    device: cleanDevice(device, typeof raw['tid'] === 'string' ? raw['tid'] : undefined),
  }
  if (acc !== null && acc >= 0) point.acc = acc
  if (regions.length > 0) point.regions = regions
  return { kind: 'point', point }
}
