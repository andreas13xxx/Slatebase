/**
 * Which feature currently holds the microphone. Dictation and the audio recorder
 * each own a recorder, but only one of them may record at a time.
 */
export type RecordingOwner = 'dictation' | 'audio-recorder'

let owner: RecordingOwner | null = null

/** Claims the microphone. Returns false when the other feature already holds it. */
export function claimMicrophone(next: RecordingOwner): boolean {
  if (owner !== null && owner !== next) return false
  owner = next
  return true
}

/** Releases the microphone if `current` holds it. */
export function releaseMicrophone(current: RecordingOwner): void {
  if (owner === current) owner = null
}

/** The feature holding the microphone, or null. */
export function microphoneOwner(): RecordingOwner | null {
  return owner
}
