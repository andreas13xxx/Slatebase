/**
 * Place names for coordinates, from OpenStreetMap (Nominatim) or Google Places.
 *
 * Both talk to one fixed host through `guardedFetch` (allowlist re-checked on every hop, size limit,
 * timeout). Answers come from a third party and are treated as untrusted text: `formatPlace` cuts and
 * cleans them before they reach a file. Failures are told apart by what the caller should do:
 * `GeocoderAuthError` and `GeocoderQuotaError` end a run (more requests would fail the same way),
 * `GeocoderTransientError` skips one place.
 */

import type { TimelinePoint } from '@slatebase/shared-contracts'
import { sanitizeLabel } from '@slatebase/shared-contracts'
import { GuardedFetchError, guardedFetch } from '../shared/guarded-fetch.js'
import type { GuardedFetchOptions, GuardedFetchResult } from '../shared/guarded-fetch.js'
import type { TimelineGeocoder } from './types.js'

/** Hosts the geocoders may reach. */
export const NOMINATIM_HOST = 'nominatim.openstreetmap.org'
export const GOOGLE_PLACES_HOST = 'places.googleapis.com'

/** Largest answer read from a geocoder. */
const MAX_RESPONSE_BYTES = 256 * 1024

/** A place found for a point or a search. */
export interface PlaceName {
  name: string
  /** Street and city, or the formatted address. */
  address: string
  /** Lower-case country code, if known. */
  country: string
  /** Where the place is (set by searches). */
  point?: TimelinePoint
}

export interface IGeocoder {
  /** The nearest place to a point, or null if there is none. */
  reverse(point: TimelinePoint): Promise<PlaceName | null>
  /** Places near a point, nearest first (at most 10). `query` narrows them; OpenStreetMap needs one. */
  nearby(point: TimelinePoint, query?: string): Promise<PlaceName[]>
}

/** The key is wrong, missing or not allowed to use the service. */
export class GeocoderAuthError extends Error {
  public readonly code = 'GEOCODER_AUTH'

  constructor(message: string) {
    super(message)
    this.name = 'GeocoderAuthError'
  }
}

/** The service refuses more requests for now (rate or daily limit). */
export class GeocoderQuotaError extends Error {
  public readonly code = 'GEOCODER_QUOTA'

  constructor(message: string) {
    super(message)
    this.name = 'GeocoderQuotaError'
  }
}

/** One request failed (network, server error); the next may work. */
export class GeocoderTransientError extends Error {
  public readonly code = 'GEOCODER_TRANSIENT'

  constructor(message: string) {
    super(message)
    this.name = 'GeocoderTransientError'
  }
}

/** Name of a place as written into a day file: `Name (Address) [XX]`, cleaned and cut. */
export function formatPlace(p: PlaceName): string {
  const name = sanitizeLabel(p.name)
  const address = sanitizeLabel(p.address)
  let out = name || address
  if (name && address && address !== name) out += ` (${address})`
  if (p.country && p.country !== 'de') out += ` · ${p.country.toUpperCase().slice(0, 2)}`
  return sanitizeLabel(out)
}

export type GeocodeFetch = (url: string, options: GuardedFetchOptions) => Promise<GuardedFetchResult>

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

async function request(fetchFn: GeocodeFetch, url: string, options: GuardedFetchOptions): Promise<{ status: number; json: unknown }> {
  let res: GuardedFetchResult
  try {
    res = await fetchFn(url, { ...options, maxBytes: MAX_RESPONSE_BYTES, timeoutMs: options.timeoutMs ?? 15_000 })
  } catch (error: unknown) {
    const kind = error instanceof GuardedFetchError ? error.kind : 'network'
    throw new GeocoderTransientError(`Der Dienst ist nicht erreichbar (${kind})`)
  }
  if (res.status === 429) throw new GeocoderQuotaError('Der Dienst nimmt gerade keine weiteren Anfragen an (Limit erreicht).')
  if (res.status >= 500) throw new GeocoderTransientError(`Der Dienst antwortet mit Fehler ${res.status}`)
  let json: unknown = null
  if (res.body.length > 0) {
    try {
      json = JSON.parse(res.body.toString('utf-8'))
    } catch {
      throw new GeocoderTransientError('Die Antwort des Dienstes ist kein gültiges JSON')
    }
  }
  return { status: res.status, json }
}

// ─── OpenStreetMap (Nominatim) ──────────────────────────────────────────────

/** Nominatim's usage policy: at most one request per second and a User-Agent that names the application. */
export class NominatimGeocoder implements IGeocoder {
  constructor(
    private readonly userAgent: string,
    private readonly fetchFn: GeocodeFetch = guardedFetch,
  ) {}

  private options(): GuardedFetchOptions {
    return { allowedHosts: new Set([NOMINATIM_HOST]), maxBytes: MAX_RESPONSE_BYTES, userAgent: this.userAgent, accept: 'application/json' }
  }

  private toPlace(r: Record<string, unknown>): PlaceName {
    const a = isRecord(r['address']) ? r['address'] : {}
    const street = [str(a['road']), str(a['house_number'])].filter(Boolean).join(' ')
    const city = str(a['city']) || str(a['town']) || str(a['village']) || str(a['suburb'])
    const name = str(r['name']) || street || str(r['type'])
    const address = [name !== street ? street : '', city].filter(Boolean).join(', ')
    const lat = Number(r['lat'])
    const lon = Number(r['lon'])
    return {
      name,
      address,
      country: str(a['country_code']),
      ...(Number.isFinite(lat) && Number.isFinite(lon) ? { point: { lat, lon } } : {}),
    }
  }

  async reverse(point: TimelinePoint): Promise<PlaceName | null> {
    const q = new URLSearchParams({
      lat: String(point.lat), lon: String(point.lon), format: 'jsonv2', zoom: '18', addressdetails: '1', 'accept-language': 'de',
    })
    const { status, json } = await request(this.fetchFn, `https://${NOMINATIM_HOST}/reverse?${q}`, this.options())
    if (status === 403) throw new GeocoderQuotaError('OpenStreetMap hat die Anfrage abgelehnt (gesperrt oder zu viele Anfragen).')
    if (status !== 200 || !isRecord(json) || json['error'] !== undefined) return null
    const place = this.toPlace(json)
    return place.name || place.address ? place : null
  }

  async nearby(point: TimelinePoint, query?: string): Promise<PlaceName[]> {
    const text = query?.trim() ?? ''
    if (text === '') {
      const one = await this.reverse(point)
      return one ? [{ ...one, point }] : []
    }
    // About 1.5 km around the point; `bounded` keeps results inside the box.
    const d = 0.015
    const q = new URLSearchParams({
      q: text, format: 'jsonv2', addressdetails: '1', limit: '10', bounded: '1', 'accept-language': 'de',
      viewbox: `${point.lon - d},${point.lat + d},${point.lon + d},${point.lat - d}`,
    })
    const { status, json } = await request(this.fetchFn, `https://${NOMINATIM_HOST}/search?${q}`, this.options())
    if (status === 403) throw new GeocoderQuotaError('OpenStreetMap hat die Anfrage abgelehnt (gesperrt oder zu viele Anfragen).')
    if (status !== 200 || !Array.isArray(json)) return []
    return json.filter(isRecord).map((r) => this.toPlace(r)).filter((p) => p.point && (p.name || p.address))
  }
}

// ─── Google Places ──────────────────────────────────────────────────────────

/** Google Places API (New). The key travels in a header, never in the URL, so it cannot end up in an error text. */
export class GooglePlacesGeocoder implements IGeocoder {
  constructor(
    private readonly apiKey: string,
    private readonly userAgent: string,
    private readonly fetchFn: GeocodeFetch = guardedFetch,
  ) {}

  private async call(path: 'searchNearby' | 'searchText', body: unknown): Promise<PlaceName[]> {
    const { status, json } = await request(this.fetchFn, `https://${GOOGLE_PLACES_HOST}/v1/places:${path}`, {
      allowedHosts: new Set([GOOGLE_PLACES_HOST]),
      maxBytes: MAX_RESPONSE_BYTES,
      userAgent: this.userAgent,
      accept: 'application/json',
      method: 'POST',
      body: JSON.stringify(body),
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': this.apiKey,
        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.addressComponents',
      },
    })
    if (status === 401 || status === 403 || status === 400) {
      const reason = isRecord(json) && isRecord(json['error']) ? str(json['error']['message']) : ''
      throw new GeocoderAuthError(`Google lehnt die Anfrage ab (${status})${reason ? `: ${sanitizeLabel(reason).slice(0, 160)}` : ''}`)
    }
    if (status !== 200 || !isRecord(json) || !Array.isArray(json['places'])) return []
    const out: PlaceName[] = []
    for (const p of json['places']) {
      if (!isRecord(p)) continue
      const name = isRecord(p['displayName']) ? str(p['displayName']['text']) : ''
      const loc = isRecord(p['location']) ? p['location'] : {}
      const lat = Number(loc['latitude'])
      const lon = Number(loc['longitude'])
      const comps = Array.isArray(p['addressComponents']) ? p['addressComponents'] : []
      const country = comps.filter(isRecord).find((c) => Array.isArray(c['types']) && c['types'].includes('country'))
      out.push({
        name,
        address: str(p['formattedAddress']),
        country: country ? str(country['shortText']).toLowerCase() : '',
        ...(Number.isFinite(lat) && Number.isFinite(lon) ? { point: { lat, lon } } : {}),
      })
    }
    return out.filter((p) => p.name || p.address)
  }

  async reverse(point: TimelinePoint): Promise<PlaceName | null> {
    const found = await this.call('searchNearby', {
      languageCode: 'de',
      maxResultCount: 1,
      rankPreference: 'DISTANCE',
      locationRestriction: { circle: { center: { latitude: point.lat, longitude: point.lon }, radius: 30 } },
    })
    return found[0] ?? null
  }

  async nearby(point: TimelinePoint, query?: string): Promise<PlaceName[]> {
    const text = query?.trim() ?? ''
    const circle = { center: { latitude: point.lat, longitude: point.lon }, radius: 200 }
    if (text === '') {
      return this.call('searchNearby', { languageCode: 'de', maxResultCount: 10, rankPreference: 'DISTANCE', locationRestriction: { circle } })
    }
    return this.call('searchText', { languageCode: 'de', textQuery: text, maxResultCount: 10, locationBias: { circle } })
  }
}

/** Builds the geocoder a setting names, or null for `none`. */
export function createGeocoder(kind: TimelineGeocoder, apiKey: string | null, userAgent: string, fetchFn?: GeocodeFetch): IGeocoder | null {
  if (kind === 'osm') return new NominatimGeocoder(userAgent, fetchFn)
  if (kind === 'google') {
    if (!apiKey) throw new GeocoderAuthError('Für Google Places fehlt der Schlüssel.')
    return new GooglePlacesGeocoder(apiKey, userAgent, fetchFn)
  }
  return null
}
