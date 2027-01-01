// JsonFileStore — shared atomic-write JSON persistence with per-path serialization.
//
// Consolidates the read/parse/validate → mutate → atomic-write (temp + rename)
// pattern duplicated across the per-module stores (feature toggles, preferences,
// vault config, MCP tokens, unread counts). Every read-modify-write cycle for a
// given path runs inside an AsyncMutex, so two near-simultaneous callers can no
// longer race a stale read against each other's write (lost updates) or land
// their renames out of order (stale data winning on disk).

import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { AsyncMutex, KeyedMutex } from './async-mutex.js'
import { isNodeError } from './fs-utils.js'
import { withRetry } from './fs-retry.js'

/**
 * Parses and validates the raw JSON value read from disk.
 * Return `null` to signal "invalid/unreadable — fall back to the default value".
 */
export type JsonFileParser<T> = (raw: unknown) => T | null

/**
 * Writes a value to `filePath` atomically: write to a random temp file in the
 * same directory, then rename over the target. On Windows, a lingering lock on
 * the target can make `rename` fail with EPERM/EACCES; in that case the target
 * is unlinked first and the rename retried, falling back to a direct write as
 * a last resort so the operation never silently loses data.
 *
 * `mode` (optional) sets POSIX file permissions (e.g. `0o600` for a
 * secret-bearing file). It must be passed to the temp file's `writeFile` call —
 * `rename()` preserves the temp file's mode, not the target's — so it's applied
 * at both write sites here (the initial temp write and the last-resort direct
 * write). On Windows this POSIX mode is largely a no-op (ACL-based permissions
 * apply instead) — that's expected, not a bug.
 */
export async function writeJsonFileAtomic(filePath: string, value: unknown, mode?: number): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })

  const content = JSON.stringify(value, null, 2)
  const tempPath = `${filePath}.${randomBytes(8).toString('hex')}.tmp`
  await writeFile(tempPath, content, { encoding: 'utf-8', mode })

  let renamed = false
  try {
    try {
      await rename(tempPath, filePath)
      renamed = true
    } catch (err: unknown) {
      const code = isNodeError(err) ? err.code : undefined
      if (code !== 'EPERM' && code !== 'EACCES') throw err
      try { await unlink(filePath) } catch { /* may not exist */ }
      try {
        await rename(tempPath, filePath)
        renamed = true
      } catch {
        // Last resort. This can throw too if the lock outlives every attempt —
        // the `finally` below still removes the temp file in that case.
        await writeFile(filePath, content, { encoding: 'utf-8', mode })
      }
    }
  } finally {
    // Only a successful rename consumes the temp file. Every other path leaves
    // it behind, including the direct-write fallback throwing — which is how a
    // sustained lock (OneDrive, antivirus) used to orphan one temp copy of the
    // full payload per write attempt.
    if (!renamed) {
      try { await unlink(tempPath) } catch { /* already gone */ }
    }
  }
}

/**
 * Thrown by `mutate()`/`write()` instead of writing, when the file exists but
 * could not be read (EACCES, EIO, a Windows lock, ...). Writing then would
 * replace data the store never saw with the default value or with a value
 * derived from it.
 */
export class JsonFileReadError extends Error {
  constructor(readonly filePath: string, options?: { cause?: unknown }) {
    super(`Cannot read ${filePath}; refusing to overwrite it`, options)
    this.name = 'JsonFileReadError'
  }
}

/**
 * Outcome of reading a JSON file without falling back to a default value.
 * Only `missing` (ENOENT) proves that the data is absent; `corrupt` and `unreadable` say nothing about it.
 */
export type JsonFileInspection<T> =
  | { status: 'ok'; value: T }
  | { status: 'missing' }
  /** Not JSON (`error` set) or rejected by `parse` (`error` undefined). */
  | { status: 'corrupt'; error?: unknown }
  | { status: 'unreadable'; error: unknown }

type LoadResult<T> = JsonFileInspection<T>

async function loadJsonFile<T>(filePath: string, parse?: JsonFileParser<T>): Promise<LoadResult<T>> {
  let raw: string
  try {
    // A transient Windows lock (OneDrive, antivirus) must not look like an unreadable file
    raw = await withRetry(() => readFile(filePath, 'utf-8'))
  } catch (err: unknown) {
    if (isNodeError(err) && err.code === 'ENOENT') return { status: 'missing' }
    return { status: 'unreadable', error: err }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err: unknown) {
    return { status: 'corrupt', error: err }
  }
  if (!parse) return { status: 'ok', value: parsed as T }
  const value = parse(parsed)
  return value === null ? { status: 'corrupt' } : { status: 'ok', value }
}

/** Copies a corrupt file to `<file>.corrupt-<time>` before it gets overwritten. */
async function backupCorruptFile(filePath: string): Promise<void> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  await copyFile(filePath, `${filePath}.corrupt-${stamp}`, constants.COPYFILE_EXCL)
}

/**
 * Reads the file a write is about to replace, inside that path's mutex.
 * A file that exists but cannot be read stops the write; a corrupt file is
 * backed up first and then treated as the default value.
 */
async function loadForWrite<T>(filePath: string, defaultValue: T, parse?: JsonFileParser<T>): Promise<T> {
  const result = await loadJsonFile(filePath, parse)
  if (result.status === 'unreadable') throw new JsonFileReadError(filePath, { cause: result.error })
  if (result.status === 'corrupt') await backupCorruptFile(filePath)
  return result.status === 'ok' ? result.value : structuredClone(defaultValue)
}

/**
 * Reads and parses `filePath`, returning a fresh clone of `defaultValue` if
 * the file does not exist, cannot be read, fails to parse, or fails
 * validation via `parse`. `onError` hears about read and JSON errors.
 *
 * Cloning matters: `mutate()` callbacks are allowed to mutate the value they
 * receive in place (matching the imperative style used by callers migrated
 * from bespoke read-modify-write code). If the same `defaultValue` reference
 * were handed back on every miss, an in-place mutation would permanently
 * corrupt it for every other key/call sharing that store instance.
 */
export async function readJsonFile<T>(
  filePath: string,
  defaultValue: T,
  parse?: JsonFileParser<T>,
  onError?: (error: unknown) => void,
): Promise<T> {
  return valueOf(await loadJsonFile(filePath, parse), defaultValue, onError, filePath)
}

function valueOf<T>(result: LoadResult<T>, defaultValue: T, onError?: (error: unknown) => void, filePath?: string): T {
  if (result.status === 'ok') return result.value
  if (result.status === 'corrupt' && result.error === undefined) {
    // Valid JSON the parser rejected: still data that is about to be replaced by the default, so say so.
    onError?.(new Error(`${filePath ?? 'File'} content rejected by validation; using the default value`))
  } else if (result.status !== 'missing' && result.error !== undefined) {
    onError?.(result.error)
  }
  return structuredClone(defaultValue)
}

/**
 * Paths whose last `read()` failed with an I/O error. A caller holding the
 * default value from such a read must not `write()` it back over the real
 * data, so `write()` refuses until a `read()` or `mutate()` of that path
 * succeeds.
 */
class UnreadPaths {
  private readonly paths = new Set<string>()

  async read<T>(filePath: string, defaultValue: T, parse?: JsonFileParser<T>, onError?: (error: unknown) => void): Promise<T> {
    const result = await loadJsonFile(filePath, parse)
    if (result.status === 'unreadable') this.paths.add(filePath)
    else this.paths.delete(filePath)
    return valueOf(result, defaultValue, onError, filePath)
  }

  async write<T>(filePath: string, value: T, defaultValue: T, parse?: JsonFileParser<T>, mode?: number): Promise<void> {
    if (this.paths.has(filePath)) throw new JsonFileReadError(filePath)
    // The pre-read only finds a corrupt file to back up. A caller-supplied value
    // is still written when this read fails: it does not come from that read.
    try {
      await loadForWrite(filePath, defaultValue, parse)
    } catch (err: unknown) {
      if (!(err instanceof JsonFileReadError)) throw err
    }
    await writeJsonFileAtomic(filePath, value, mode)
  }

  async mutate<T>(filePath: string, defaultValue: T, parse: JsonFileParser<T> | undefined, fn: (current: T) => T | Promise<T>, mode?: number): Promise<T> {
    const current = await loadForWrite(filePath, defaultValue, parse)
    const next = await fn(current)
    await writeJsonFileAtomic(filePath, next, mode)
    this.paths.delete(filePath)
    return next
  }
}

/**
 * JSON-file-backed store for a single fixed path (e.g. one config file per
 * process). Serializes all writes/mutations for that path through an
 * `AsyncMutex` so concurrent callers can't interleave their read-modify-write
 * cycles.
 */
export class JsonFileStore<T> {
  private readonly mutex = new AsyncMutex()
  private readonly unread = new UnreadPaths()

  constructor(
    private readonly filePath: string,
    private readonly defaultValue: T,
    private readonly parse?: JsonFileParser<T>,
    private readonly onError?: (error: unknown) => void,
    /** POSIX mode for written files (e.g. `0o600` for a secret-bearing store). See `writeJsonFileAtomic`. */
    private readonly mode?: number,
  ) {}

  /**
   * Reads the current value; the default if the file is missing, unreadable or
   * corrupt. Not serialized against writes — renames are atomic.
   */
  async read(): Promise<T> {
    return this.unread.read(this.filePath, this.defaultValue, this.parse, this.onError)
  }

  /**
   * Overwrites the value, serialized against other writes/mutations to this path.
   * Throws `JsonFileReadError` while the last `read()` failed with an I/O error;
   * a corrupt file is backed up to `<file>.corrupt-<time>` first.
   */
  async write(value: T): Promise<void> {
    await this.mutex.runExclusive(() => this.unread.write(this.filePath, value, this.defaultValue, this.parse, this.mode))
  }

  /**
   * Reads the current value, applies `fn`, and writes the result back — all
   * inside the mutex, so the read reflects the latest committed state rather
   * than a snapshot taken before waiting in the queue. Throws `JsonFileReadError`
   * without writing if the file exists but cannot be read; a corrupt file is
   * backed up to `<file>.corrupt-<time>` and `fn` gets the default value.
   */
  async mutate(fn: (current: T) => T | Promise<T>): Promise<T> {
    return this.mutex.runExclusive(() => this.unread.mutate(this.filePath, this.defaultValue, this.parse, fn, this.mode))
  }
}

/**
 * JSON-file-backed store for many keyed paths (e.g. one file per user or per
 * vault). Each key gets its own `AsyncMutex`, cached for the lifetime of the
 * store instance, so read-modify-write cycles are serialized per key without
 * blocking unrelated keys.
 */
export class KeyedJsonFileStore<T> {
  private readonly locks = new KeyedMutex()
  private readonly unread = new UnreadPaths()

  constructor(
    private readonly keyToPath: (key: string) => string,
    private readonly defaultValue: T,
    private readonly parse?: JsonFileParser<T>,
    private readonly onError?: (error: unknown) => void,
    /** POSIX mode for written files (e.g. `0o600` for a secret-bearing store). See `writeJsonFileAtomic`. */
    private readonly mode?: number,
  ) {}

  /** Reads the current value for `key`, like `JsonFileStore.read()`. */
  async read(key: string): Promise<T> {
    return this.unread.read(this.keyToPath(key), this.defaultValue, this.parse, this.onError)
  }

  /**
   * Reads `key` without substituting the default: tells a missing file apart from an unreadable or corrupt one.
   * For callers that would delete data because of what they (do not) find, e.g. orphan sweeps.
   */
  async inspect(key: string): Promise<JsonFileInspection<T>> {
    return loadJsonFile(this.keyToPath(key), this.parse)
  }

  /** Overwrites the value for `key`, like `JsonFileStore.write()`, serialized per key. */
  async write(key: string, value: T): Promise<void> {
    await this.locks.runExclusive(key, () => this.unread.write(this.keyToPath(key), value, this.defaultValue, this.parse, this.mode))
  }

  /** Read-modify-write for `key`, like `JsonFileStore.mutate()`, serialized per key. */
  async mutate(key: string, fn: (current: T) => T | Promise<T>): Promise<T> {
    const filePath = this.keyToPath(key)
    return this.locks.runExclusive(key, () => this.unread.mutate(filePath, this.defaultValue, this.parse, fn, this.mode))
  }
}
