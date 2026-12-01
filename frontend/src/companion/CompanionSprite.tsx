/**
 * Drawings of the creatures. Inline SVG, animated with CSS (see `companion.css`):
 * the `data-state` attribute on the root selects the animation, so no frame
 * loop runs in JavaScript for the animation itself.
 *
 * @module companion/CompanionSprite
 */

import type { CompanionState } from './types'

/** Props of {@link CompanionSprite}. */
export interface CompanionSpriteProps {
  creature: 'cat' | 'ghost'
  state: CompanionState
  facing: 'left' | 'right'
}

function Cat({ closedEyes }: { closedEyes: boolean }) {
  return (
    <>
      <path className="companion-tail" d="M44 50 C58 48 60 34 52 30" fill="none" strokeWidth="5" strokeLinecap="round" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="46" rx="16" ry="12" />
        <ellipse className="companion-belly" cx="32" cy="50" rx="9" ry="7" />
        <rect className="companion-fill companion-paw companion-paw--a" x="19" y="54" width="8" height="7" rx="3" />
        <rect className="companion-fill companion-paw companion-paw--b" x="37" y="54" width="8" height="7" rx="3" />
      </g>
      <g className="companion-head">
        <path className="companion-fill" d="M17 22 L19 6 L30 15 Z" />
        <path className="companion-fill" d="M47 22 L45 6 L34 15 Z" />
        <circle className="companion-fill" cx="32" cy="26" r="16" />
        <Eyes closed={closedEyes} y={25} />
        <path className="companion-nose" d="M30 31 L34 31 L32 33.5 Z" />
        <path className="companion-line" d="M32 33.5 Q29 37 26 35.5 M32 33.5 Q35 37 38 35.5" fill="none" />
        <path className="companion-line" d="M14 30 L23 31 M14 35 L23 34 M50 30 L41 31 M50 35 L41 34" fill="none" />
      </g>
    </>
  )
}

function Ghost({ closedEyes }: { closedEyes: boolean }) {
  return (
    <g className="companion-body companion-ghost">
      <path
        className="companion-ghost-fill"
        d="M10 56 L10 30 C10 14 20 6 32 6 C44 6 54 14 54 30 L54 56 L47 50 L40 57 L32 50 L24 57 L17 50 Z"
      />
      <ellipse className="companion-arm companion-arm--a" cx="9" cy="38" rx="5" ry="3" />
      <ellipse className="companion-arm companion-arm--b" cx="55" cy="38" rx="5" ry="3" />
      <Eyes closed={closedEyes} y={28} ghost />
      <ellipse className="companion-mouth" cx="32" cy="39" rx="3" ry="2.5" />
    </g>
  )
}

function Eyes({ closed, y, ghost = false }: { closed: boolean; y: number; ghost?: boolean }) {
  const cls = ghost ? 'companion-eye companion-eye--ghost' : 'companion-eye'
  if (closed) {
    return (
      <g className="companion-eyes companion-eyes--closed">
        <path className="companion-line" d={`M22 ${y} Q25 ${y + 3} 28 ${y}`} fill="none" />
        <path className="companion-line" d={`M36 ${y} Q39 ${y + 3} 42 ${y}`} fill="none" />
      </g>
    )
  }
  return (
    <g className="companion-eyes">
      <ellipse className={cls} cx="25" cy={y} rx="3" ry="4" />
      <ellipse className={cls} cx="39" cy={y} rx="3" ry="4" />
    </g>
  )
}

/** One creature in one state. Decorative: hidden from assistive technology. */
export function CompanionSprite({ creature, state, facing }: CompanionSpriteProps) {
  const closedEyes = state === 'sleep'
  return (
    <svg
      className={`companion-sprite companion-sprite--${creature}`}
      data-state={state}
      data-facing={facing}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      {creature === 'cat' ? <Cat closedEyes={closedEyes} /> : <Ghost closedEyes={closedEyes} />}
      {state === 'sleep' && (
        <g className="companion-zzz">
          <text x="44" y="14" fontSize="10">z</text>
          <text x="50" y="8" fontSize="8">z</text>
        </g>
      )}
      {state === 'happy' && (
        <g className="companion-hearts">
          <path className="companion-heart" d="M50 12 c-2-4-8-1-5 3 l5 5 l5-5 c3-4-3-7-5-3z" />
        </g>
      )}
    </svg>
  )
}
