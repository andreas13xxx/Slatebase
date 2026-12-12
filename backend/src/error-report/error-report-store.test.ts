import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { ErrorReportStore } from './error-report-store.js'
import type { BatchContext, IncomingReport } from './types.js'

const ctx = (over: Partial<BatchContext> = {}): BatchContext => ({
  userId: 'u1',
  session: 's1',
  version: '1.2.0',
  browser: 'Firefox 140',
  droppedByLimit: 0,
  ...over,
})
const report = (over: Partial<IncomingReport> = {}): IncomingReport => ({
  fp: 'aaaaaaaaaaaa',
  kind: 'error',
  message: 'boom',
  count: 1,
  ...over,
})

describe('ErrorReportStore', () => {
  let dir: string
  let now: Date
  let store: ErrorReportStore

  const make = (limit?: number): ErrorReportStore =>
    new ErrorReportStore({ dir, now: () => now, ...(limit === undefined ? {} : { dailyLimitBytes: limit }) })

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'error-reports-'))
    now = new Date('2026-12-12T10:00:00.000Z')
    store = make()
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('appends one JSON line per report to the daily file', async () => {
    await store.recordBatch([report(), report({ fp: 'bbbbbbbbbbbb', message: 'other' })], ctx())
    const lines = (await fs.readFile(path.join(dir, '2026-12-12.jsonl'), 'utf-8')).trim().split('\n')
    expect(lines).toHaveLength(2)
    const first = JSON.parse(lines[0] as string) as Record<string, unknown>
    expect(first).toMatchObject({ source: 'frontend', fp: 'aaaaaaaaaaaa', userId: 'u1', version: '1.2.0', browser: 'Firefox 140' })
  })

  it('scrubs again on the server', async () => {
    await store.recordBatch(
      [report({ message: 'failed for a@b.example with Bearer abc.def', stack: 'at f (https://h/x.js?token=1:1:1)' })],
      ctx(),
    )
    const raw = await fs.readFile(path.join(dir, '2026-12-12.jsonl'), 'utf-8')
    expect(raw).not.toContain('a@b.example')
    expect(raw).not.toContain('abc.def')
    expect(raw).not.toContain('token=1')
  })

  it('merges equal fingerprints in the summary and sums counts', async () => {
    await store.recordBatch([report({ count: 2 })], ctx())
    await store.recordBatch([report({ count: 3 })], ctx({ version: '1.3.0' }))
    await store.flush()
    const summary = JSON.parse(await fs.readFile(path.join(dir, '2026-12-12.summary.json'), 'utf-8')) as {
      entries: Record<string, { count: number; versions: string[] }>
    }
    expect(summary.entries['aaaaaaaaaaaa']?.count).toBe(5)
    expect(summary.entries['aaaaaaaaaaaa']?.versions).toEqual(['1.2.0', '1.3.0'])
  })

  it('reloads the summary after a restart', async () => {
    await store.recordBatch([report()], ctx())
    await store.flush()
    const reopened = make()
    await reopened.recordBatch([report()], ctx())
    const [entry] = await reopened.summarize({ days: 1, includeResolved: true, limit: 10 })
    expect(entry?.count).toBe(2)
  })

  it('stops storing lines at the daily limit but keeps counting', async () => {
    const small = make(300)
    for (let i = 0; i < 5; i++) {
      await small.recordBatch([report({ message: `m${i}` })], ctx())
    }
    await small.flush()
    const size = (await fs.stat(path.join(dir, '2026-12-12.jsonl'))).size
    expect(size).toBeLessThanOrEqual(300)
    const summary = JSON.parse(await fs.readFile(path.join(dir, '2026-12-12.summary.json'), 'utf-8')) as { truncated: boolean }
    expect(summary.truncated).toBe(true)
    const [entry] = await small.summarize({ days: 1, includeResolved: true, limit: 10 })
    expect(entry?.count).toBe(5)
  })

  it('records the browsers\' dropped count', async () => {
    await store.recordBatch([], ctx({ droppedByLimit: 7 }))
    await store.flush()
    const summary = JSON.parse(await fs.readFile(path.join(dir, '2026-12-12.summary.json'), 'utf-8')) as { droppedByLimit: number }
    expect(summary.droppedByLimit).toBe(7)
  })

  it('merges days and sorts by count', async () => {
    await store.recordBatch([report({ fp: 'aaaaaaaaaaaa' }), report({ fp: 'bbbbbbbbbbbb', count: 9 })], ctx())
    now = new Date('2026-12-13T10:00:00.000Z')
    await store.recordBatch([report({ fp: 'aaaaaaaaaaaa', count: 2 })], ctx())
    const list = await store.summarize({ days: 2, includeResolved: true, limit: 10 })
    expect(list.map((e) => [e.fp, e.count])).toEqual([['bbbbbbbbbbbb', 9], ['aaaaaaaaaaaa', 3]])
    expect(await store.summarize({ days: 1, includeResolved: true, limit: 10 })).toHaveLength(1)
  })

  it('hides resolved errors until they show up in a newer version', async () => {
    await store.recordBatch([report()], ctx({ version: '1.2.0' }))
    await store.setResolved('aaaaaaaaaaaa', '1.2.0')
    expect(await store.summarize({ days: 1, includeResolved: false, limit: 10 })).toHaveLength(0)
    expect(await store.summarize({ days: 1, includeResolved: true, limit: 10 })).toHaveLength(1)

    await store.recordBatch([report()], ctx({ version: '1.3.0' }))
    const open = await store.summarize({ days: 1, includeResolved: false, limit: 10 })
    expect(open).toHaveLength(1)
    expect(open[0]?.resolved).toBe('1.2.0')

    await store.setResolved('aaaaaaaaaaaa', null)
    expect((await store.summarize({ days: 1, includeResolved: false, limit: 10 }))[0]?.resolved).toBeNull()
  })

  it('does not treat non-numeric versions as newer', async () => {
    await store.recordBatch([report()], ctx({ version: 'development' }))
    await store.setResolved('aaaaaaaaaaaa', '1.2.0')
    expect(await store.summarize({ days: 1, includeResolved: false, limit: 10 })).toHaveLength(0)
  })

  it('filters by sinceVersion', async () => {
    await store.recordBatch([report({ fp: 'aaaaaaaaaaaa' })], ctx({ version: '1.2.0' }))
    await store.recordBatch([report({ fp: 'bbbbbbbbbbbb' })], ctx({ version: '1.4.0' }))
    const list = await store.summarize({ days: 1, includeResolved: true, limit: 10, sinceVersion: '1.3.0' })
    expect(list.map((e) => e.fp)).toEqual(['bbbbbbbbbbbb'])
  })

  it('returns samples newest first and skips torn lines', async () => {
    await store.recordBatch([report({ message: 'first' })], ctx())
    await store.recordBatch([report({ message: 'second' })], ctx())
    await fs.appendFile(path.join(dir, '2026-12-12.jsonl'), '{"torn":')
    const samples = await store.samples('aaaaaaaaaaaa', 1, 5)
    expect(samples.map((s) => s.message)).toEqual(['second', 'first'])
    expect(await store.samples('aaaaaaaaaaaa', 1, 1)).toHaveLength(1)
  })

  it('records backend errors with their own source and a stable fingerprint', async () => {
    store.recordBackend('error', 'Save failed for vault 123', { userId: 'x' })
    store.recordBackend('error', 'Save failed for vault 456')
    await new Promise((r) => setTimeout(r, 50))
    const list = await store.summarize({ days: 1, includeResolved: true, limit: 10 })
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ count: 2, sources: ['backend'] })
  })

  it('purges files past retention and keeps resolved.json', async () => {
    await store.recordBatch([report()], ctx())
    await store.flush()
    await store.setResolved('aaaaaaaaaaaa', '1.0.0')
    now = new Date('2026-12-30T10:00:00.000Z')
    const removed = await store.purge(14)
    expect(removed).toBe(2)
    const names = await fs.readdir(dir)
    expect(names).toEqual(['resolved.json'])
  })

  it('purge on a missing directory is a no-op', async () => {
    await fs.rm(dir, { recursive: true, force: true })
    expect(await store.purge(14)).toBe(0)
  })
})
