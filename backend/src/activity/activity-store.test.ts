import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { ActivityStore } from './activity-store.js'
import type { ILogger } from '../logger/index.js'
import type { ActivityEvent } from './types.js'

// ─── Test Helpers ─────────────────────────────────────────────────────────────

function createMockLogger(): ILogger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  }
}

const VAULT_ID = 'vault-1'

describe('ActivityStore', () => {
  let tmpDir: string
  let vaultDir: string
  let store: ActivityStore
  let logger: ILogger

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'activity-test-'))
    vaultDir = path.join(tmpDir, 'vault')
    await fs.mkdir(vaultDir, { recursive: true })
    logger = createMockLogger()
    store = new ActivityStore(() => vaultDir, logger)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  /** Read all persisted events for the vault (bypassing pagination). */
  async function readAll(): Promise<ActivityEvent[]> {
    const page = await store.query(VAULT_ID, { limit: 200 })
    return page.items
  }

  it('does not keep coalescing windows of long-idle paths forever', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T10:00:00Z'))
    for (let i = 0; i < 600; i++) {
      await store.record(VAULT_ID, { type: 'note.edited', path: `n${i}.md`, user: 'a' })
    }
    vi.setSystemTime(new Date('2026-01-01T12:00:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'fresh.md', user: 'a' })

    const windows = (store as unknown as { openEditWindows: Map<string, unknown> }).openEditWindows
    expect(windows.size).toBeLessThan(10)
  })

  // ─── Basic recording ──────────────────────────────────────────────────────

  it('records a note.created event with id, timestamp and lastModified', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'Note.md', user: 'andreas' })
    const events = await readAll()
    expect(events).toHaveLength(1)
    const [evt] = events
    expect(evt?.type).toBe('note.created')
    expect(evt?.path).toBe('Note.md')
    expect(evt?.user).toBe('andreas')
    expect(evt?.id).toMatch(/^[0-9a-f]{12}$/)
    expect(evt?.timestamp).toBe(evt?.lastModified)
  })

  it('records a note.moved event carrying both old and new path (D3)', async () => {
    await store.record(VAULT_ID, {
      type: 'note.moved',
      path: 'New/Folder/Note.md',
      oldPath: 'Old/Note.md',
      user: 'andreas',
    })
    const [evt] = await readAll()
    expect(evt?.type).toBe('note.moved')
    expect(evt?.path).toBe('New/Folder/Note.md')
    expect(evt?.oldPath).toBe('Old/Note.md')
  })

  // ─── R1.5: hidden paths never recorded ─────────────────────────────────────

  it('never records a .slatebase-internal or dot-segment destination path (R1.5)', async () => {
    await store.record(VAULT_ID, { type: 'note.edited', path: '.slatebase/link-index.json', user: 'andreas' })
    await store.record(VAULT_ID, { type: 'note.edited', path: '.obsidian/app.json', user: 'andreas' })
    expect(await readAll()).toHaveLength(0)
  })

  it('records a move OUT of a hidden folder into a visible path, omitting the hidden oldPath', async () => {
    await store.record(VAULT_ID, { type: 'note.moved', path: 'Visible.md', oldPath: '.trash/x.md', user: 'andreas' })
    const events = await readAll()
    expect(events).toHaveLength(1)
    expect(events[0]?.type).toBe('note.moved')
    expect(events[0]?.path).toBe('Visible.md')
    // The hidden source is dropped so it is not surfaced in the timeline.
    expect(events[0]?.oldPath).toBeUndefined()
  })

  it('still drops a move whose DESTINATION is hidden (R1.5)', async () => {
    await store.record(VAULT_ID, { type: 'note.moved', path: '.trash/x.md', oldPath: 'Visible.md', user: 'andreas' })
    expect(await readAll()).toHaveLength(0)
  })

  // ─── D1: coalescing ────────────────────────────────────────────────────────

  it('coalesces rapid note.edited of the same file into one event (D1)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    vi.setSystemTime(new Date('2026-10-10T02:00:30.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    vi.setSystemTime(new Date('2026-10-10T02:00:50.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    const events = await readAll()
    expect(events).toHaveLength(1)
    expect(events[0]?.timestamp).toBe('2026-10-10T02:00:00.000Z')
    expect(events[0]?.lastModified).toBe('2026-10-10T02:00:50.000Z')
  })

  it('starts a new event once the 60s window lapses without an edit (D1)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    // 61s after the last edit → new window
    vi.setSystemTime(new Date('2026-10-10T02:01:01.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    const events = await readAll()
    expect(events).toHaveLength(2)
  })

  it('never folds a git-sync edit into an open window, nor opens one for it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })

    vi.setSystemTime(new Date('2026-10-10T02:00:10.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'Git-Sync', origin: 'git-sync' })
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'Git-Sync', origin: 'git-sync' })

    const events = await readAll()
    expect(events).toHaveLength(3)
    expect(events.filter((event) => event.origin === 'git-sync')).toHaveLength(2)
  })

  it('does not coalesce edits of different files', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'A.md', user: 'andreas' })
    await store.record(VAULT_ID, { type: 'note.edited', path: 'B.md', user: 'andreas' })
    expect(await readAll()).toHaveLength(2)
  })

  it('never coalesces create/delete/move/restore (D1)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T02:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.created', path: 'A.md', user: 'andreas' })
    await store.record(VAULT_ID, { type: 'note.deleted', path: 'A.md', user: 'andreas' })
    await store.record(VAULT_ID, { type: 'note.restored', path: 'A.md', user: 'andreas' })
    expect(await readAll()).toHaveLength(3)
  })

  // ─── Query: type / time filters, pagination ────────────────────────────────

  it('filters by event type', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'A.md', user: 'andreas' })
    await store.record(VAULT_ID, { type: 'note.deleted', path: 'B.md', user: 'andreas' })
    const page = await store.query(VAULT_ID, { types: ['note.deleted'], limit: 50 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.type).toBe('note.deleted')
  })

  it('returns events newest first', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-10T01:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.created', path: 'Old.md', user: 'andreas' })
    vi.setSystemTime(new Date('2026-10-10T03:00:00.000Z'))
    await store.record(VAULT_ID, { type: 'note.created', path: 'New.md', user: 'andreas' })
    vi.useRealTimers()

    const page = await store.query(VAULT_ID, { limit: 50 })
    expect(page.items[0]?.path).toBe('New.md')
    expect(page.items[1]?.path).toBe('Old.md')
  })

  it('returns only the newest page across multiple day-files (early-stop correctness)', async () => {
    const activityDir = path.join(vaultDir, '.slatebase', 'activity')
    await fs.mkdir(activityDir, { recursive: true })
    // Three day-files, newest to oldest; one event each.
    const days = ['2026-10-10', '2026-10-09', '2026-10-08']
    for (let i = 0; i < days.length; i++) {
      const day = days[i]
      await fs.writeFile(
        path.join(activityDir, `${day}.jsonl`),
        `{"id":"id${i}","type":"note.created","timestamp":"${day}T00:00:00.000Z","lastModified":"${day}T00:00:00.000Z","path":"D${i}.md","user":"a"}\n`,
      )
    }

    // A limit smaller than the corpus returns exactly the newest events, in order.
    const page = await store.query(VAULT_ID, { limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.path).toBe('D0.md')
    expect(page.nextCursor).not.toBeNull()

    // The next page continues from the cursor without gaps or overlap.
    const next = await store.query(VAULT_ID, page.nextCursor ? { limit: 1, cursor: page.nextCursor } : { limit: 1 })
    expect(next.items[0]?.path).toBe('D1.md')
  })

  it('paginates with a cursor without overlap or gaps', async () => {
    vi.useFakeTimers()
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(new Date(`2026-10-10T0${i}:00:00.000Z`))
      await store.record(VAULT_ID, { type: 'note.created', path: `N${i}.md`, user: 'andreas' })
    }
    vi.useRealTimers()

    const first = await store.query(VAULT_ID, { limit: 2 })
    expect(first.items).toHaveLength(2)
    expect(first.nextCursor).not.toBeNull()

    const second = await store.query(VAULT_ID, first.nextCursor ? { limit: 2, cursor: first.nextCursor } : { limit: 2 })
    expect(second.items).toHaveLength(2)

    const third = await store.query(VAULT_ID, second.nextCursor ? { limit: 2, cursor: second.nextCursor } : { limit: 2 })
    expect(third.items).toHaveLength(1)
    expect(third.nextCursor).toBeNull()

    const paths = [...first.items, ...second.items, ...third.items].map(e => e.path)
    expect(new Set(paths).size).toBe(5)
  })

  it('returns an empty page for a vault with no activity', async () => {
    const page = await store.query('empty-vault', { limit: 50 })
    expect(page.items).toEqual([])
    expect(page.nextCursor).toBeNull()
  })

  // ─── D2: purge ─────────────────────────────────────────────────────────────

  it('purges day-files older than the retention window (D2)', async () => {
    const activityDir = path.join(vaultDir, '.slatebase', 'activity')
    await fs.mkdir(activityDir, { recursive: true })
    const old = '2020-01-01'
    const recent = new Date().toISOString().slice(0, 10)
    await fs.writeFile(path.join(activityDir, `${old}.jsonl`), '{"id":"x","type":"note.created","timestamp":"2020-01-01T00:00:00.000Z","lastModified":"2020-01-01T00:00:00.000Z","path":"X.md","user":"a"}\n')
    await fs.writeFile(path.join(activityDir, `${recent}.jsonl`), '{"id":"y","type":"note.created","timestamp":"2026-10-10T00:00:00.000Z","lastModified":"2026-10-10T00:00:00.000Z","path":"Y.md","user":"a"}\n')

    const purged = await store.purgeExpired(VAULT_ID, 90)
    expect(purged).toBe(1)
    const remaining = await fs.readdir(activityDir)
    expect(remaining).toContain(`${recent}.jsonl`)
    expect(remaining).not.toContain(`${old}.jsonl`)
  })

  it('purges nothing by age for retentionDays <= 0', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'A.md', user: 'andreas' })
    expect(await store.purgeExpired(VAULT_ID, 0)).toBe(0)
    expect(await readAll()).toHaveLength(1)
  })

  /** Writes a day-file with `count` events. */
  async function writeDay(date: string, count: number, hour = 10): Promise<void> {
    const activityDir = path.join(vaultDir, '.slatebase', 'activity')
    await fs.mkdir(activityDir, { recursive: true })
    const lines = Array.from({ length: count }, (_, i) => JSON.stringify({
      id: `${date}-${i}`, type: 'note.edited', timestamp: `${date}T${String(hour).padStart(2, '0')}:00:00.000Z`,
      lastModified: `${date}T${String(hour).padStart(2, '0')}:00:00.000Z`, path: 'X.md', user: 'a',
    }))
    await fs.writeFile(path.join(activityDir, `${date}.jsonl`), lines.join('\n') + '\n')
  }

  it('keeps old day-files when retentionDays is 0 and the size cap is not reached', async () => {
    await writeDay('2020-01-01', 3)
    expect(await store.purgeExpired(VAULT_ID, 0, 100)).toBe(0)
    expect(await fs.readdir(path.join(vaultDir, '.slatebase', 'activity'))).toEqual(['2020-01-01.jsonl'])
  })

  it('drops the oldest day-files once the vault holds more events than the cap', async () => {
    await writeDay('2026-01-01', 4)
    await writeDay('2026-01-02', 4)
    await writeDay('2026-01-03', 4)

    expect(await store.purgeExpired(VAULT_ID, 0, 9)).toBe(1)
    expect((await fs.readdir(path.join(vaultDir, '.slatebase', 'activity'))).sort()).toEqual(['2026-01-02.jsonl', '2026-01-03.jsonl'])
  })

  it('never drops the newest day-file for the size cap alone', async () => {
    await writeDay('2026-01-01', 2)
    await writeDay('2026-01-02', 10)

    await store.purgeExpired(VAULT_ID, 0, 5)
    expect(await fs.readdir(path.join(vaultDir, '.slatebase', 'activity'))).toEqual(['2026-01-02.jsonl'])
  })

  // ─── dailyCounts ───────────────────────────────────────────────────────────

  it('counts events per day, oldest day first', async () => {
    await writeDay('2026-03-02', 3)
    await writeDay('2026-03-01', 2)

    expect(await store.dailyCounts(VAULT_ID)).toEqual([
      { date: '2026-03-01', count: 2 },
      { date: '2026-03-02', count: 3 },
    ])
  })

  it('assigns events to the day of the requested time zone', async () => {
    await writeDay('2026-03-01', 2, 23) // 23:00 UTC is 00:00 the next day in Berlin
    expect(await store.dailyCounts(VAULT_ID, { timeZone: 'Europe/Berlin' })).toEqual([{ date: '2026-03-02', count: 2 }])
    expect(await store.dailyCounts(VAULT_ID, { timeZone: 'UTC' })).toEqual([{ date: '2026-03-01', count: 2 }])
  })

  it('leaves out events before `from` and returns [] for a vault without activity', async () => {
    await writeDay('2026-03-01', 2)
    await writeDay('2026-03-05', 1)
    expect(await store.dailyCounts(VAULT_ID, { from: '2026-03-03T00:00:00.000Z' })).toEqual([{ date: '2026-03-05', count: 1 }])
    const emptyDir = path.join(tmpDir, 'empty-vault')
    expect(await new ActivityStore(() => emptyDir, logger).dailyCounts(VAULT_ID)).toEqual([])
  })

  it('counts an unknown time zone in UTC and logs it', async () => {
    const warn = vi.fn()
    const loud = new ActivityStore(() => vaultDir, { ...logger, warn })
    await writeDay('2026-03-01', 1)
    expect(await loud.dailyCounts(VAULT_ID, { timeZone: 'Mars/Base' })).toEqual([{ date: '2026-03-01', count: 1 }])
    expect(warn).toHaveBeenCalled()
  })

  // ─── OwnTracks: one event per stretch of tracking ──────────────────────────

  it('folds OwnTracks edits minutes apart into one event, but not an edit of another origin', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'Orte/2026-03-01.md', user: 'OwnTracks', origin: 'owntracks' })
    vi.setSystemTime(new Date('2026-03-01T10:05:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'Orte/2026-03-01.md', user: 'OwnTracks', origin: 'owntracks' })
    vi.setSystemTime(new Date('2026-03-01T10:10:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'Orte/2026-03-01.md', user: 'andreas' })

    const events = await readAll()
    expect(events).toHaveLength(2)
    expect(events.filter(e => e.origin === 'owntracks')).toHaveLength(1)
  })

  it('starts a new OwnTracks event after a pause of more than 30 minutes', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-01T10:00:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'Orte/2026-03-01.md', user: 'OwnTracks', origin: 'owntracks' })
    vi.setSystemTime(new Date('2026-03-01T10:31:00Z'))
    await store.record(VAULT_ID, { type: 'note.edited', path: 'Orte/2026-03-01.md', user: 'OwnTracks', origin: 'owntracks' })

    expect(await readAll()).toHaveLength(2)
  })

  // ─── R1.6: record never throws on I/O failure ──────────────────────────────

  it('swallows a record failure instead of throwing (R1.6)', async () => {
    // Resolver points at a path whose parent is a FILE, so mkdir fails.
    const blockingFile = path.join(tmpDir, 'blocker')
    await fs.writeFile(blockingFile, 'x')
    const brokenStore = new ActivityStore(() => blockingFile, logger)
    await expect(
      brokenStore.record(VAULT_ID, { type: 'note.created', path: 'A.md', user: 'andreas' }),
    ).resolves.toBeUndefined()
  })
})

describe('ActivityStore — origin, sync.completed, pathPrefix', () => {
  let tmpDir: string
  let vaultDir: string
  let store: ActivityStore
  let logger: ILogger

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'activity-ext-test-'))
    vaultDir = path.join(tmpDir, 'vault')
    await fs.mkdir(vaultDir, { recursive: true })
    logger = createMockLogger()
    store = new ActivityStore(() => vaultDir, logger)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  async function readAll(): Promise<ActivityEvent[]> {
    return (await store.query(VAULT_ID, { limit: 200 })).items
  }

  it('persists origin and reads it back', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'A.md', user: 'andreas', origin: 'mcp' })
    const [evt] = await readAll()
    expect(evt?.origin).toBe('mcp')
  })

  it('a persisted event without origin reads back with origin undefined (⇒ web, L7)', async () => {
    // Write a legacy JSONL line directly, as a pre-feature writer would (no origin field).
    const dir = path.join(vaultDir, '.slatebase', 'activity')
    await fs.mkdir(dir, { recursive: true })
    const day = new Date().toISOString().slice(0, 10)
    const legacy = { id: 'abc123abc123', type: 'note.created', timestamp: new Date().toISOString(), lastModified: new Date().toISOString(), path: 'Legacy.md', user: 'andreas' }
    await fs.writeFile(path.join(dir, `${day}.jsonl`), JSON.stringify(legacy) + '\n', 'utf-8')
    const [evt] = await readAll()
    expect(evt?.path).toBe('Legacy.md')
    expect(evt?.origin).toBeUndefined()
  })

  it('records a sync.completed carrying pulled/pushed/remoteName (not coalesced)', async () => {
    await store.record(VAULT_ID, {
      type: 'sync.completed', path: '/', user: 'Git-Sync', origin: 'git-sync',
      pulledFiles: 3, pushedFiles: 1, remoteName: 'origin',
    })
    const [evt] = await readAll()
    expect(evt?.type).toBe('sync.completed')
    expect(evt?.pulledFiles).toBe(3)
    expect(evt?.pushedFiles).toBe(1)
    expect(evt?.remoteName).toBe('origin')
    expect(evt?.origin).toBe('git-sync')
  })

  it('pathPrefix filters to events under the folder', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'Projects/a.md', user: 'u' })
    await store.record(VAULT_ID, { type: 'note.created', path: 'Other/b.md', user: 'u' })
    const page = await store.query(VAULT_ID, { limit: 200, pathPrefix: 'Projects' })
    expect(page.items.map(e => e.path).sort()).toEqual(['Projects/a.md'])
  })

  it('pathPrefix is boundary-aware (Projects matches Projects/x, not Projectile.md)', async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'Projects/a.md', user: 'u' })
    await store.record(VAULT_ID, { type: 'note.created', path: 'Projectile.md', user: 'u' })
    const page = await store.query(VAULT_ID, { limit: 200, pathPrefix: 'Projects' })
    expect(page.items.map(e => e.path)).toEqual(['Projects/a.md'])
  })

  it("keeps a path='/' event (sync.completed) visible under any folder filter (L6)", async () => {
    await store.record(VAULT_ID, { type: 'note.created', path: 'Projects/a.md', user: 'u' })
    await store.record(VAULT_ID, { type: 'sync.completed', path: '/', user: 'Git-Sync', origin: 'git-sync', pulledFiles: 1 })
    const page = await store.query(VAULT_ID, { limit: 200, pathPrefix: 'Other' })
    // The note under Projects is filtered out, but the vault-wide sync event survives.
    expect(page.items.map(e => e.type)).toEqual(['sync.completed'])
  })
})
