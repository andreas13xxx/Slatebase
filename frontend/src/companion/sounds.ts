/**
 * Short sounds of the companion, synthesised with the Web Audio API.
 *
 * No audio files, so nothing to download or license. Off unless the user
 * switches it on. A browser only lets audio start after a user gesture; before
 * that, `play` quietly does nothing.
 *
 * @module companion/sounds
 */

/** Which cue to play. */
export type SoundCue = 'remind' | 'happy'

/** Notes of a cue: frequency in Hz and length in seconds. */
export const CUES: Record<SoundCue, ReadonlyArray<readonly [number, number]>> = {
  remind: [[660, 0.12], [880, 0.18]],
  happy: [[523, 0.1], [659, 0.1], [784, 0.2]],
}

let context: AudioContext | null = null

/** Plays a cue at `volume` (0 to 1). Never throws; silence when audio is unavailable. */
export function playCue(cue: SoundCue, volume: number): void {
  const level = Math.min(1, Math.max(0, volume))
  if (level === 0 || typeof AudioContext === 'undefined') return
  try {
    context ??= new AudioContext()
    const ctx = context
    if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
    let at = ctx.currentTime
    for (const [freq, length] of CUES[cue]) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      // A short fade in and out avoids clicks; the peak stays low (0.25 of full scale at most).
      gain.gain.setValueAtTime(0, at)
      gain.gain.linearRampToValueAtTime(level * 0.25, at + 0.015)
      gain.gain.linearRampToValueAtTime(0, at + length)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at)
      osc.stop(at + length + 0.02)
      at += length
    }
  } catch {
    // No audio device or a blocked context: the companion stays quiet.
  }
}
