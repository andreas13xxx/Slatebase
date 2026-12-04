/**
 * Props of the main creature: a basket to sleep in and a ball of yarn to play with.
 * Inline SVG; colours come from the `--companion-*` tokens in `companion.css`.
 *
 * The basket is drawn twice. `BasketBack` is the whole basket; `BasketFront` is only its
 * front wall, laid over the creature while it sleeps so it seems to lie inside.
 *
 * @module companion/CompanionProps
 */

import { useId } from 'react'

/** Wicker weave of the front wall. */
function Weave() {
  return (
    <g className="companion-basket-weave" fill="none">
      <path d="M8 20 Q50 30 92 20" />
      <path d="M6 27 Q50 37 94 27" />
      <path d="M10 33 Q50 41 90 33" />
      {[14, 26, 38, 50, 62, 74, 86].map((x) => (
        <path key={x} d={`M${x} 17 L${x + 1} 38`} />
      ))}
    </g>
  )
}

const FRONT_WALL = 'M2 14 Q50 27 98 14 Q100 40 76 40 L24 40 Q0 40 2 14 Z'

/** The whole basket: inside with a cushion, then the front wall. */
export function BasketBack() {
  const id = useId().replace(/:/g, '')
  return (
    <svg className="companion-basket-svg" viewBox="0 0 100 42" preserveAspectRatio="none" focusable="false">
      <defs>
        <linearGradient id={`${id}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="companion-stop-basket-light" />
          <stop offset="1" className="companion-stop-basket-dark" />
        </linearGradient>
      </defs>
      <ellipse className="companion-basket-inside" cx="50" cy="12" rx="48" ry="11" />
      <ellipse className="companion-basket-cushion" cx="50" cy="14" rx="38" ry="7" />
      <path d={FRONT_WALL} fill={`url(#${id}-wall)`} className="companion-basket-wall" />
      <Weave />
      <path className="companion-basket-rim" d="M2 14 Q50 27 98 14" fill="none" />
    </svg>
  )
}

/** Only the front wall; shown over a sleeping creature. */
export function BasketFront() {
  const id = useId().replace(/:/g, '')
  return (
    <svg className="companion-basket-svg" viewBox="0 0 100 42" preserveAspectRatio="none" focusable="false">
      <defs>
        <linearGradient id={`${id}-wall`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="companion-stop-basket-light" />
          <stop offset="1" className="companion-stop-basket-dark" />
        </linearGradient>
      </defs>
      <path d={FRONT_WALL} fill={`url(#${id}-wall)`} className="companion-basket-wall" />
      <Weave />
      <path className="companion-basket-rim" d="M2 14 Q50 27 98 14" fill="none" />
    </svg>
  )
}

/** A ball of yarn with a loose end. Rotated by its container while it rolls. */
export function YarnBall() {
  const id = useId().replace(/:/g, '')
  return (
    <svg className="companion-toy-svg" viewBox="0 0 32 32" focusable="false">
      <defs>
        <radialGradient id={`${id}-ball`} cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" className="companion-stop-yarn-light" />
          <stop offset="1" className="companion-stop-yarn-dark" />
        </radialGradient>
      </defs>
      <circle cx="16" cy="16" r="14" fill={`url(#${id}-ball)`} className="companion-yarn" />
      <g className="companion-yarn-strands" fill="none">
        <path d="M5 11 Q16 17 27 9" />
        <path d="M3 17 Q16 25 29 15" />
        <path d="M8 5 Q20 12 24 27" />
        <path d="M14 3 Q10 16 17 29" />
      </g>
      <path className="companion-yarn-end" d="M27 22 Q31 26 30 31" fill="none" />
    </svg>
  )
}
