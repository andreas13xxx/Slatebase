/**
 * Avatar cache of the WhatsApp view: profile pictures are fetched with the session, a few at a time,
 * and each chat is asked once per page load, so a long chat list does not flood the server.
 *
 * @module components/whatsapp/avatar-cache
 */
import type { IApiClient } from '../../api'

const MAX_PARALLEL = 4
/** Result per chat for this page load: an object URL, or `null` for "no picture". */
export const settled = new Map<string, string | null>()
const waiting: Array<() => void> = []
/** Requests that are still on their way, so several mounts of one sender share one fetch (and one object URL). */
const inflight = new Map<string, Promise<string | null>>()
let running = 0

function next(): void {
  while (running < MAX_PARALLEL) {
    const start = waiting.shift()
    if (!start) return
    running++
    start()
  }
}

/** Asks for a picture when a slot is free; the answer is remembered, a failure is not (it is retried on the next mount). */
export function loadAvatar(api: IApiClient, chatId: string): Promise<string | null> {
  const pending = inflight.get(chatId)
  if (pending) return pending
  const promise = new Promise<string | null>((resolve, reject) => {
    waiting.push(() => {
      api.fetchWhatsAppAvatar(chatId)
        .then((blob) => {
          const url = blob ? URL.createObjectURL(blob) : null
          settled.set(chatId, url)
          resolve(url)
        })
        .catch(reject)
        .finally(() => { running--; next() })
    })
    next()
  })
  inflight.set(chatId, promise)
  const done = () => { inflight.delete(chatId) }
  promise.then(done, done)
  return promise
}

/** Forgets what was fetched (tests, and a new session). */
export function resetWhatsAppAvatars(): void {
  for (const url of settled.values()) if (url) URL.revokeObjectURL(url)
  settled.clear()
  inflight.clear()
}


/** Drops what is known of one chat's picture (it changed on the phone), so the next mount asks the server again. */
export function forgetAvatar(chatId: string): void {
  const url = settled.get(chatId)
  if (url) URL.revokeObjectURL(url)
  settled.delete(chatId)
  inflight.delete(chatId)
}
