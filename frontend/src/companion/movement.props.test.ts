import { describe, expect, it } from 'vitest'
import {
  HIDE_TOTAL_MS,
  PEEK_COVER,
  basketRect,
  basketSleepPosition,
  hideCover,
  hideSpotsFor,
  peekClip,
  peekPosition,
  rollBall,
  standingAt,
} from './movement'
import { STATE_DURATION_MS } from './state-machine'
import type { HideSpot, ToyState } from './types'

const VP = { w: 1200, h: 800 }

describe('hide timeline', () => {
  it('slips behind, hides, peeks out and steps out again', () => {
    expect(hideCover(0)).toBe(0)
    expect(hideCover(600)).toBe(1)
    expect(hideCover(1800)).toBe(1)
    expect(hideCover(600 + 2000 + 600)).toBeCloseTo(PEEK_COVER)
    expect(hideCover(600 + 2000 + 600 + 1400)).toBeCloseTo(PEEK_COVER)
    expect(hideCover(HIDE_TOTAL_MS)).toBe(0)
  })

  it('fits inside the state duration', () => {
    expect(STATE_DURATION_MS.hide).toBeGreaterThanOrEqual(HIDE_TOTAL_MS)
  })
})

describe('peeking', () => {
  const left: HideSpot = { edge: 'left', line: 48, along: 300 }
  const right: HideSpot = { edge: 'right', line: 1100, along: 300 }
  const bottom: HideSpot = { edge: 'bottom', line: 776, along: 500 }

  it('stands beside the part when nothing is hidden', () => {
    expect(standingAt(left, 64)).toEqual({ x: 48, y: 300 })
    expect(standingAt(right, 64)).toEqual({ x: 1036, y: 300 })
    expect(standingAt(bottom, 64)).toEqual({ x: 500, y: 712 })
  })

  it('moves behind the part and cuts the hidden side', () => {
    expect(peekPosition(left, 64, 1)).toEqual({ x: -16, y: 300 })
    expect(peekClip(left, 64, 0.5)).toBe('inset(0 0 0 32.0px)')
    expect(peekClip(right, 64, 0.5)).toBe('inset(0 32.0px 0 0)')
    expect(peekClip(bottom, 64, 0.25)).toBe('inset(0 0 16.0px 0)')
    expect(peekClip(bottom, 64, 0)).toBeNull()
  })
})

describe('hideSpotsFor', () => {
  it('finds a place beside a left toolbar, towards the window middle', () => {
    const spots = hideSpotsFor([{ left: 0, top: 40, right: 48, bottom: 740 }], VP, 64, 776)
    expect(spots.length).toBeGreaterThan(0)
    expect(spots.every((s) => s.edge === 'left' && s.line === 48)).toBe(true)
  })

  it('peeks from the other side at a right-hand panel', () => {
    const spots = hideSpotsFor([{ left: 900, top: 40, right: 1200, bottom: 760 }], VP, 64, 776)
    expect(spots.every((s) => s.edge === 'right' && s.line === 900)).toBe(true)
  })

  it('lets the creature rise from behind the status bar', () => {
    const spots = hideSpotsFor([{ left: 0, top: 776, right: 1200, bottom: 800 }], VP, 64, 776)
    expect(spots).toHaveLength(3)
    expect(spots.every((s) => s.edge === 'bottom' && s.line === 776)).toBe(true)
  })

  it('ignores parts that are too small or not tall enough', () => {
    expect(hideSpotsFor([{ left: 0, top: 0, right: 10, bottom: 500 }], VP, 64, 776)).toEqual([])
    expect(hideSpotsFor([{ left: 0, top: 0, right: 300, bottom: 40 }], VP, 64, 776)).toEqual([])
  })
})

describe('basket', () => {
  it('stands on the floor and the sleeping creature sits inside it', () => {
    const basket = basketRect(VP, 64, 776)
    expect(basket.y + basket.h).toBeLessThanOrEqual(776)
    expect(basket.x + basket.w).toBeLessThan(VP.w)
    const pos = basketSleepPosition(basket, 64)
    expect(pos.x).toBeGreaterThanOrEqual(basket.x)
    expect(pos.x + 64).toBeLessThanOrEqual(basket.x + basket.w)
    expect(pos.y + 64).toBeLessThanOrEqual(776)
  })
})

describe('rolling ball', () => {
  const ball: ToyState = { x: 100, y: 700, d: 22, rot: 0 }

  it('rolls, turns and slows down until it stops', () => {
    let state = { toy: ball, vx: 300 }
    for (let i = 0; i < 200; i++) state = rollBall(state.toy, state.vx, 33, VP.w)
    expect(state.vx).toBe(0)
    expect(state.toy.x).toBeGreaterThan(ball.x)
    expect(state.toy.rot).toBeGreaterThan(0)
  })

  it('bounces off the window edge', () => {
    const edge = { ...ball, x: VP.w - ball.d - 5 }
    const next = rollBall(edge, 400, 100, VP.w)
    expect(next.toy.x).toBeLessThanOrEqual(VP.w - ball.d - 4)
    expect(next.vx).toBeLessThan(0)
  })
})
