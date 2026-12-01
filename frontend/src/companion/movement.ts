/**
 * Geometry of the companion — pure functions on points and rectangles.
 *
 * Positions are the top-left corner of the creature box, in window pixels.
 * Nothing here reads the DOM; `zones.ts` turns the live layout into the
 * candidates and rectangles these functions work on.
 *
 * @module companion/movement
 */

import type { Point, Rect } from './types'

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
