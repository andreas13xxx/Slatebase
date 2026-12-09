/**
 * Drawings of the creatures. Inline SVG, animated with CSS (see `companion.css`):
 * the `data-state` attribute on the root selects the animation, so no frame
 * loop runs in JavaScript for the animation itself.
 *
 * @module companion/CompanionSprite
 */

import { useId, type CSSProperties } from 'react'
import type { CompanionSettings } from '../api'
import type { CompanionState } from './types'
import { AxolotlCurled, AxolotlSide, DogCurled, DogSide, GhostSide, GhostSunk, OwlCurled, OwlSide } from './CompanionSideSprites'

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
      <ellipse className="companion-shadow" cx="32" cy="60.5" rx="20" ry="3" />
      <path className="companion-tail" d="M44 50 C58 48 60 34 52 30" fill="none" strokeWidth="5" strokeLinecap="round" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="46" rx="16" ry="12" />
        <ellipse className="companion-belly" cx="32" cy="50" rx="9" ry="7" />
        <rect className="companion-fill companion-paw companion-paw--a" x="19" y="54" width="8" height="7" rx="3" />
        <rect className="companion-fill companion-paw companion-paw--b" x="37" y="54" width="8" height="7" rx="3" />
        <path className="companion-stripe" d="M20 38 Q23 41 22 45 M44 38 Q41 41 42 45" fill="none" />
      </g>
      <g className="companion-head">
        <path className="companion-fill" d="M17 22 L19 6 L30 15 Z" />
        <path className="companion-fill" d="M47 22 L45 6 L34 15 Z" />
        <path className="companion-ear-inner" d="M20.5 18 L21 10.5 L27 15 Z M43.5 18 L43 10.5 L37 15 Z" />
        <circle className="companion-fill" cx="32" cy="26" r="16" />
        <path className="companion-stripe" d="M32 10.5 L32 15 M27 11.5 L28 15.5 M37 11.5 L36 15.5" fill="none" />
        <ellipse className="companion-gloss" cx="25.5" cy="17.5" rx="6.5" ry="3.4" />
        <circle className="companion-cheek" cx="20" cy="32" r="3" />
        <circle className="companion-cheek" cx="44" cy="32" r="3" />
        <Eyes closed={closedEyes} y={25} />
        <path className="companion-nose" d="M30 31 L34 31 L32 33.5 Z" />
        <path className="companion-line" d="M32 33.5 Q29 37 26 35.5 M32 33.5 Q35 37 38 35.5" fill="none" />
        <path className="companion-line companion-whisker" d="M14 30 L23 31 M14 35 L23 34 M50 30 L41 31 M50 35 L41 34" fill="none" />
      </g>
    </>
  )
}

/** The cat seen from the side, for walking: four legs that swing, head and tail in profile. Faces left. */
function CatSide() {
  return (
    <>
      <ellipse className="companion-shadow" cx="33" cy="60.5" rx="23" ry="3" />
      <path className="companion-tail companion-tail--side" d="M50 40 C61 40 63 28 57 20" fill="none" strokeWidth="5" strokeLinecap="round" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--b companion-leg--far" x="23" y="46" width="6.5" height="14" rx="3.2" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--a companion-leg--far" x="42" y="46" width="6.5" height="14" rx="3.2" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="34" cy="40" rx="19" ry="11" />
        <ellipse className="companion-belly" cx="33" cy="46" rx="12" ry="5" />
        <path className="companion-stripe" d="M30 31 Q32 36 30 41 M38 31 Q40 36 38 41 M46 33 Q47 37 46 41" fill="none" />
      </g>
      <rect className="companion-fill companion-leg companion-leg--a" x="19" y="46" width="7" height="14" rx="3.5" />
      <rect className="companion-fill companion-leg companion-leg--b" x="39" y="46" width="7" height="14" rx="3.5" />
      <g className="companion-head companion-head--side">
        <path className="companion-fill companion-fill--dark" d="M19 21 L24 9 L29 20 Z" />
        <circle className="companion-fill" cx="17" cy="30" r="11.5" />
        <path className="companion-fill" d="M10 22 L10.5 9 L20 18 Z" />
        <path className="companion-ear-inner" d="M12 19 L12.2 12.5 L17 17 Z" />
        <ellipse className="companion-gloss" cx="14" cy="23.5" rx="5.5" ry="3" />
        <ellipse className="companion-belly" cx="10.5" cy="34" rx="5" ry="3.6" />
        <circle className="companion-cheek" cx="17.5" cy="34.5" r="2.4" />
        <g className="companion-eyes">
          <ellipse className="companion-eye" cx="13.5" cy="28.5" rx="2.2" ry="3" />
          <circle className="companion-eye-shine" cx="12.8" cy="27.3" r="0.9" />
        </g>
        <path className="companion-nose" d="M6.2 31.5 L9.8 31 L8.2 33.6 Z" />
        <path className="companion-line" d="M8.2 33.6 Q9 36.5 12 36 M8.2 33.6 Q7 36.5 4.5 35.8" fill="none" />
        <path className="companion-line companion-whisker" d="M9 33 L1.5 31.5 M9 34.5 L1.5 36" fill="none" />
      </g>
    </>
  )
}

/** The cat curled up asleep, as in a basket: round body, head on the paws, tail around. Faces left. */
function CatCurled() {
  return (
    <>
      <ellipse className="companion-shadow" cx="32" cy="59" rx="27" ry="4" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="33" cy="45" rx="25" ry="14" />
        <ellipse className="companion-gloss" cx="38" cy="36" rx="10" ry="3.6" />
        <path className="companion-stripe" d="M36 32 Q38 37 36 42 M44 33 Q46 38 44 43 M52 36 Q53 40 52 44" fill="none" />
        <path className="companion-tail companion-tail--curled" d="M54 52 C50 61 26 62 13 55" fill="none" strokeWidth="6" strokeLinecap="round" />
        <ellipse className="companion-fill companion-paw" cx="17" cy="55" rx="6" ry="3.6" />
      </g>
      <g className="companion-head companion-head--curled">
        <path className="companion-fill" d="M9 40 L9 27 L19 35 Z" />
        <path className="companion-fill companion-fill--dark" d="M20 34 L26 25 L29 37 Z" />
        <circle className="companion-fill" cx="19" cy="45" r="11" />
        <path className="companion-ear-inner" d="M11 37.5 L11 30.5 L16.5 35 Z" />
        <ellipse className="companion-gloss" cx="16" cy="39" rx="5" ry="2.6" />
        <circle className="companion-cheek" cx="14" cy="49" r="2.4" />
        <g className="companion-eyes companion-eyes--closed">
          <path className="companion-line" d="M10.5 44.5 Q13.5 47.5 17 44.5" fill="none" />
        </g>
        <path className="companion-nose" d="M8.5 48.2 L12 48 L10.2 50.4 Z" />
      </g>
    </>
  )
}

function Dog({ closedEyes }: { closedEyes: boolean }) {
  return (
    <>
      <ellipse className="companion-shadow" cx="32" cy="60.5" rx="20" ry="3" />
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
        <ellipse className="companion-gloss" cx="25.5" cy="17.5" rx="6" ry="3.2" />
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
      <ellipse className="companion-shadow" cx="32" cy="61" rx="18" ry="2.8" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="32" cy="38" rx="19" ry="21" />
        <ellipse className="companion-gloss" cx="24" cy="26" rx="7" ry="4" />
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
      <ellipse className="companion-shadow" cx="32" cy="60.5" rx="21" ry="3" />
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
        <ellipse className="companion-gloss" cx="25" cy="21" rx="6.5" ry="3.2" />
        <Eyes closed={closedEyes} y={26} />
        <path className="companion-line" d="M27 34 Q32 38 37 34" fill="none" />
      </g>
    </>
  )
}

function Ghost({ closedEyes }: { closedEyes: boolean }) {
  return (
    <g className="companion-body companion-ghost">
      <ellipse className="companion-shadow companion-shadow--ghost" cx="32" cy="62" rx="16" ry="2.4" />
      <path
        className="companion-ghost-fill"
        d="M10 56 L10 30 C10 14 20 6 32 6 C44 6 54 14 54 30 L54 56 L47 50 L40 57 L32 50 L24 57 L17 50 Z"
      />
      <ellipse className="companion-gloss" cx="23" cy="17" rx="7" ry="4" />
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
      <circle className="companion-eye-shine" cx="23.9" cy={y - 1.6} r="1.1" />
      <circle className="companion-eye-shine" cx="37.9" cy={y - 1.6} r="1.1" />
    </g>
  )
}

/** One creature in one state. Decorative: hidden from assistive technology. */
export function CompanionSprite({ creature, state, facing, customSrc = null }: CompanionSpriteProps) {
  const id = useId().replace(/:/g, '')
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
  const isCat = creature !== 'ghost' && creature !== 'dog' && creature !== 'owl' && creature !== 'axolotl'
  const sideView = state === 'walk' || state === 'play' || state === 'toy'
  const curled = state === 'sleep'
  // Gradients give the shapes volume; every shape gets its own highlight (bounding-box units).
  const shading = { '--fur': `url(#${id}-fur)`, '--belly': `url(#${id}-belly)`, '--ghost': `url(#${id}-ghost)` } as CSSProperties
  return (
    <svg
      className={`companion-sprite companion-sprite--${creature}`}
      data-state={state}
      data-facing={facing}
      data-view={sideView ? 'side' : curled ? 'curled' : 'front'}
      style={shading}
      viewBox="0 0 64 64"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-fur`} cx="0.35" cy="0.28" r="0.85">
          <stop offset="0" className="companion-stop-fur-0" />
          <stop offset="0.55" className="companion-stop-fur-1" />
          <stop offset="1" className="companion-stop-fur-2" />
        </radialGradient>
        <radialGradient id={`${id}-belly`} cx="0.4" cy="0.3" r="0.8">
          <stop offset="0" className="companion-stop-belly-0" />
          <stop offset="1" className="companion-stop-belly-1" />
        </radialGradient>
        <linearGradient id={`${id}-ghost`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="companion-stop-ghost-0" />
          <stop offset="1" className="companion-stop-ghost-1" />
        </linearGradient>
      </defs>
      {isCat && !sideView && !curled && <Cat closedEyes={closedEyes} />}
      {isCat && sideView && <CatSide />}
      {isCat && curled && <CatCurled />}
      {creature === 'ghost' && (sideView ? <GhostSide /> : curled ? <GhostSunk /> : <Ghost closedEyes={closedEyes} />)}
      {creature === 'dog' && (sideView ? <DogSide /> : curled ? <DogCurled /> : <Dog closedEyes={closedEyes} />)}
      {creature === 'owl' && (sideView ? <OwlSide /> : curled ? <OwlCurled /> : <Owl closedEyes={closedEyes} />)}
      {creature === 'axolotl' && (sideView ? <AxolotlSide /> : curled ? <AxolotlCurled /> : <Axolotl closedEyes={closedEyes} />)}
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
