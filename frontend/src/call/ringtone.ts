/**
 * Ringtone of an incoming call, synthesised with the Web Audio API (no audio files).
 *
 * A browser only lets audio start after a user gesture. If the user has not touched the
 * page yet, the tone stays silent; the ringing dialog still shows.
 *
 * @module call/ringtone
 */

/** Pause between two rings, in milliseconds. */
export const RING_INTERVAL_MS = 2500

/** One ring: two short notes, frequency in Hz and length in seconds. */
export const RING_NOTES: ReadonlyArray<readonly [number, number]> = [[440, 0.25], [554, 0.35]]

let context: AudioContext | null = null

function playRing(): void {
  if (typeof AudioContext === 'undefined') return
  try {
    context ??= new AudioContext()
    const ctx = context
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    let at = ctx.currentTime
    for (const [freq, length] of RING_NOTES) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(0.2, at + 0.02)
      gain.gain.linearRampToValueAtTime(0, at + length)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at)
      osc.stop(at + length + 0.02)
      at += length
    }
  } catch {
    // No audio device or a blocked context: the call rings without sound.
  }
}

/**
 * Starts ringing and repeats until the returned function is called.
 *
 * @returns A function that stops the ringtone.
 */
export function startRingtone(): () => void {
  playRing()
  const timer = setInterval(playRing, RING_INTERVAL_MS)
  return () => { clearInterval(timer) }
}
