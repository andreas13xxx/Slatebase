/**
 * Whether a server-supplied redirect target is an http(s) URL. The consent page follows the
 * server's answer with `location.assign`; this keeps a `javascript:` or `data:` URL out even if
 * the answer were ever wrong.
 */
export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}
