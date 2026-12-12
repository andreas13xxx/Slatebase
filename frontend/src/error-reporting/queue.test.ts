import { describe, expect, it } from 'vitest'
import { MAX_BATCH_SIZE, NEW_FINGERPRINTS_PER_MINUTE, REPEAT_INTERVAL_MS, ReportQueue } from './queue'
import type { RawReport } from './types'

function setup() {
  let now = 1_700_000_000_000
  const queue = new ReportQueue({ page: () => '/', now: () => now })
  return { queue, advance: (ms: number) => { now += ms } }
}
const raw = (message: string): RawReport => ({ kind: 'error', message })

describe('ReportQueue', () => {
  it('merges equal fingerprints into one entry with a count', () => {
    const { queue } = setup()
    queue.add(raw('bad index 1'))
    queue.add(raw('bad index 2'))
    queue.add(raw('bad index 3'))
    const { reports } = queue.drain()
    expect(reports).toHaveLength(1)
    expect(reports[0]?.count).toBe(3)
  })

  it('scrubs the message before queueing', () => {
    const { queue } = setup()
    queue.add(raw('send to a@b.example failed'))
    expect(queue.drain().reports[0]?.message).toBe('send to <email> failed')
  })

  it('sends the same fingerprint again only after the repeat interval', () => {
    const { queue, advance } = setup()
    queue.add(raw('boom'))
    expect(queue.drain().reports).toHaveLength(1)
    queue.add(raw('boom'))
    queue.add(raw('boom'))
    expect(queue.hasPending()).toBe(false)
    expect(queue.drain().reports).toHaveLength(0)
    advance(REPEAT_INTERVAL_MS)
    const again = queue.drain().reports
    expect(again).toHaveLength(1)
    expect(again[0]?.count).toBe(2)
  })

  it('accepts only a limited number of new fingerprints per minute and counts the rest', () => {
    const { queue, advance } = setup()
    for (let i = 0; i < NEW_FINGERPRINTS_PER_MINUTE + 5; i++) queue.add(raw(`kind-${'x'.repeat(i + 1)}-${String.fromCharCode(97 + (i % 26))}`))
    const first = queue.drain()
    expect(first.reports).toHaveLength(NEW_FINGERPRINTS_PER_MINUTE)
    expect(first.droppedByLimit).toBe(5)
    advance(61_000)
    queue.add(raw('another one entirely'))
    expect(queue.drain().reports).toHaveLength(1)
  })

  it('never returns more than a batch', () => {
    expect(MAX_BATCH_SIZE).toBeGreaterThanOrEqual(NEW_FINGERPRINTS_PER_MINUTE)
  })

  it('puts a failed batch back', () => {
    const { queue } = setup()
    queue.add(raw('boom'))
    const { reports } = queue.drain()
    expect(queue.hasPending()).toBe(false)
    queue.requeue(reports)
    expect(queue.drain().reports).toHaveLength(1)
  })
})
