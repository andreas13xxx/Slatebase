/**
 * Profile drawings of the dog, owl, axolotl and ghost, for walking and playing
 * (the cat's own is in `CompanionSprite.tsx`). All face left; the sprite root
 * mirrors them for right. Legs use the shared `companion-leg--a/b` classes, so
 * the swing animation in `companion.css` moves them like the cat's.
 *
 * @module companion/CompanionSideSprites
 */

/** The dog from the side: four swinging legs, floppy ear, snout, wagging tail. */
export function DogSide() {
  return (
    <>
      <ellipse className="companion-shadow" cx="33" cy="60.5" rx="23" ry="3" />
      <path className="companion-tail companion-tail--side" d="M51 38 C59 37 61 28 57 22" fill="none" strokeWidth="5" strokeLinecap="round" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--b companion-leg--far" x="23" y="46" width="6.5" height="14" rx="3.2" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--a companion-leg--far" x="42" y="46" width="6.5" height="14" rx="3.2" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="34" cy="40" rx="19" ry="11" />
        <ellipse className="companion-belly" cx="33" cy="46" rx="12" ry="5" />
      </g>
      <rect className="companion-fill companion-leg companion-leg--a" x="19" y="46" width="7" height="14" rx="3.5" />
      <rect className="companion-fill companion-leg companion-leg--b" x="39" y="46" width="7" height="14" rx="3.5" />
      <g className="companion-head companion-head--side">
        <circle className="companion-fill" cx="19" cy="29" r="11.5" />
        <ellipse className="companion-belly" cx="9" cy="34" rx="7.5" ry="5" />
        <ellipse className="companion-gloss" cx="16" cy="22" rx="5.5" ry="3" />
        <ellipse className="companion-nose" cx="3.5" cy="31.5" rx="2.8" ry="2.3" />
        <path className="companion-line" d="M4.5 36 Q9 38.5 13 36" fill="none" />
        <g className="companion-eyes">
          <ellipse className="companion-eye" cx="14.5" cy="26.5" rx="2.1" ry="2.9" />
          <circle className="companion-eye-shine" cx="13.8" cy="25.3" r="0.9" />
        </g>
        <ellipse className="companion-ear" cx="24" cy="31" rx="5" ry="10" />
      </g>
    </>
  )
}

/** The owl from the side: upright body, wing, beak to the left, two feet that hop. */
export function OwlSide() {
  return (
    <>
      <ellipse className="companion-shadow" cx="33" cy="61" rx="19" ry="2.8" />
      <path className="companion-fill companion-fill--dark" d="M44 50 L55 61 L40 58 Z" />
      <rect className="companion-beak companion-leg companion-leg--b" x="35" y="56" width="5" height="6" rx="2" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="34" cy="38" rx="17" ry="20" />
        <ellipse className="companion-belly" cx="27" cy="43" rx="9" ry="13" />
        <path className="companion-line" d="M22 41 Q27 44 32 41 M22 48 Q27 51 32 48" fill="none" />
        <ellipse className="companion-fill companion-fill--dark" cx="40" cy="40" rx="8" ry="14" />
      </g>
      <rect className="companion-beak companion-leg companion-leg--a" x="25" y="56" width="5" height="6" rx="2" />
      <g className="companion-head companion-head--side">
        <path className="companion-fill" d="M27 17 L32 4 L38 16 Z" />
        <circle className="companion-fill" cx="27" cy="24" r="12" />
        <ellipse className="companion-gloss" cx="29" cy="15" rx="5.5" ry="3" />
        <circle className="companion-eye-ring" cx="21" cy="23" r="7" />
        <g className="companion-eyes">
          <circle className="companion-eye" cx="20" cy="23" r="3.2" />
        </g>
        <path className="companion-beak" d="M14.5 25 L7 28 L14.5 31 Z" />
      </g>
    </>
  )
}

/** The axolotl from the side: long body, four stubby legs, tail fin, gills fanning backwards. */
export function AxolotlSide() {
  return (
    <>
      <ellipse className="companion-shadow" cx="34" cy="60.5" rx="24" ry="3" />
      <path className="companion-tail companion-tail--side" d="M50 48 C60 49 63 41 59 35" fill="none" strokeWidth="6" strokeLinecap="round" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--b companion-leg--far" x="24" y="52" width="6" height="8" rx="3" />
      <rect className="companion-fill companion-fill--dark companion-leg companion-leg--a companion-leg--far" x="42" y="52" width="6" height="8" rx="3" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="34" cy="46" rx="20" ry="9.5" />
        <ellipse className="companion-belly" cx="33" cy="51" rx="13" ry="4.5" />
      </g>
      <rect className="companion-fill companion-leg companion-leg--a" x="18" y="52" width="6.5" height="8" rx="3.2" />
      <rect className="companion-fill companion-leg companion-leg--b" x="37" y="52" width="6.5" height="8" rx="3.2" />
      <g className="companion-head companion-head--side">
        <path className="companion-gill" d="M22 33 L28 22 M25 36 L33 27 M26 40 L35 34" />
        <ellipse className="companion-fill" cx="16" cy="40" rx="13" ry="11" />
        <ellipse className="companion-gloss" cx="14" cy="33" rx="5.5" ry="2.8" />
        <circle className="companion-cheek" cx="20" cy="44" r="2.4" />
        <g className="companion-eyes">
          <ellipse className="companion-eye" cx="10" cy="37" rx="2" ry="2.8" />
          <circle className="companion-eye-shine" cx="9.4" cy="35.9" r="0.85" />
        </g>
        <path className="companion-line" d="M3.5 44 Q8.5 47.5 13.5 44" fill="none" />
      </g>
    </>
  )
}

/** The ghost gliding: no legs, a trailing hem, one eye and one arm reaching ahead. */
export function GhostSide() {
  return (
    <g className="companion-body companion-ghost companion-ghost--side">
      <ellipse className="companion-shadow companion-shadow--ghost" cx="34" cy="62" rx="16" ry="2.4" />
      <path
        className="companion-ghost-fill"
        d="M17 56 L17 30 C17 14 25 6 35 6 C47 6 54 14 54 30 L58 56 L50 51 L43 58 L35 51 L27 58 Z"
      />
      <ellipse className="companion-gloss" cx="27" cy="17" rx="6.5" ry="3.8" />
      <ellipse className="companion-arm companion-arm--a" cx="14" cy="38" rx="6" ry="3" />
      <g className="companion-eyes">
        <ellipse className="companion-eye companion-eye--ghost" cx="25" cy="28" rx="2.8" ry="4" />
        <circle className="companion-eye-shine" cx="24" cy="26.5" r="1.1" />
      </g>
      <ellipse className="companion-mouth" cx="21" cy="38.5" rx="2.4" ry="2.2" />
    </g>
  )
}

/*
 * Curled-up sleeping poses (the cat's is in `CompanionSprite.tsx`). All face left, fit the
 * cat's footprint (about x 8-58, y 27-61) so they lie in the basket the same way, and use the
 * `companion-head--curled` class so the sleep rule does not tip the head.
 */

/** The dog asleep in a ring: round body, head on the front paws, floppy ear, tail laid around. */
export function DogCurled() {
  return (
    <>
      <ellipse className="companion-shadow" cx="32" cy="59" rx="27" ry="4" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="33" cy="45" rx="25" ry="14" />
        <ellipse className="companion-gloss" cx="40" cy="36" rx="10" ry="3.6" />
        <path className="companion-tail companion-tail--curled" d="M54 52 C50 61 26 62 13 55" fill="none" strokeWidth="6" strokeLinecap="round" />
        <ellipse className="companion-fill companion-paw" cx="15" cy="56" rx="6.5" ry="3.6" />
      </g>
      <g className="companion-head companion-head--curled">
        <circle className="companion-fill" cx="19" cy="45" r="11" />
        <ellipse className="companion-belly" cx="12" cy="49" rx="6.5" ry="4.6" />
        <ellipse className="companion-gloss" cx="17" cy="38" rx="5" ry="2.6" />
        <ellipse className="companion-ear" cx="26" cy="46" rx="4.5" ry="8.5" transform="rotate(-12 26 46)" />
        <g className="companion-eyes companion-eyes--closed">
          <path className="companion-line" d="M11.5 43 Q14.5 46 18 43" fill="none" />
        </g>
        <ellipse className="companion-nose" cx="7.2" cy="48.6" rx="2.6" ry="2.1" />
      </g>
    </>
  )
}

/** The owl asleep: a round ball of feathers, head tucked against the wing, eyes shut. */
export function OwlCurled() {
  return (
    <>
      <ellipse className="companion-shadow" cx="32" cy="59" rx="24" ry="3.6" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="33" cy="45" rx="23" ry="15" />
        <ellipse className="companion-gloss" cx="38" cy="35" rx="9" ry="3.4" />
        <ellipse className="companion-fill companion-fill--dark" cx="40" cy="47" rx="14" ry="9" />
        <path className="companion-line" d="M32 46 Q38 50 44 46 M34 52 Q40 56 46 52" fill="none" />
        <rect className="companion-beak" x="20" y="56" width="6" height="4" rx="2" />
        <rect className="companion-beak" x="29" y="57" width="6" height="4" rx="2" />
      </g>
      <g className="companion-head companion-head--curled">
        <path className="companion-fill" d="M10 38 L12 27 L20 33 Z" />
        <path className="companion-fill" d="M30 34 L28 27 L22 32 Z" />
        <circle className="companion-fill" cx="20" cy="43" r="11" />
        <circle className="companion-eye-ring" cx="16" cy="42" r="6" />
        <g className="companion-eyes companion-eyes--closed">
          <path className="companion-line" d="M12.5 42 Q16 45 19.5 42" fill="none" />
        </g>
        <path className="companion-beak" d="M10.5 45 L5.5 47.5 L11 49.5 Z" />
      </g>
    </>
  )
}

/** The axolotl asleep: a low, flat body bent into a C, head resting on the tail, gills laid back. */
export function AxolotlCurled() {
  return (
    <>
      <ellipse className="companion-shadow" cx="33" cy="59.5" rx="26" ry="3.6" />
      <g className="companion-body">
        <ellipse className="companion-fill" cx="35" cy="45" rx="22" ry="13" />
        <ellipse className="companion-belly" cx="36" cy="52" rx="14" ry="5" />
        <ellipse className="companion-gloss" cx="41" cy="37" rx="9" ry="3" />
        <path className="companion-tail companion-tail--curled" d="M52 52 C48 61 28 62 17 58" fill="none" strokeWidth="6" strokeLinecap="round" />
      </g>
      <g className="companion-head companion-head--curled">
        <path className="companion-gill" d="M22 33 L30 24 M25 37 L34 29 M26 41 L35 35" />
        <ellipse className="companion-fill" cx="17" cy="44" rx="12.5" ry="11.5" />
        <ellipse className="companion-gloss" cx="15" cy="37" rx="5" ry="2.4" />
        <circle className="companion-cheek" cx="21" cy="48" r="2.2" />
        <g className="companion-eyes companion-eyes--closed">
          <path className="companion-line" d="M8.5 42 Q11.5 45 14.5 42" fill="none" />
        </g>
        <path className="companion-line" d="M5.5 48 Q9.5 50.5 13 48" fill="none" />
      </g>
    </>
  )
}
/** The ghost asleep: sunk together into a low, soft mound that still hovers a little, eyes shut. */
export function GhostSunk() {
  return (
    <g className="companion-body companion-ghost companion-ghost--sunk">
      <ellipse className="companion-shadow companion-shadow--ghost" cx="32" cy="62" rx="20" ry="2.6" />
      <path
        className="companion-ghost-fill"
        d="M7 56 L7 46 C7 34 17 27 30 27 C44 27 57 34 57 46 L57 56 L49 51 L41 57 L32 51 L23 57 L15 51 Z"
      />
      <ellipse className="companion-gloss" cx="22" cy="35" rx="7" ry="3.2" />
      <g className="companion-eyes companion-eyes--closed">
        <path className="companion-line" d="M17 44 Q20.5 47.5 24 44" fill="none" />
        <path className="companion-line" d="M33 44 Q36.5 47.5 40 44" fill="none" />
      </g>
      <ellipse className="companion-mouth" cx="28.5" cy="50" rx="2.2" ry="1.8" />
    </g>
  )
}
