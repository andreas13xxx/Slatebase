import { describe, expect, it } from 'vitest'
import {
  boxAt,
  clampToViewport,
  inflate,
  intersects,
  pickRestSpot,
  restCandidates,
  stepToward,
  touchesAny,
} from './movement'

const viewport = { w: 1000, h: 700 }

describe('companion movement', () => {
  it('detects overlapping rectangles', () => {
    expect(intersects({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 5, top: 5, right: 15, bottom: 15 })).toBe(true)
    expect(intersects({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 })).toBe(false)
  })

  it('inflates a rectangle on all sides', () => {
    expect(inflate({ left: 10, top: 10, right: 20, bottom: 20 }, 5, 3)).toEqual({ left: 5, top: 7, right: 25, bottom: 23 })
  })

  it('keeps the creature box inside the window', () => {
    expect(clampToViewport({ x: -20, y: 900 }, 64, viewport)).toEqual({ x: 0, y: 636 })
    expect(clampToViewport({ x: 990, y: 10 }, 64, viewport)).toEqual({ x: 936, y: 10 })
  })

  it('offers resting places on the floor and along both sides, none over the middle', () => {
    const spots = restCandidates(viewport, 64, 680)
    expect(spots.length).toBeGreaterThan(10)
    for (const s of spots) {
      expect(s.x === 6 || s.x === 930 || s.y === 614).toBe(true)
      expect(s.x).toBeGreaterThanOrEqual(0)
      expect(s.x + 64).toBeLessThanOrEqual(viewport.w)
      expect(s.y + 64).toBeLessThanOrEqual(680)
    }
  })

  it('never picks a spot that touches the area to avoid', () => {
    const spots = restCandidates(viewport, 64, 680)
    const avoid = [{ left: 0, top: 500, right: 1000, bottom: 700 }]
    for (let i = 0; i < 20; i++) {
      const spot = pickRestSpot(spots, 64, avoid, { x: 500, y: 600 }, () => i / 20)
      expect(spot).not.toBeNull()
      expect(touchesAny(spot!, 64, avoid)).toBe(false)
    }
  })

  it('returns null when every spot is blocked', () => {
    const spots = restCandidates(viewport, 64, 680)
    expect(pickRestSpot(spots, 64, [{ left: -10, top: -10, right: 2000, bottom: 2000 }], { x: 0, y: 0 }, () => 0)).toBeNull()
  })

  it('prefers nearby spots', () => {
    const spots = restCandidates(viewport, 64, 680)
    const from = { x: 6, y: 614 }
    const spot = pickRestSpot(spots, 64, [], from, () => 0)
    expect(spot).toEqual(from)
  })

  it('walks toward the target by speed times time and faces the direction', () => {
    const step = stepToward({ x: 0, y: 0 }, { x: 100, y: 0 }, 100, 500)
    expect(step.pos.x).toBeCloseTo(50)
    expect(step.arrived).toBe(false)
    expect(step.facing).toBe('right')
    expect(stepToward({ x: 100, y: 0 }, { x: 0, y: 0 }, 100, 500).facing).toBe('left')
  })

  it('arrives exactly on the target', () => {
    const step = stepToward({ x: 95, y: 0 }, { x: 100, y: 0 }, 100, 500)
    expect(step).toMatchObject({ pos: { x: 100, y: 0 }, arrived: true })
  })

  it('jumps straight to the target with reduced motion', () => {
    const step = stepToward({ x: 0, y: 0 }, { x: 500, y: 500 }, 10, 16, true)
    expect(step).toMatchObject({ pos: { x: 500, y: 500 }, arrived: true })
  })

  it('computes the creature box', () => {
    expect(boxAt({ x: 10, y: 20 }, 64)).toEqual({ left: 10, top: 20, right: 74, bottom: 84 })
  })
})
