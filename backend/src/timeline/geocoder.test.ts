import { describe, it, expect } from 'vitest'
import { GuardedFetchError } from '../shared/guarded-fetch.js'
import type { GuardedFetchOptions, GuardedFetchResult } from '../shared/guarded-fetch.js'
import {
  GeocoderAuthError, GeocoderQuotaError, GeocoderTransientError, GooglePlacesGeocoder, NominatimGeocoder,
  createGeocoder, formatPlace,
} from './geocoder.js'

interface Call { url: string; options: GuardedFetchOptions }

function fakeFetch(status: number, body: unknown, calls: Call[] = []) {
  return async (url: string, options: GuardedFetchOptions): Promise<GuardedFetchResult> => {
    calls.push({ url, options })
    return {
      status,
      headers: new Headers(),
      body: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
      finalUrl: url,
    }
  }
}

const P = { lat: 50.1, lon: 8.6 }

describe('formatPlace', () => {
  it('writes name, address and a foreign country', () => {
    expect(formatPlace({ name: 'Gallus Theater', address: 'Kleyerstraße 15, Frankfurt', country: 'de' })).toBe('Gallus Theater (Kleyerstraße 15, Frankfurt)')
    expect(formatPlace({ name: 'Bar', address: 'Carrer 1, Barcelona', country: 'es' })).toBe('Bar (Carrer 1, Barcelona) · ES')
  })
  it('falls back to the address and cleans text from a foreign source', () => {
    expect(formatPlace({ name: '', address: 'Weg 3, Ort', country: '' })).toBe('Weg 3, Ort')
    expect(formatPlace({ name: 'A|B <!--x--> [y]', address: '', country: '' })).toBe('A B !--x-- (y)')
    expect(formatPlace({ name: 'x'.repeat(500), address: '', country: '' })).toHaveLength(120)
  })
})

describe('NominatimGeocoder', () => {
  it('asks the fixed host with the user agent and reads the answer', async () => {
    const calls: Call[] = []
    const g = new NominatimGeocoder('Slatebase/1.0', fakeFetch(200, {
      name: 'Rosen Apotheke', type: 'pharmacy', lat: '50.1', lon: '8.6',
      address: { road: 'Untertorstraße', house_number: '13', town: 'Hattersheim', country_code: 'de' },
    }, calls))
    const place = await g.reverse(P)
    expect(place).toMatchObject({ name: 'Rosen Apotheke', address: 'Untertorstraße 13, Hattersheim', country: 'de' })
    expect(calls[0]?.url).toContain('https://nominatim.openstreetmap.org/reverse?')
    expect(calls[0]?.url).toContain('lat=50.1')
    expect(calls[0]?.options.userAgent).toBe('Slatebase/1.0')
    expect([...(calls[0]?.options.allowedHosts ?? [])]).toEqual(['nominatim.openstreetmap.org'])
    expect(calls[0]?.options.headers).toBeUndefined()
  })

  it('answers null where there is nothing', async () => {
    expect(await new NominatimGeocoder('x', fakeFetch(200, { error: 'Unable to geocode' })).reverse(P)).toBeNull()
    expect(await new NominatimGeocoder('x', fakeFetch(404, '')).reverse(P)).toBeNull()
  })

  it('tells a limit from a failure of one request', async () => {
    await expect(new NominatimGeocoder('x', fakeFetch(429, '')).reverse(P)).rejects.toBeInstanceOf(GeocoderQuotaError)
    await expect(new NominatimGeocoder('x', fakeFetch(403, '')).reverse(P)).rejects.toBeInstanceOf(GeocoderQuotaError)
    await expect(new NominatimGeocoder('x', fakeFetch(503, '')).reverse(P)).rejects.toBeInstanceOf(GeocoderTransientError)
    await expect(new NominatimGeocoder('x', fakeFetch(200, '<html>')).reverse(P)).rejects.toBeInstanceOf(GeocoderTransientError)
    const down = async (): Promise<GuardedFetchResult> => { throw new GuardedFetchError('timeout', 'u') }
    await expect(new NominatimGeocoder('x', down).reverse(P)).rejects.toBeInstanceOf(GeocoderTransientError)
  })

  it('searches near a point inside a box when a query is given', async () => {
    const calls: Call[] = []
    const g = new NominatimGeocoder('x', fakeFetch(200, [
      { name: 'Café', lat: '50.101', lon: '8.601', address: { road: 'Weg', city: 'Frankfurt', country_code: 'de' } },
      { lat: 'x', lon: 'y', name: 'ohne Punkt' },
    ], calls))
    const found = await g.nearby(P, ' Café ')
    expect(found).toHaveLength(1)
    expect(found[0]?.point).toEqual({ lat: 50.101, lon: 8.601 })
    expect(calls[0]?.url).toContain('/search?')
    expect(calls[0]?.url).toContain('bounded=1')
    expect(calls[0]?.url).toContain('q=Caf')
  })

  it('without a query it gives the nearest place', async () => {
    const g = new NominatimGeocoder('x', fakeFetch(200, { name: 'Hier', address: {} }))
    expect(await g.nearby(P)).toEqual([{ name: 'Hier', address: '', country: '', point: P }])
  })
})

describe('GooglePlacesGeocoder', () => {
  const answer = { places: [{ displayName: { text: 'Hotel X' }, formattedAddress: 'Weserstr. 43, Frankfurt', location: { latitude: 50.1, longitude: 8.6 }, addressComponents: [{ types: ['country'], shortText: 'DE' }] }] }

  it('sends the key in a header, never in the URL, and reads the answer', async () => {
    const calls: Call[] = []
    const g = new GooglePlacesGeocoder('SECRET-KEY', 'Slatebase/1.0', fakeFetch(200, answer, calls))
    expect(await g.reverse(P)).toEqual({ name: 'Hotel X', address: 'Weserstr. 43, Frankfurt', country: 'de', point: P })
    const call = calls[0]
    expect(call?.url).toBe('https://places.googleapis.com/v1/places:searchNearby')
    expect(call?.url).not.toContain('SECRET')
    expect(call?.options.method).toBe('POST')
    expect(call?.options.headers?.['X-Goog-Api-Key']).toBe('SECRET-KEY')
    expect(JSON.parse(call?.options.body ?? '{}')).toMatchObject({ maxResultCount: 1, rankPreference: 'DISTANCE' })
  })

  it('an auth failure never carries the key', async () => {
    const g = new GooglePlacesGeocoder('SECRET-KEY', 'x', fakeFetch(403, { error: { message: 'API key not valid' } }))
    const error = await g.reverse(P).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GeocoderAuthError)
    expect((error as Error).message).toContain('403')
    expect((error as Error).message).not.toContain('SECRET')
  })

  it('maps a quota answer and an empty answer', async () => {
    await expect(new GooglePlacesGeocoder('k', 'x', fakeFetch(429, '')).reverse(P)).rejects.toBeInstanceOf(GeocoderQuotaError)
    expect(await new GooglePlacesGeocoder('k', 'x', fakeFetch(200, {})).reverse(P)).toBeNull()
  })

  it('uses a text search with a bias when a query is given', async () => {
    const calls: Call[] = []
    await new GooglePlacesGeocoder('k', 'x', fakeFetch(200, answer, calls)).nearby(P, 'Hotel')
    expect(calls[0]?.url).toContain('places:searchText')
    expect(JSON.parse(calls[0]?.options.body ?? '{}')).toMatchObject({ textQuery: 'Hotel', maxResultCount: 10 })
  })
})

describe('createGeocoder', () => {
  it('builds the service a setting names', () => {
    expect(createGeocoder('none', null, 'x')).toBeNull()
    expect(createGeocoder('osm', null, 'x')).toBeInstanceOf(NominatimGeocoder)
    expect(createGeocoder('google', 'k', 'x')).toBeInstanceOf(GooglePlacesGeocoder)
    expect(() => createGeocoder('google', null, 'x')).toThrow(GeocoderAuthError)
  })
})
