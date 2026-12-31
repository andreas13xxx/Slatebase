import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CalendarAccountStore,
  MAX_CALENDAR_ACCOUNTS_PER_OWNER,
  CalendarAccountLimitError,
  CalendarAccountNotFoundError,
  CalendarAuthExpiredError,
  CalendarCache,
  CalendarProviderError,
  CalendarRangeError,
  CalendarService,
  GoogleCalendarProvider,
  parseRange,
} from './index.js'
import type { CalendarAccount, ICalendarProvider, ProviderCalendar, ProviderEventPage } from './index.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('GoogleCalendarProvider', () => {
  it('maps calendars and drops entries without id', async () => {
    const provider = new GoogleCalendarProvider((async () => jsonResponse({
      items: [
        { id: 'a@x', summary: 'Mine', primary: true, backgroundColor: '#112233' },
        { summary: 'no id' },
        { id: 'b', summary: 'B', summaryOverride: 'Renamed', backgroundColor: 'red' },
      ],
    })) as typeof fetch)
    const list = await provider.listCalendars('tok')
    expect(list).toEqual([
      { id: 'a@x', name: 'Mine', color: '#112233', primary: true },
      { id: 'b', name: 'Renamed', color: '', primary: false },
    ])
  })

  it('maps timed and all-day events, skips cancelled and non-https links, and sends the token', async () => {
    let seenUrl = ''
    let seenAuth = ''
    const provider = new GoogleCalendarProvider((async (url: string, init?: RequestInit) => {
      seenUrl = url
      seenAuth = (init?.headers as Record<string, string>).Authorization ?? ''
      return jsonResponse({
        items: [
          { id: '1', summary: 'Lunch', start: { dateTime: '2026-12-08T12:00:00+01:00' }, end: { dateTime: '2026-12-08T13:00:00+01:00' }, htmlLink: 'https://calendar.google.com/e/1' },
          { id: '2', summary: 'Holiday', start: { date: '2026-12-25' }, end: { date: '2026-12-26' }, htmlLink: 'javascript:alert(1)' },
          { id: '3', status: 'cancelled', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } },
          { id: '4', summary: 'broken' },
        ],
      })
    }) as typeof fetch)
    const { events } = await provider.listEvents('tok', 'a@x/y#z', '2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')
    expect(seenAuth).toBe('Bearer tok')
    expect(seenUrl).toContain('/calendars/a%40x%2Fy%23z/events')
    expect(events.map((e) => [e.id, e.allDay, e.htmlLink])).toEqual([
      ['1', false, 'https://calendar.google.com/e/1'],
      ['2', true, ''],
    ])
  })

  it('refuses dot-segment calendar ids without calling Google', async () => {
    const fetchFn = vi.fn()
    const provider = new GoogleCalendarProvider(fetchFn as unknown as typeof fetch)
    await expect(provider.listEvents('t', '..', 'a', 'b')).rejects.toThrow(/Invalid calendar id/)
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('follows page tokens', async () => {
    let calls = 0
    const provider = new GoogleCalendarProvider((async () => {
      calls += 1
      return jsonResponse(calls === 1
        ? { items: [{ id: '1', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } }], nextPageToken: 'n' }
        : { items: [{ id: '2', start: { date: '2026-12-03' }, end: { date: '2026-12-04' } }] })
    }) as typeof fetch)
    expect((await provider.listEvents('t', 'c', 'a', 'b')).events.map((e) => e.id)).toEqual(['1', '2'])
  })

  it('reports truncation when Google still has a next page after the read limit', async () => {
    const provider = new GoogleCalendarProvider((async () => jsonResponse({
      items: [{ id: 'x', start: { date: '2026-12-01' }, end: { date: '2026-12-02' } }], nextPageToken: 'more',
    })) as typeof fetch)
    const page = await provider.listEvents('t', 'c', 'a', 'b')
    expect(page.truncated).toBe(true)
    expect(page.events).toHaveLength(4)
  })

  it('names why Google could not be reached', async () => {
    const timeout = Object.assign(new Error('aborted'), { name: 'TimeoutError' })
    const refused = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
    await expect(new GoogleCalendarProvider((async () => { throw timeout }) as typeof fetch).listCalendars('t'))
      .rejects.toThrow('Google Calendar could not be read: the request timed out')
    await expect(new GoogleCalendarProvider((async () => { throw refused }) as typeof fetch).listCalendars('t'))
      .rejects.toThrow('Google Calendar could not be read: network error ECONNREFUSED')
  })

  it('names the reason when Google refuses', async () => {
    const provider = new GoogleCalendarProvider((async () => jsonResponse({ error: { message: 'Calendar API has not been used' } }, 403)) as typeof fetch)
    await expect(provider.listCalendars('t')).rejects.toThrow(/Calendar API has not been used/)
  })

  it('names the reason when the server cannot be reached', async () => {
    const provider = new GoogleCalendarProvider((async () => { throw new Error('boom') }) as typeof fetch)
    await expect(provider.listCalendars('t')).rejects.toBeInstanceOf(CalendarProviderError)
  })
})

describe('CalendarCache', () => {
  it('serves a hit, expires it, and coalesces concurrent loads', async () => {
    let now = 0
    const cache = new CalendarCache(100, () => now)
    let loads = 0
    const load = async (): Promise<number> => { loads += 1; return loads }
    const [a, b] = await Promise.all([cache.getOrLoad('k', load), cache.getOrLoad('k', load)])
    expect([a, b, loads]).toEqual([1, 1, 1])
    expect(await cache.getOrLoad('k', load)).toBe(1)
    now = 200
    expect(await cache.getOrLoad('k', load)).toBe(2)
  })

  it('does not cache failures and invalidates by prefix', async () => {
    const cache = new CalendarCache()
    await expect(cache.getOrLoad('a:1', async () => { throw new Error('x') })).rejects.toThrow('x')
    expect(await cache.getOrLoad('a:1', async () => 5)).toBe(5)
    cache.invalidate('a:')
    expect(await cache.getOrLoad('a:1', async () => 6)).toBe(6)
  })
})

describe('CalendarAccountStore', () => {
  let dir: string
  let store: CalendarAccountStore
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'calendar-accounts-'))
    store = new CalendarAccountStore(dir)
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('creates, lists, flags and removes', async () => {
    const created = await store.create('v1', { provider: 'google', name: 'me@example.invalid' })
    expect(created.needsReauth).toBe(false)
    expect(await store.listByOwner('v1')).toHaveLength(1)
    expect(await store.listByOwner('v2')).toHaveLength(0)
    expect((await store.setNeedsReauth('v1', created.id, true)).needsReauth).toBe(true)
    await store.remove('v1', created.id)
    expect(await store.get('v1', created.id)).toBeNull()
  })

  it('throws for unknown accounts and enforces the limit', async () => {
    await expect(store.remove('v1', 'nope')).rejects.toBeInstanceOf(CalendarAccountNotFoundError)
    await expect(store.setNeedsReauth('v1', 'nope', true)).rejects.toBeInstanceOf(CalendarAccountNotFoundError)
    for (let i = 0; i < MAX_CALENDAR_ACCOUNTS_PER_OWNER; i += 1) await store.create('v1', { provider: 'google', name: `a${i}` })
    await expect(store.create('v1', { provider: 'google', name: 'one too many' })).rejects.toBeInstanceOf(CalendarAccountLimitError)
    await store.deleteAllForOwner('v1')
    expect(await store.listByOwner('v1')).toHaveLength(0)
  })
})

describe('parseRange', () => {
  it('accepts a normal window and rejects bad ones', () => {
    expect(parseRange('2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z').fromIso).toBe('2026-12-01T00:00:00.000Z')
    expect(() => parseRange('x', '2026-12-08T00:00:00Z')).toThrow(CalendarRangeError)
    expect(() => parseRange('2026-12-08T00:00:00Z', '2026-12-01T00:00:00Z')).toThrow(CalendarRangeError)
    expect(() => parseRange('2026-01-01T00:00:00Z', '2028-01-01T00:00:00Z')).toThrow(/longer than/)
  })
})

describe('CalendarService', () => {
  let dir: string
  let store: CalendarAccountStore
  let accounts: CalendarAccount[]
  let eventLoads: number
  const provider: ICalendarProvider = {
    async listCalendars(token: string): Promise<ProviderCalendar[]> {
      if (token === 'bad') throw new CalendarProviderError('Google Calendar refused the request: HTTP 500')
      return [{ id: 'c1', name: 'One', color: '', primary: true }]
    },
    async listEvents(token: string, calendarId: string): Promise<ProviderEventPage> {
      eventLoads += 1
      if (token === 'bad') throw new CalendarProviderError('Google Calendar refused the request: HTTP 500')
      return { truncated: calendarId === 'many', events: [
        { id: `${calendarId}-b`, title: 'B', start: '2026-12-09T10:00:00Z', end: '2026-12-09T11:00:00Z', allDay: false, location: '', description: '', htmlLink: '' },
        { id: `${calendarId}-a`, title: 'A', start: '2026-12-08T10:00:00Z', end: '2026-12-08T11:00:00Z', allDay: false, location: '', description: '', htmlLink: '' },
      ] }
    },
  }
  let removed: string[]

  function makeService(): CalendarService {
    return new CalendarService({
      accounts: store,
      providers: { google: provider },
      tokens: { getAccessToken: async (_v, account) => (account.name === 'broken' ? 'bad' : 'good') },
      cache: new CalendarCache(),
      onAccountRemoved: (_v, id) => { removed.push(id) },
    })
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'calendar-service-'))
    store = new CalendarAccountStore(dir)
    eventLoads = 0
    removed = []
    accounts = [
      await store.create('v1', { provider: 'google', name: 'fine' }),
      await store.create('v1', { provider: 'google', name: 'broken' }),
    ]
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('adds a partial error with the reason when a calendar had more events than were read', async () => {
    const [fine] = accounts as [CalendarAccount, CalendarAccount]
    const result = await makeService().listEvents('v1', {
      from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z', calendars: [{ accountId: fine.id, calendarId: 'many' }],
    })
    expect(result.events).toHaveLength(2)
    expect(result.errors).toEqual([expect.objectContaining({
      accountId: fine.id, calendarId: 'many', code: 'CALENDAR_EVENTS_TRUNCATED',
      message: expect.stringContaining('more than 2 events'),
    })])
  })

  it('merges events sorted by start and reports a failing account without losing the rest', async () => {
    const [fine, broken] = accounts as [CalendarAccount, CalendarAccount]
    const result = await makeService().listEvents('v1', {
      from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z',
      calendars: [{ accountId: fine.id, calendarId: 'c1' }, { accountId: broken.id, calendarId: 'c1' }, { accountId: 'ghost', calendarId: 'c1' }],
    })
    expect(result.events.map((e) => e.id)).toEqual(['c1-a', 'c1-b'])
    expect(result.events[0]?.accountId).toBe(fine.id)
    expect(result.errors.map((e) => e.code).sort()).toEqual(['CALENDAR_ACCOUNT_NOT_FOUND', 'CALENDAR_PROVIDER_FAILED'])
    expect(result.errors.find((e) => e.accountId === broken.id)?.message).toMatch(/HTTP 500/)
  })

  it('caches repeated queries', async () => {
    const [fine] = accounts as [CalendarAccount]
    const service = makeService()
    const query = { from: '2026-12-01T00:00:00Z', to: '2026-12-31T00:00:00Z', calendars: [{ accountId: fine.id, calendarId: 'c1' }] }
    await service.listEvents('v1', query)
    await service.listEvents('v1', query)
    expect(eventLoads).toBe(1)
  })

  it('reports accounts that need a new sign-in instead of calling the provider', async () => {
    const [fine] = accounts as [CalendarAccount]
    await store.setNeedsReauth('v1', fine.id, true)
    const result = await makeService().listCalendars('v1')
    expect(result.errors.find((e) => e.accountId === fine.id)?.code).toBe(new CalendarAuthExpiredError().code)
  })

  it('lists calendars with their account and tolerates one failing account', async () => {
    const result = await makeService().listCalendars('v1')
    expect(result.calendars).toHaveLength(1)
    expect(result.errors).toHaveLength(1)
  })

  it('rejects too many calendars and removes accounts with cache and hook', async () => {
    const service = makeService()
    const many = Array.from({ length: 41 }, (_, i) => ({ accountId: 'a', calendarId: String(i) }))
    await expect(service.listEvents('v1', { from: '2026-12-01T00:00:00Z', to: '2026-12-02T00:00:00Z', calendars: many })).rejects.toBeInstanceOf(CalendarRangeError)
    const [fine] = accounts as [CalendarAccount]
    await service.removeAccount('v1', fine.id)
    expect(removed).toEqual([fine.id])
    expect(await service.listAccounts('v1')).toHaveLength(1)
  })
})

describe('CalendarAccountStore.importAccounts', () => {
  it('stamps the owner and skips ids that already exist', async () => {
    const { mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { CalendarAccountStore } = await import('./account-store.js')
    const store = new CalendarAccountStore(await mkdtemp(join(tmpdir(), 'calendar-import-')))
    const account = { id: 'aaaaaaaaaaaa', ownerId: 'old', provider: 'google' as const, name: 'a@example.invalid', needsReauth: false, createdAt: '2026-01-01T00:00:00.000Z' }
    expect(await store.importAccounts('u1', [account])).toHaveLength(1)
    expect(await store.importAccounts('u1', [account])).toHaveLength(0)
    expect((await store.listByOwner('u1'))[0]?.ownerId).toBe('u1')
  })
})
