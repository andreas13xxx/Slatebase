// Creates a file only if nothing exists at the target yet. A check-then-rename sequence cannot do
// that: two requests that both saw "free" would both rename, and the second silently replaces the first.

import { link, open, unlink, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { isNodeError } from './fs-utils.js'

/** Errors of `link()` that mean "this filesystem cannot hard-link" (exFAT, some network shares), not "target exists". */
const LINK_UNSUPPORTED = new Set(['EPERM', 'ENOSYS', 'EOPNOTSUPP', 'EXDEV', 'EACCES'])

/**
 * Writes `data` to `target` atomically (readers never see a partial file) and only if `target` does
 * not exist. Returns `false` if it exists (nothing is changed), `true` if the file was created.
 * The parent directory must exist.
 *
 * shortcut: on a filesystem without hard links the fallback writes the target directly with the `wx`
 * flag (still exclusive, but a reader can see a partial file while it is written).
 */
export async function writeFileExclusive(target: string, data: string | Buffer): Promise<boolean> {
  const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(temp, data)
  try {
    await link(temp, target)
    return true
  } catch (error: unknown) {
    const code = isNodeError(error) ? error.code : undefined
    if (code === 'EEXIST') return false
    if (code === undefined || !LINK_UNSUPPORTED.has(code)) throw error
    try {
      const handle = await open(target, 'wx')
      try {
        await handle.writeFile(data)
      } catch (writeError: unknown) {
        // Do not leave a half file behind: every later create would report "exists"
        await handle.close().catch(() => undefined)
        await unlink(target).catch(() => undefined)
        throw writeError
      }
      await handle.close()
      return true
    } catch (fallbackError: unknown) {
      if (isNodeError(fallbackError) && fallbackError.code === 'EEXIST') return false
      throw fallbackError
    }
  } finally {
    await unlink(temp).catch(() => undefined)
  }
}
