import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import moment from 'moment'
import {
  createDailyNotesInterface, DailyNotesFolderMissingError, getDateFromFile, getDateUID, getPeriodicNoteSettings,
} from './daily-notes-interface'

type Api = Record<string, (...args: never[]) => unknown>

interface Setup {
  files?: string[]
  folders?: string[]
  periodic?: Record<string, Record<string, unknown>>
  calendar?: Record<string, unknown>
  dailyNotes?: { enabled?: boolean; options?: Record<string, unknown> }
  templates?: Record<string, string>
}

function setup(opts: Setup = {}) {
  const created: Array<{ path: string; data: string }> = []
  const createdFolders: string[] = []
  const files = (opts.files ?? []).map((path) => ({ path, basename: path.split('/').pop()!.replace(/\.md$/, '') }))
  const folders = new Set(opts.folders ?? [])
  ;(window as unknown as { moment: unknown }).moment = moment
  ;(window as unknown as { app: unknown }).app = {
    vault: {
      getMarkdownFiles: () => files,
      getAbstractFileByPath: (p: string) => (folders.has(p) ? { path: p } : files.find((f) => f.path === p) ?? null),
      create: async (path: string, data: string) => { created.push({ path, data }); return { path, basename: path } },
      createFolder: async (p: string) => { createdFolders.push(p) },
      cachedRead: async (f: { path: string }) => opts.templates?.[f.path] ?? '',
      read: async (f: { path: string }) => opts.templates?.[f.path] ?? '',
    },
    metadataCache: { getFirstLinkpathDest: (link: string) => (opts.templates && link in opts.templates ? { path: link } : null) },
    internalPlugins: {
      getPluginById: (id: string) => (id === 'daily-notes' ? { enabled: opts.dailyNotes?.enabled ?? false, instance: { options: opts.dailyNotes?.options ?? {} } } : undefined),
      plugins: { 'daily-notes': { enabled: opts.dailyNotes?.enabled ?? false } },
    },
    plugins: {
      getPlugin: (id: string) => {
        if (id === 'periodic-notes' && opts.periodic) return { settings: opts.periodic }
        if (id === 'calendar' && opts.calendar) return { options: opts.calendar }
        return null
      },
    },
  }
  return { api: createDailyNotesInterface() as Api, created, createdFolders }
}

describe('daily-notes-interface without any plugin', () => {
  beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('uses the library defaults for every period', () => {
    setup()
    expect(getPeriodicNoteSettings('day')).toEqual({ format: 'YYYY-MM-DD', folder: '', template: '' })
    expect(getPeriodicNoteSettings('week').format).toBe('gggg-[W]ww')
    expect(getPeriodicNoteSettings('month').format).toBe('YYYY-MM')
    expect(getPeriodicNoteSettings('quarter').format).toBe('YYYY-[Q]Q')
    expect(getPeriodicNoteSettings('year').format).toBe('YYYY')
  })

  it('reads weekly, monthly and yearly note names with those defaults', () => {
    setup()
    expect(getDateFromFile({ basename: '2026-W51' }, 'week')?.format('YYYY-MM-DD')).toBe('2026-12-13') // the week starts on Sunday in moment's default locale
    expect(getDateFromFile({ basename: '2026-12' }, 'month')?.format('YYYY-MM-DD')).toBe('2026-12-01')
    expect(getDateFromFile({ basename: '2026-Q4' }, 'quarter')?.format('YYYY-MM-DD')).toBe('2026-10-01')
    expect(getDateFromFile({ basename: '2026' }, 'year')?.format('YYYY-MM-DD')).toBe('2026-01-01')
    expect(getDateFromFile({ basename: 'nonsense' }, 'week')).toBeNull()
  })

  it('finds only daily notes, as the library does without a plugin that owns the other periods', () => {
    const { api } = setup({ files: ['2026-12-17.md', '2026-W51.md', 'x/2026-12.md'] })
    expect(Object.keys((api['getAllDailyNotes'] as () => object)())).toHaveLength(1)
    expect(api['getAllWeeklyNotes']!()).toEqual({})
    expect(api['getAllMonthlyNotes']!()).toEqual({})
    expect(api['appHasWeeklyNotesPluginLoaded']!()).toBe(false)
    expect(api['appHasMonthlyNotesPluginLoaded']!()).toBe(false)
  })
})

describe('daily-notes-interface with plugin settings', () => {
  beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('takes weekly settings from the Calendar plugin and lists weekly notes', () => {
    const { api } = setup({
      calendar: { weeklyNoteFormat: 'YYYY-[W]WW', weeklyNoteFolder: 'Weekly' },
      folders: ['Weekly'],
      files: ['Weekly/2026-W51.md', '2026-W50.md'],
    })
    expect(getPeriodicNoteSettings('week')).toEqual({ format: 'YYYY-[W]WW', folder: 'Weekly', template: '' })
    expect(api['appHasWeeklyNotesPluginLoaded']!()).toBe(true)
    const all = api['getAllWeeklyNotes']!() as Record<string, { path: string }>
    expect(Object.values(all).map((f) => f.path)).toEqual(['Weekly/2026-W51.md'])
    expect((api['getWeeklyNote'] as (d: unknown, a: unknown) => { path: string })(moment('2026-12-16'), all).path).toBe('Weekly/2026-W51.md')
  })

  it('takes monthly settings from Periodic Notes only while that period is enabled', () => {
    setup({ periodic: { monthly: { enabled: true, format: 'YYYY_MM', folder: 'M' } } })
    expect(getPeriodicNoteSettings('month')).toEqual({ format: 'YYYY_MM', folder: 'M', template: '' })
    setup({ periodic: { monthly: { enabled: false, format: 'YYYY_MM', folder: 'M' } } })
    expect(getPeriodicNoteSettings('month').format).toBe('YYYY-MM')
  })

  it('throws the period-specific error when a configured folder is missing', () => {
    const { api } = setup({ dailyNotes: { enabled: true, options: { folder: 'Journal' } } })
    expect(() => api['getAllDailyNotes']!()).toThrow(DailyNotesFolderMissingError)
  })
})

describe('daily-notes-interface note creation', () => {
  beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks() })

  it('creates a weekly note in its folder with the template filled in', async () => {
    const { api, created, createdFolders } = setup({
      calendar: { weeklyNoteFormat: 'gggg-[W]ww', weeklyNoteFolder: 'Weekly', weeklyNoteTemplate: 'Tpl' },
      templates: { Tpl: '# {{title}}\n{{date:YYYY-MM-DD}}\nTomorrow: {{date+1d:YYYY-MM-DD}}' },
    })
    await (api['createWeeklyNote'] as (d: unknown) => Promise<unknown>)(moment('2026-12-16'))
    expect(createdFolders).toEqual(['Weekly'])
    expect(created).toHaveLength(1)
    expect(created[0]!.path).toBe('Weekly/2026-W51.md')
    expect(created[0]!.data).toBe('# 2026-W51\n2026-12-16\nTomorrow: 2026-12-17')
  })

  it('creates a daily note with the plain {{date}} as the file name and {{yesterday}}', async () => {
    const { api, created } = setup({ dailyNotes: { enabled: true, options: { template: 'Tpl' } }, templates: { Tpl: '{{date}} / {{yesterday}}' } })
    await (api['createDailyNote'] as (d: unknown) => Promise<unknown>)(moment('2026-12-17'))
    expect(created[0]).toEqual({ path: '2026-12-17.md', data: '2026-12-17 / 2026-12-16' })
  })

  it('creates a note without a template when none is configured', async () => {
    const { api, created } = setup()
    await (api['createMonthlyNote'] as (d: unknown) => Promise<unknown>)(moment('2026-12-17'))
    expect(created[0]).toEqual({ path: '2026-12.md', data: '' })
  })
})

describe('getDateUID', () => {
  it('prefixes the period and anchors to its start', () => {
    setup()
    expect(getDateUID(moment('2026-12-17T10:30:00') as never, 'month').startsWith('month-2026-12-01T00:00:00')).toBe(true)
    expect(getDateUID(moment('2026-12-17T10:30:00') as never).startsWith('day-2026-12-17T00:00:00')).toBe(true)
  })
})
