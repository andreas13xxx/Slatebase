/**
 * Geometry of the companion — pure functions on points and rectangles.
 *
 * Positions are the top-left corner of the creature box, in window pixels.
 * Nothing here reads the DOM; `zones.ts` turns the live layout into the
 * candidates and rectangles these functions work on.
 *
 * @module companion/movement
 */

import type { BasketRect, HideSpot, Point, Rect, ToyState } from './types'

/** Walking speed in pixels per second. */
export const SPEED_PX_PER_SECOND = { slow: 60, normal: 110, fast: 180 } as const

/** Creature box edge length in pixels. */
export const SIZE_PX = { small: 48, medium: 64, large: 88 } as const

/** Rectangle of the creature box at `pos`. */
export function boxAt(pos: Point, size: number): Rect {
  return { left: pos.x, top: pos.y, right: pos.x + size, bottom: pos.y + size }
}

/** Whether two rectangles overlap. */
export function intersects(a: Rect, b: Rect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/** Grows a rectangle by `dx` horizontally and `dy` vertically on each side. */
export function inflate(rect: Rect, dx: number, dy: number): Rect {
  return { left: rect.left - dx, top: rect.top - dy, right: rect.right + dx, bottom: rect.bottom + dy }
}

/** Keeps a creature box fully inside the viewport. */
export function clampToViewport(pos: Point, size: number, viewport: { w: number; h: number }): Point {
  return {
    x: Math.min(Math.max(0, pos.x), Math.max(0, viewport.w - size)),
    y: Math.min(Math.max(0, pos.y), Math.max(0, viewport.h - size)),
  }
}

/** Whether a creature box at `pos` touches any of the rectangles to avoid. */
export function touchesAny(pos: Point, size: number, avoid: readonly Rect[]): boolean {
  const box = boxAt(pos, size)
  return avoid.some((rect) => intersects(box, rect))
}

/**
 * Candidate resting places along the window edges: a row on the floor (just
 * above the status bar) and a column on each side. These are the places where
 * the creature may stand or sleep without covering the document.
 *
 * @param floorY - Y coordinate of the floor (top of the status bar, or the window bottom).
 */
export function restCandidates(viewport: { w: number; h: number }, size: number, floorY: number): Point[] {
  const margin = 6
  const points: Point[] = []
  const bottom = Math.max(0, floorY - size - 2)
  const usableWidth = Math.max(0, viewport.w - size - 2 * margin)
  const columns = 8
  for (let i = 0; i < columns; i++) {
    points.push({ x: margin + (usableWidth * i) / (columns - 1), y: bottom })
  }
  const rows = 5
  const usableHeight = Math.max(0, bottom - 60)
  for (let i = 0; i < rows; i++) {
    const y = 60 + (usableHeight * i) / Math.max(1, rows - 1)
    points.push({ x: margin, y })
    points.push({ x: viewport.w - size - margin, y })
  }
  return points
}

/**
 * Picks a resting place that is free of the rectangles to avoid.
 *
 * Prefers the candidates closest to `from` (a short walk) but not always the
 * very closest, so the creature does not shuffle between two spots.
 *
 * @returns The chosen place, or null when every candidate is blocked.
 */
export function pickRestSpot(
  candidates: readonly Point[],
  size: number,
  avoid: readonly Rect[],
  from: Point,
  rng: () => number,
): Point | null {
  const free = candidates.filter((c) => !touchesAny(c, size, avoid))
  if (free.length === 0) return null
  const byDistance = [...free].sort(
    (a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y),
  )
  const pool = byDistance.slice(0, Math.min(4, byDistance.length))
  return pool[Math.floor(rng() * pool.length)] ?? null
}

/** Result of one walking step. */
export interface StepResult {
  pos: Point
  arrived: boolean
  /** Direction the creature faces after the step; null when it did not move horizontally. */
  facing: 'left' | 'right' | null
}

/**
 * Moves `pos` toward `target` by `speed * dtMs`.
 *
 * With `instant` (reduced motion) the creature jumps straight to the target.
 */
export function stepToward(pos: Point, target: Point, speedPxPerSecond: number, dtMs: number, instant = false): StepResult {
  const dx = target.x - pos.x
  const dy = target.y - pos.y
  const distance = Math.hypot(dx, dy)
  const facing = dx > 1 ? 'right' : dx < -1 ? 'left' : null
  const maxStep = (speedPxPerSecond * dtMs) / 1000
  if (instant || distance <= Math.max(1, maxStep)) {
    return { pos: { ...target }, arrived: true, facing }
  }
  return {
    pos: { x: pos.x + (dx / distance) * maxStep, y: pos.y + (dy / distance) * maxStep },
    arrived: false,
    facing,
  }
}

// ─── Hiding behind parts of the window ───────────────────────────────────────

/** How much of the creature stays hidden while it peeks out (0 = none, 1 = all). */
export const PEEK_COVER = 0.5

/** Timeline of a hide, in milliseconds since the state began (see `hideCover`). */
export const HIDE_TIMELINE = { slideIn: 600, hidden: 2000, peekOut: 600, hold: 2800, leave: 700 } as const

/** Total length of a hide; the state's timeout must not be shorter. */
export const HIDE_TOTAL_MS =
  HIDE_TIMELINE.slideIn + HIDE_TIMELINE.hidden + HIDE_TIMELINE.peekOut + HIDE_TIMELINE.hold + HIDE_TIMELINE.leave

function ease(t: number): number {
  const c = Math.min(1, Math.max(0, t))
  return c * c * (3 - 2 * c)
}

/**
 * Fraction of the creature that is behind the window part `elapsed` ms into a hide:
 * it slips behind, stays out of sight, peeks out, waits, then steps out again.
 */
export function hideCover(elapsed: number): number {
  const t = HIDE_TIMELINE
  if (elapsed < t.slideIn) return ease(elapsed / t.slideIn)
  let at = elapsed - t.slideIn
  if (at < t.hidden) return 1
  at -= t.hidden
  if (at < t.peekOut) return 1 - (1 - PEEK_COVER) * ease(at / t.peekOut)
  at -= t.peekOut
  if (at < t.hold) return PEEK_COVER
  at -= t.hold
  if (at < t.leave) return PEEK_COVER * (1 - ease(at / t.leave))
  return 0
}

/** Top-left of the creature box for a hiding place with `cover` of the creature behind the part. */
export function peekPosition(spot: HideSpot, size: number, cover: number): Point {
  switch (spot.edge) {
    case 'left':
      return { x: spot.line - cover * size, y: spot.along }
    case 'right':
      return { x: spot.line - (1 - cover) * size, y: spot.along }
    case 'bottom':
      return { x: spot.along, y: spot.line - (1 - cover) * size }
  }
}

/** CSS `clip-path` that cuts off the part of the creature behind the window part; null when nothing is hidden. */
export function peekClip(spot: HideSpot, size: number, cover: number): string | null {
  if (cover <= 0) return null
  const px = (cover * size).toFixed(1)
  switch (spot.edge) {
    case 'left':
      return `inset(0 0 0 ${px}px)`
    case 'right':
      return `inset(0 ${px}px 0 0)`
    case 'bottom':
      return `inset(0 0 ${px}px 0)`
  }
}

/** Minimum length of a window part the creature may hide behind, in pixels. */
const MIN_HIDE_PART = 24

/**
 * Hiding places along the given window parts: beside a part at the left or right
 * of the window (a vertical bar or panel), and above the status bar.
 *
 * @param parts - Rectangles of the parts the creature may hide behind.
 * @param floorY - Top of the status bar; parts touching the floor line become `bottom` places.
 */
export function hideSpotsFor(parts: readonly Rect[], viewport: { w: number; h: number }, size: number, floorY: number): HideSpot[] {
  const spots: HideSpot[] = []
  for (const r of parts) {
    const width = r.right - r.left
    const height = r.bottom - r.top
    if (width < MIN_HIDE_PART || height < MIN_HIDE_PART) continue
    // Flat parts at the bottom (the status bar): peek up from behind it.
    if (Math.abs(r.top - floorY) < 2 && width > height) {
      for (const f of [0.2, 0.5, 0.8]) {
        spots.push({ edge: 'bottom', line: r.top, along: r.left + (width - size) * f })
      }
      continue
    }
    // Tall parts: peek out sideways, towards the window middle.
    if (height < size * 1.2) continue
    const toRight = (r.left + r.right) / 2 < viewport.w / 2
    const top = Math.max(r.top + 4, 60)
    const bottom = Math.min(r.bottom, floorY) - size - 4
    if (bottom <= top) continue
    for (const f of [0.15, 0.5, 0.85]) {
      spots.push({ edge: toRight ? 'left' : 'right', line: toRight ? r.right : r.left, along: top + (bottom - top) * f })
    }
  }
  return spots
}

/** Box of the creature standing beside the hiding place (nothing hidden). */
export function standingAt(spot: HideSpot, size: number): Point {
  return peekPosition(spot, size, 0)
}

// ─── Basket and ball of yarn ─────────────────────────────────────────────────

/** Basket on the floor near the right window edge, sized to the creature. */
export function basketRect(viewport: { w: number; h: number }, size: number, floorY: number): BasketRect {
  const w = size * 1.55
  const h = size * 0.62
  return { x: Math.max(0, viewport.w - w - 24 - size * 0.3), y: floorY - h - 1, w, h }
}

/** Top-left of the creature box when it lies in the basket. */
export function basketSleepPosition(basket: BasketRect, size: number): Point {
  return { x: basket.x + (basket.w - size) / 2, y: basket.y + basket.h - size - 1 }
}

/** Diameter of the ball of yarn. */
export function toyDiameter(size: number): number {
  return Math.round(size * 0.34)
}

/** Slows a rolling ball and bounces it off the window edges. */
export function rollBall(toy: ToyState, vx: number, dtMs: number, width: number): { toy: ToyState; vx: number } {
  const dt = dtMs / 1000
  let x = toy.x + vx * dt
  let v = vx * Math.max(0, 1 - 2.4 * dt)
  if (Math.abs(v) < 4) v = 0
  if (x < 4) {
    x = 4
    v = Math.abs(v) * 0.6
  } else if (x > width - toy.d - 4) {
    x = width - toy.d - 4
    v = -Math.abs(v) * 0.6
  }
  const rot = toy.rot + ((x - toy.x) / (Math.PI * toy.d)) * 360
  return { toy: { ...toy, x, rot }, vx: v }
}
