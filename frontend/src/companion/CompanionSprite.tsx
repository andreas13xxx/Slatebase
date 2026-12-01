/**
 * Drawings of the creatures. Inline SVG, animated with CSS (see `companion.css`):
 * the `data-state` attribute on the root selects the animation, so no frame
 * loop runs in JavaScript for the animation itself.
 *
 * @module companion/CompanionSprite
 */

import type { CompanionSettings } from '../api'
import type { CompanionState } from './types'

/** Props of {@link CompanionSprite}. */
export interface CompanionSpriteProps {
  creature: CompanionSettings['creature']
  state: CompanionState
  facing: 'left' | 'right'
  /** Checked drawing (data URL) of a vault creature; without it a custom creature is drawn as the cat. */
  customSrc?: string | null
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

function Dog({ closedEyes }: { closedEyes: boolean }) {
  return (
    <>
      <path className="companion-tail" d="M46 48 C58 44 58 34 54 30" fill="none" strokeWidth="5" strokeLinecap="round" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="46" rx="17" ry="12" />
        <ellipse className="companion-belly" cx="32" cy="50" rx="9" ry="7" />
        <rect className="companion-fill companion-paw companion-paw--a" x="19" y="54" width="8" height="7" rx="3" />
        <rect className="companion-fill companion-paw companion-paw--b" x="37" y="54" width="8" height="7" rx="3" />
      </g>
      <g className="companion-head">
        <ellipse className="companion-ear" cx="16" cy="24" rx="6" ry="11" />
        <ellipse className="companion-ear" cx="48" cy="24" rx="6" ry="11" />
        <circle className="companion-fill" cx="32" cy="26" r="15" />
        <ellipse className="companion-belly" cx="32" cy="33" rx="8" ry="6" />
        <Eyes closed={closedEyes} y={24} />
        <ellipse className="companion-nose" cx="32" cy="30" rx="3.5" ry="2.5" />
        <path className="companion-line" d="M32 32 L32 35 M28 36 Q32 39 36 36" fill="none" />
      </g>
    </>
  )
}

function Owl({ closedEyes }: { closedEyes: boolean }) {
  return (
    <>
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="38" rx="19" ry="21" />
        <ellipse className="companion-belly" cx="32" cy="44" rx="12" ry="14" />
        <path className="companion-line" d="M26 42 Q32 46 38 42 M26 49 Q32 53 38 49" fill="none" />
        <rect className="companion-fill companion-paw companion-paw--a" x="22" y="57" width="7" height="5" rx="2" />
        <rect className="companion-fill companion-paw companion-paw--b" x="35" y="57" width="7" height="5" rx="2" />
      </g>
      <g className="companion-head">
        <path className="companion-fill" d="M14 20 L16 6 L27 14 Z" />
        <path className="companion-fill" d="M50 20 L48 6 L37 14 Z" />
        <circle className="companion-eye-ring" cx="24" cy="24" r="8" />
        <circle className="companion-eye-ring" cx="40" cy="24" r="8" />
        {closedEyes ? (
          <g className="companion-eyes companion-eyes--closed">
            <path className="companion-line" d="M20 24 Q24 27 28 24" fill="none" />
            <path className="companion-line" d="M36 24 Q40 27 44 24" fill="none" />
          </g>
        ) : (
          <g className="companion-eyes">
            <circle className="companion-eye" cx="24" cy="24" r="3.5" />
            <circle className="companion-eye" cx="40" cy="24" r="3.5" />
          </g>
        )}
        <path className="companion-beak" d="M29 29 L35 29 L32 35 Z" />
      </g>
    </>
  )
}

function Axolotl({ closedEyes }: { closedEyes: boolean }) {
  return (
    <>
      <path className="companion-tail" d="M44 52 C58 54 60 44 56 38" fill="none" strokeWidth="6" strokeLinecap="round" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="48" rx="18" ry="10" />
        <ellipse className="companion-belly" cx="32" cy="51" rx="10" ry="6" />
        <rect className="companion-fill companion-paw companion-paw--a" x="17" y="53" width="8" height="7" rx="3" />
        <rect className="companion-fill companion-paw companion-paw--b" x="39" y="53" width="8" height="7" rx="3" />
      </g>
      <g className="companion-head">
        <path className="companion-gill" d="M16 22 L6 16 M16 27 L5 27 M16 32 L6 38 M48 22 L58 16 M48 27 L59 27 M48 32 L58 38" />
        <ellipse className="companion-fill" cx="32" cy="28" rx="17" ry="14" />
        <Eyes closed={closedEyes} y={26} />
        <path className="companion-line" d="M27 34 Q32 38 37 34" fill="none" />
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
export function CompanionSprite({ creature, state, facing, customSrc = null }: CompanionSpriteProps) {
  const closedEyes = state === 'sleep'
  if (customSrc !== null && creature.startsWith('custom-')) {
    // A drawing from the vault is shown as an image only: a browser runs no script inside `<img>`.
    return (
      <img
        className="companion-sprite companion-sprite--custom"
        data-state={state}
        data-facing={facing}
        src={customSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    )
  }
  return (
    <svg
      className={`companion-sprite companion-sprite--${creature}`}
      data-state={state}
      data-facing={facing}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      {creature !== 'ghost' && creature !== 'dog' && creature !== 'owl' && creature !== 'axolotl' && (
        <Cat closedEyes={closedEyes} />
      )}
      {creature === 'ghost' && <Ghost closedEyes={closedEyes} />}
      {creature === 'dog' && <Dog closedEyes={closedEyes} />}
      {creature === 'owl' && <Owl closedEyes={closedEyes} />}
      {creature === 'axolotl' && <Axolotl closedEyes={closedEyes} />}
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
