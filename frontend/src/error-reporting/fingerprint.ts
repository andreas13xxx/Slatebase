const FRAME_FILE = /([^\s()@]+?\.(?:m?js|tsx?|jsx))(?::\d+)*/
const EXTENSION_URL = /(?:chrome|moz|safari|safari-web)-extension:\/\//

/** Replaces the parts of a message that change between occurrences (numbers, ids, long strings). */
export function normalizeMessage(message: string): string {
  return message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<hex>')
    .replace(/"[^"]{40,}"/g, '"<long>"')
    .replace(/'[^']{40,}'/g, "'<long>'")
    .replace(/\d+/g, 'N')
}

/** All stack lines that look like a frame (`at f (file:1:2)` or `f@file:1:2`). */
function frames(stack: string): string[] {
  return stack.split('\n').filter((line) => FRAME_FILE.test(line))
}

/** True when every frame of the stack comes from a browser extension (not our code). */
export function isExtensionOnlyStack(stack: string): boolean {
  const list = frames(stack)
  return list.length > 0 && list.every((line) => EXTENSION_URL.test(line))
}

/**
 * Name of the file of the first frame that is neither a library nor an extension. Content hashes
 * and query strings are removed so the value survives a new build.
 */
export function firstOwnFrame(stack: string | undefined): string {
  if (stack === undefined) return ''
  for (const line of frames(stack)) {
    if (EXTENSION_URL.test(line) || line.includes('node_modules')) continue
    const match = FRAME_FILE.exec(line)
    const file = match?.[1]
    if (file === undefined) continue
    const base = file.split('/').pop() ?? file
    return base.split('?')[0]?.replace(/-[A-Za-z0-9_-]{8}(?=\.m?js$)/, '') ?? base
  }
  return ''
}

/** 53-bit string hash (cyrb53), returned as 12 hex characters. */
export function hash(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const value = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return value.toString(16).padStart(12, '0').slice(-12)
}

/** Fingerprint of a report: kind + normalized message + first own stack frame. */
export function fingerprint(kind: string, message: string, stack: string | undefined): string {
  return hash(`${kind}|${normalizeMessage(message)}|${firstOwnFrame(stack)}`)
}
