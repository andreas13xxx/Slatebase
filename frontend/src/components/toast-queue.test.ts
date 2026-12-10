import { describe, it, expect } from 'vitest'
import { orderToasts, splitToastStack, trimToastQueue, MAX_TOAST_EDGES } from './toast-queue'

const timed = (id: string) => ({ id, duration: 5000 })
const persistent = (id: string) => ({ id, duration: 0 })
const ids = (list: Array<{ id: string }>) => list.map((t) => t.id)

describe('orderToasts', () => {
  it('keeps arrival order for timed notices', () => {
    expect(ids(orderToasts([timed('a'), timed('b'), timed('c')]))).toEqual(['a', 'b', 'c'])
  })

  it('lets persistent notices yield to timed ones that arrive later', () => {
    expect(ids(orderToasts([persistent('p'), timed('a'), persistent('q'), timed('b')]))).toEqual(['a', 'b', 'p', 'q'])
  })
})

describe('splitToastStack', () => {
  it('has no front for an empty queue', () => {
    expect(splitToastStack([])).toEqual({ front: null, edges: [] })
  })

  it('shows the first notice with at most two edges behind it', () => {
    const { front, edges } = splitToastStack([timed('a'), timed('b'), timed('c'), timed('d'), timed('e')])
    expect(front?.id).toBe('a')
    expect(ids(edges)).toEqual(['b', 'c'])
    expect(edges).toHaveLength(MAX_TOAST_EDGES)
  })

  it('shows a persistent notice when nothing timed is waiting', () => {
    expect(splitToastStack([persistent('p')]).front?.id).toBe('p')
  })

  it('brings a timed notice in front of an earlier persistent one', () => {
    const { front, edges } = splitToastStack([persistent('p'), timed('a')])
    expect(front?.id).toBe('a')
    expect(ids(edges)).toEqual(['p'])
  })
})

describe('trimToastQueue', () => {
  it('leaves a short queue alone', () => {
    const queue = [timed('a'), timed('b')]
    expect(ids(trimToastQueue(queue, 5))).toEqual(['a', 'b'])
  })

  it('drops the oldest waiting notices but never the front one', () => {
    const queue = [timed('a'), timed('b'), timed('c'), timed('d')]
    expect(ids(trimToastQueue(queue, 2))).toEqual(['a', 'd'])
  })

  it('never drops persistent notices', () => {
    const queue = [persistent('p'), persistent('q'), timed('a'), timed('b')]
    expect(ids(trimToastQueue(queue, 2))).toEqual(['p', 'q', 'a'])
  })
})
