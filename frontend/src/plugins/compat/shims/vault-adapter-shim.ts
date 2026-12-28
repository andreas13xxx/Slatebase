/**
 * VaultAdapterShim — Obsidian-compatible DataAdapter API emulation.
 *
 * In Obsidian, `app.vault.adapter` provides raw filesystem access.
 * Plugins use it for:
 * - `adapter.exists(path)`: Check if a file/folder exists
 * - `adapter.read(path)`: Read file content as string
 * - `adapter.write(path, data)`: Write string content to a file
 * - `adapter.list(path)`: List directory contents
 * - `adapter.stat(path)`: Get file/folder metadata
 * - `adapter.mkdir(path)`: Create a directory
 * - `adapter.remove(path)`: Delete a file
 * - `adapter.rename(oldPath, newPath)`: Rename/move a file
 *
 * This shim delegates to the VaultShim and IApiClient for actual operations.
 *
 * @module vault-adapter-shim
 */

import type { IApiClient, VaultEntry } from '../../../api/index'
import { extractErrorMessage } from '../../../utils/error'
import type { DirectoryTree } from '../../../types'
import { markPluginWrite } from '../plugin-event-bridge'
import { recordGapRead, recordGapCall, isObjectPrototypeMember } from '../api-gap-registry'

/**
 * Stat result for a file or folder.
 */
export interface DataAdapterStat {
  /** 'file' or 'folder' */
  type: 'file' | 'folder'
  /** File size in bytes (0 for folders) */
  size: number
  /** Last modified time (epoch ms) */
  mtime: number
  /** Creation time (epoch ms) */
  ctime: number
}

/**
 * ListResult from adapter.list().
 */
export interface ListResult {
  /** File paths in the directory */
  files: string[]
  /** Subfolder paths in the directory */
  folders: string[]
}

/**
 * IVaultAdapter — Obsidian DataAdapter interface subset.
 */
export interface IVaultAdapter {
  /** Whether path lookups are case-insensitive. Slatebase's backend storage is case-sensitive. */
  insensitive: boolean
  exists(path: string): Promise<boolean>
  read(path: string): Promise<string>
  readBinary(path: string): Promise<ArrayBuffer>
  write(path: string, data: string): Promise<void>
  append(path: string, data: string): Promise<void>
  appendBinary(path: string, data: ArrayBuffer): Promise<void>
  writeBinary(path: string, data: ArrayBuffer): Promise<void>
  list(path: string): Promise<ListResult>
  stat(path: string): Promise<DataAdapterStat | null>
  mkdir(path: string): Promise<void>
  remove(path: string): Promise<void>
  rename(oldPath: string, newPath: string): Promise<void>
}

/**
 * VaultAdapterShim — Implements Obsidian's DataAdapter via Slatebase API.
 */
export class VaultAdapterShim implements IVaultAdapter {
  /** Slatebase's backend storage is case-sensitive, regardless of the host OS. */
  readonly insensitive: boolean = false

  private readonly vaultId: string
  private readonly apiClient: IApiClient
  private getTree: () => DirectoryTree
  /**
   * Own writes the directory-tree snapshot has not caught up with yet. `exists`/`stat` read a snapshot that only
   * refreshes after the realtime round-trip, so a plugin that writes a file and checks it right away (TaskNotes'
   * metadata staging) would see "missing". Entries expire, so a later external change is not masked for long.
   */
  private readonly overlay = new Map<string, { present: boolean; type: 'file' | 'folder'; size: number; at: number }>()
  /** Own renames the snapshot has not caught up with: lookups under `to` are answered from `from`. Expire like the overlay. */
  private readonly moves = new Map<string, { from: string; at: number }>()
  /** Recent probes of hidden files, so a plugin polling `exists`/`stat` does not download the file on every call. */
  private readonly hiddenStats = new Map<string, { at: number; stat: Promise<DataAdapterStat | null> }>()

  constructor(vaultId: string, apiClient: IApiClient, getTree: () => DirectoryTree) {
    this.vaultId = vaultId
    this.apiClient = apiClient
    this.getTree = getTree
  }

  /**
   * URL under which the browser can load the file (same scheme as `VaultShim.getResourcePath`), authenticated by the
   * session cookie. Plugins on the non-desktop code path derive a stable per-vault identifier from it: Remotely Save
   * calls `getResourcePath("").split("?")[0]` when the adapter is not a `FileSystemAdapter`, and used to fail onload
   * because the proxy's no-op stub returned `undefined`.
   */
  getResourcePath(path: string): string {
    path = toVaultPath(path)
    return `/api/v1/vaults/${this.vaultId}/files?path=${encodeURIComponent(path)}&raw=true`
  }

  /**
   * Check if a file or folder exists at the given path.
   */
  async exists(path: string): Promise<boolean> {
    path = toVaultPath(path)
    if (!path || path === '/' || path === '') return true
    const own = this.overlayEntry(path)
    if (own) return own.present
    const node = this.findInSnapshot(path)
    if (node) return true
    if (isHiddenPath(path)) return (await this.statOnServer(this.snapshotPath(path))) !== null
    return false
  }

  private overlayEntry(path: string): { present: boolean; type: 'file' | 'folder'; size: number } | null {
    const entry = this.liveOverlay(path)
    if (entry) return entry
    // A removed or renamed-away folder takes everything below it along, whatever the snapshot still lists.
    const parts = path.split('/')
    for (let i = parts.length - 1; i >= 1; i--) {
      const ancestor = this.liveOverlay(parts.slice(0, i).join('/'))
      if (ancestor && !ancestor.present) return { present: false, type: 'file', size: 0 }
    }
    return null
  }

  private liveOverlay(path: string): { present: boolean; type: 'file' | 'folder'; size: number } | null {
    const entry = this.overlay.get(path)
    if (!entry) return null
    if (Date.now() - entry.at > OVERLAY_TTL_MS) {
      this.overlay.delete(path)
      return null
    }
    return entry
  }

  /** The tree node for a path: where the path is now, or else where an own rename moved it from. */
  private findInSnapshot(path: string): DirectoryTree | null {
    const tree = this.getTree()
    return findNodeByPath(tree, path) ?? findNodeByPath(tree, this.snapshotPath(path))
  }

  /** The path the snapshot still knows a renamed path under, or the path itself when no own rename covers it. */
  private snapshotPath(path: string): string {
    const parts = path.split('/')
    for (let i = parts.length; i >= 1; i--) {
      const prefix = parts.slice(0, i).join('/')
      const move = this.moves.get(prefix)
      if (!move) continue
      if (Date.now() - move.at > OVERLAY_TTL_MS) {
        this.moves.delete(prefix)
        continue
      }
      return [move.from, ...parts.slice(i)].join('/')
    }
    return path
  }

  /** Records a local change; a present path also makes its parent folders present. */
  private markOverlay(path: string, present: boolean, type: 'file' | 'folder' = 'file', size = 0): void {
    const at = Date.now()
    this.overlay.set(path, { present, type, size, at })
    this.hiddenStats.delete(path)
    if (!present) return
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/')
      if (!this.overlay.get(parent)?.present) this.overlay.set(parent, { present: true, type: 'folder', size: 0, at })
    }
  }

  /**
   * Obsidian's `adapter.getBasePath()` (desktop only). Slatebase has no local vault directory,
   * so it reports the root like the other compat shims do.
   */
  getBasePath(): string {
    return '/'
  }

  /**
   * Asks the server's entry endpoint. The API client rejects with a plain `{ code, message }` object, which a
   * plugin turns into "[object Object]" when it formats the failure, so it is wrapped into a real `Error` here.
   */
  private async fetchEntry(path: string, operation: string): Promise<VaultEntry> {
    try {
      return await this.apiClient.fetchEntry(this.vaultId, path)
    } catch (err: unknown) {
      throw new Error(`adapter.${operation} failed for "${path}": ${extractErrorMessage(err, 'unknown error')}`, { cause: err })
    }
  }

  /**
   * Dot-prefixed paths are hidden from the directory tree, so the tree cannot answer for them. The server's entry
   * endpoint stats any vault path (files and folders alike, `.obsidian/...` included) and answers a missing one with
   * `exists: false`. A failed request is an error for the caller, never "not found": only the server can say a path
   * is absent. Answers are reused briefly so a plugin polling `exists`/`stat` does not hit the server on every call.
   */
  private statOnServer(path: string): Promise<DataAdapterStat | null> {
    const cached = this.hiddenStats.get(path)
    if (cached && Date.now() - cached.at < HIDDEN_STAT_TTL_MS) return cached.stat
    const stat = (async (): Promise<DataAdapterStat | null> => {
      const entry = await this.fetchEntry(path, 'stat')
      if (!entry.exists) return null
      return { type: entry.type, size: entry.size, mtime: entry.mtime, ctime: entry.ctime }
    })()
    this.hiddenStats.set(path, { at: Date.now(), stat })
    // Do not keep a failure: the next call must ask the server again.
    stat.catch(() => {
      if (this.hiddenStats.get(path)?.stat === stat) this.hiddenStats.delete(path)
    })
    return stat
  }

  /**
   * Fails with `ENOENT` (as Obsidian's adapter does) when the path is provably absent, without sending a read
   * request for it: a 404 from the file endpoint would show up in the browser console as a network error, although
   * the plugin only wanted to know whether the file is there (first-start reads of `data.json`, caches, hash maps).
   * Own writes and the directory snapshot answer first; only a path neither knows is asked of the server's entry
   * endpoint. A failed probe is an error for the caller, never "absent".
   * @throws Error with `code` `ENOENT` when the path does not exist
   */
  private async assertPresent(path: string, operation: string): Promise<void> {
    const own = this.overlayEntry(path)
    if (own?.present || (!own && this.findInSnapshot(path))) return
    if (own || !(await this.statOnServer(this.snapshotPath(path)))) {
      throw adapterError(`adapter.${operation} failed for "${path}": ENOENT: no such file or directory`, 'ENOENT')
    }
  }

  /**
   * Read a file's content as a string.
   * @throws Error if the file doesn't exist
   */
  async read(path: string): Promise<string> {
    path = toVaultPath(path)
    await this.assertPresent(path, 'read')
    try {
      const result = await this.apiClient.fetchFileContent(this.vaultId, path)
      return result.content
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.read failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Write string content to a file (creates if not exists, overwrites if exists).
   */
  async write(path: string, data: string): Promise<void> {
    path = toVaultPath(path)
    try {
      await this.apiClient.saveFile(this.vaultId, path, data)
      this.markOverlay(path, true, 'file', new TextEncoder().encode(data).byteLength)
      markPluginWrite(path)
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.write failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Creates the file with `data`, failing instead of overwriting when it already exists (Obsidian's internal
   * `DataAdapter.writeExclusive`, used by plugins for lock files and crash-safe settings packages). The server
   * decides atomically (`If-None-Match: *`), so two clients cannot both win.
   * @throws Error with `code` `EEXIST` when the file exists
   */
  async writeExclusive(path: string, data: string): Promise<void> {
    path = toVaultPath(path)
    try {
      await this.apiClient.saveFile(this.vaultId, path, data, undefined, { createOnly: true })
    } catch (err: unknown) {
      if ((err as { code?: string } | null)?.code === 'CONFLICT') {
        throw adapterError(`adapter.writeExclusive failed for "${path}": the file already exists`, 'EEXIST', err)
      }
      const appErr = err as { message?: string }
      throw new Error(`adapter.writeExclusive failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
    this.markOverlay(path, true, 'file', new TextEncoder().encode(data).byteLength)
    markPluginWrite(path)
  }

  /** Pending appends per path, so concurrent `append()` calls do not overwrite each other. */
  private readonly appendChains = new Map<string, Promise<void>>()

  /**
   * Append string content to a file (creates it if it does not exist).
   * Calls for the same path run one after the other.
   * @throws Error if the existing content cannot be read although the file exists
   */
  append(path: string, data: string): Promise<void> {
    path = toVaultPath(path)
    return this.serialized(path, async () => {
      let existing = ''
      // Only an existing file is read; a missing one starts empty (and sends no read request that would answer 404).
      if (await this.exists(path)) {
        try {
          existing = (await this.apiClient.fetchFileContent(this.vaultId, path)).content
        } catch (err: unknown) {
          // A failed read of a file that exists must not be mistaken for "file gone": never overwrite it.
          const appErr = err as { message?: string }
          throw new Error(`adapter.append failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
        }
      }
      await this.write(path, existing + data)
    })
  }

  /**
   * Append binary content to a file (creates it if it does not exist).
   * Shares its queue with {@link append}, so calls for the same path run one after the other.
   * @throws Error if the existing content cannot be read although the file exists
   */
  appendBinary(path: string, data: ArrayBuffer): Promise<void> {
    path = toVaultPath(path)
    return this.serialized(path, async () => {
      let existing = new ArrayBuffer(0)
      if (await this.exists(path)) {
        existing = await this.readBinary(path)
      }
      const merged = new Uint8Array(existing.byteLength + data.byteLength)
      merged.set(new Uint8Array(existing), 0)
      merged.set(new Uint8Array(data), existing.byteLength)
      await this.writeBinary(path, merged.buffer)
    })
  }

  /** Runs `task` after every earlier task for the same path has finished (success or failure). */
  private serialized(path: string, task: () => Promise<void>): Promise<void> {
    const previous = this.appendChains.get(path) ?? Promise.resolve()
    const run = previous.then(task)
    const settled = run.catch(() => undefined)
    this.appendChains.set(path, settled)
    void settled.then(() => {
      if (this.appendChains.get(path) === settled) this.appendChains.delete(path)
    })
    return run
  }

  /**
   * List the contents of a directory: `{ files, folders }` with vault-relative paths, dot-prefixed entries included,
   * as Obsidian's `DataAdapter.list()` does. The directory tree leaves hidden entries out, so the server answers.
   * @throws Error with `code` `ENOENT` when the path does not exist and `ENOTDIR` when it is a file
   */
  async list(path: string): Promise<ListResult> {
    path = toVaultPath(path).replace(/\/+$/, '')
    if (path === '.') path = ''
    const entry = await this.fetchEntry(path, 'list')
    if (!entry.exists) {
      throw adapterError(`adapter.list failed for "${path}": no such folder`, 'ENOENT')
    }
    if (entry.type !== 'folder') {
      throw adapterError(`adapter.list failed for "${path}": not a folder`, 'ENOTDIR')
    }

    const files: string[] = []
    const folders: string[] = []
    for (const child of entry.children ?? []) {
      if (child.type === 'file') files.push(child.path)
      else folders.push(child.path)
    }
    return { files, folders }
  }

  /**
   * Get metadata (stat) for a file or folder.
   * Returns null if the path doesn't exist.
   */
  async stat(path: string): Promise<DataAdapterStat | null> {
    path = toVaultPath(path)
    if (!path || path === '/' || path === '') {
      return { type: 'folder', size: 0, mtime: Date.now(), ctime: Date.now() }
    }

    const own = this.overlayEntry(path)
    if (own) {
      if (!own.present) return null
      const now = Date.now()
      return { type: own.type, size: own.size, mtime: now, ctime: now }
    }

    const node = this.findInSnapshot(path)
    if (!node) return isHiddenPath(path) ? this.statOnServer(this.snapshotPath(path)) : null

    return {
      type: node.type === 'file' ? 'file' : 'folder',
      size: node.size ?? 0,
      mtime: node.mtime ?? Date.now(),
      ctime: node.ctime ?? Date.now(),
    }
  }

  /**
   * Create a directory at the given path (and its parents), as Obsidian's `DataAdapter.mkdir()` does.
   * The backend has no folder endpoint; it creates parent directories when a file is saved, so the
   * folder is made by saving and deleting a placeholder file (as `VaultShim.createFolder` does).
   * An existing folder is left alone. Plugins list a folder right after `mkdir` (Iconize's icon
   * pack folder), so an empty folder has to exist on the server, not only in the local overlay.
   * @throws Error when the folder cannot be created or the path is an existing file
   */
  async mkdir(path: string): Promise<void> {
    path = toVaultPath(path)
    if (!path || path === '/') return
    if (await this.exists(path)) return
    const placeholder = `${path}/.slatebase-mkdir-placeholder`
    try {
      await this.apiClient.saveFile(this.vaultId, placeholder, '')
      await this.apiClient.deleteContent(this.vaultId, placeholder)
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.mkdir failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
    this.markOverlay(path, true, 'folder')
    markPluginWrite(path)
  }

  /**
   * Remove a file at the given path.
   */
  async remove(path: string): Promise<void> {
    path = toVaultPath(path)
    try {
      await this.apiClient.deleteContent(this.vaultId, path)
      this.markOverlay(path, false)
      markPluginWrite(path)
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.remove failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Rename/move a file or folder.
   */
  async rename(oldPath: string, newPath: string): Promise<void> {
    oldPath = toVaultPath(oldPath)
    newPath = toVaultPath(newPath)
    try {
      await this.apiClient.moveContent(this.vaultId, oldPath, newPath)
      const known = this.findInSnapshot(oldPath)
      this.markOverlay(oldPath, false)
      this.markOverlay(newPath, true, known?.type === 'directory' ? 'folder' : 'file', known?.size ?? 0)
      this.moves.set(newPath, { from: this.snapshotPath(oldPath), at: Date.now() })
      markPluginWrite(newPath)
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.rename failed "${oldPath}" → "${newPath}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Read a file's content as an ArrayBuffer (binary).
   * @throws Error if the file doesn't exist
   */
  async readBinary(path: string): Promise<ArrayBuffer> {
    path = toVaultPath(path)
    await this.assertPresent(path, 'readBinary')
    try {
      const response = await fetch(`/api/v1/vaults/${this.vaultId}/files?path=${encodeURIComponent(path)}&raw=true`)
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`)
      }
      return await response.arrayBuffer()
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.readBinary failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Write binary content (ArrayBuffer) to a file, replacing it if it exists.
   * Goes through the save endpoint (base64), not the upload endpoint: an upload never overwrites,
   * it stores a copy as "name-1" and the plugin's own file would never change.
   */
  async writeBinary(path: string, data: ArrayBuffer): Promise<void> {
    path = toVaultPath(path)
    try {
      await this.apiClient.saveFile(this.vaultId, path, arrayBufferToBase64(data), undefined, { encoding: 'base64' })
      this.markOverlay(path, true, 'file', data.byteLength)
      markPluginWrite(path)
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.writeBinary failed for "${path}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /**
   * Copy a file to a new path. Like Obsidian's `DataAdapter.copy()`, it refuses to overwrite an
   * existing destination. Binary-safe (goes through readBinary/writeBinary). Folders are not
   * supported: the call fails with a visible error instead of copying nothing.
   */
  async copy(src: string, dest: string): Promise<void> {
    src = toVaultPath(src)
    dest = toVaultPath(dest)
    try {
      const known = this.findInSnapshot(src)
      if (known?.type === 'directory') {
        throw new Error('copying a folder is not supported')
      }
      if (await this.exists(dest)) {
        throw new Error('Destination file already exists!')
      }
      await this.writeBinary(dest, await this.readBinary(src))
    } catch (err: unknown) {
      const appErr = err as { message?: string }
      throw new Error(`adapter.copy failed "${src}" → "${dest}": ${appErr.message ?? 'unknown error'}`, { cause: err })
    }
  }

  /** Name of the vault folder on the desktop; here the vault id, which is what identifies it. */
  getName(): string {
    return this.vaultId
  }

  /** Real Obsidian returns the absolute path on disk; the vault has none a browser could use, so this is the vault path. */
  getFullPath(path: string): string {
    return toVaultPath(path)
  }

  /** Like {@link getFullPath}: the vault path, since no `file://` location exists for a server-side vault. */
  getFilePath(path: string): string {
    return toVaultPath(path)
  }

  /**
   * Reads the file, passes its text through `fn` and writes the result back; resolves with the new text.
   * Calls for the same path run one after the other (shared queue with {@link append}), so two
   * read-modify-write cycles never lose an update.
   * @throws Error if the file cannot be read, or if `fn` throws (nothing is written then)
   */
  async process(path: string, fn: (data: string) => string): Promise<string> {
    path = toVaultPath(path)
    let next = ''
    await this.serialized(path, async () => {
      await this.assertPresent(path, 'process')
      const current = (await this.apiClient.fetchFileContent(this.vaultId, path)).content
      next = fn(current)
      await this.write(path, next)
    })
    return next
  }

  /**
   * Removes a folder. Without `recursive` a folder that still has content is refused, like
   * `fs.rmdir`; with it the folder and everything in it goes to the Slatebase trash.
   */
  async rmdir(path: string, recursive: boolean): Promise<void> {
    path = toVaultPath(path)
    if (!recursive) {
      const { files, folders } = await this.list(path)
      if (files.length > 0 || folders.length > 0) {
        throw new Error(`adapter.rmdir failed for "${path}": the folder is not empty`)
      }
    }
    await this.remove(path)
  }

  /** Slatebase has no operating-system trash to move a file to; `false` tells the caller to fall back to {@link trashLocal}. */
  async trashSystem(_path: string): Promise<boolean> {
    return false
  }

  /** Moves the file or folder into the vault's own trash (`.slatebase/trash`, restorable), what `remove` does here. */
  async trashLocal(path: string): Promise<void> {
    await this.remove(path)
  }

  /**
   * Wraps a VaultAdapterShim instance with a Proxy for non-emulated API
   * interception. Real Obsidian's DataAdapter has methods this class doesn't
   * implement (`readLocalFile`, ...) — without this, reading one of
   * those off the raw instance is `undefined`, and calling `undefined()` is
   * an uncaught TypeError. Mirrors VaultShim/WorkspaceShim's pattern: a
   * non-emulated method/property gets a warned no-op instead.
   */
  static wrapWithProxy(instance: VaultAdapterShim): VaultAdapterShim & Record<string, unknown> {
    const emulatedProperties = new Set<string | symbol>([
      'insensitive',
      'getName',
      'getFullPath',
      'getFilePath',
      'process',
      'rmdir',
      'trashSystem',
      'trashLocal',
      'getResourcePath',
      'getBasePath',
      'exists',
      'read',
      'readBinary',
      'write',
      'writeExclusive',
      'append',
      'appendBinary',
      'writeBinary',
      'list',
      'stat',
      'mkdir',
      'remove',
      'rename',
      'copy',
    ])

    return new Proxy(instance, {
      get(target: VaultAdapterShim, prop: string | symbol): unknown {
        if (emulatedProperties.has(prop)) {
          const value = Reflect.get(target, prop, target)
          if (typeof value === 'function') {
            return value.bind(target)
          }
          return value
        }

        if (typeof prop === 'symbol') {
          return Reflect.get(target, prop, target)
        }

        if (prop === 'then') {
          return undefined
        }

        if (isObjectPrototypeMember(prop)) {
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' && prop !== 'constructor' ? value.bind(target) : value
        }

        // Desktop-only members of Obsidian's FileSystemAdapter. On the mobile/web adapter they are
        // `undefined`, and plugins feature-detect on that (`if (adapter.fsPromises)`). A truthy
        // no-op would send them down the Node branch, so report the gap but stay undefined.
        if (NODE_ONLY_ADAPTER_MEMBERS.has(prop)) {
          if (recordGapRead('VaultAdapter', prop)) {
            console.warn(
              `[VaultAdapterShim] adapter.${prop} exists only on Obsidian's desktop FileSystemAdapter. ` +
              `Slatebase behaves like the mobile adapter and returns undefined, so the plugin should take its non-desktop path.`
            )
            // The console line alone leaves the user wondering why the plugin does nothing.
            const win = window as unknown as {
              __slatebaseUnsupportedNotice?: (pluginId: string, feature: string) => void
              __slatebaseCurrentPluginId?: (skipBundleFrames?: number) => string | null
            }
            win.__slatebaseUnsupportedNotice?.(win.__slatebaseCurrentPluginId?.(0) ?? 'unbekannt', `adapter.${prop}`)
          }
          return undefined
        }

        if (recordGapRead('VaultAdapter', prop)) {
          console.warn(
            `[VaultAdapterShim] Access to non-emulated adapter method/property "${prop}". ` +
            `Slatebase returns a no-op function here, which is truthy — feature ` +
            `detection like \`if (adapter.${prop})\` will take the wrong branch. ` +
            `Inspect all gaps with window.__slatebasePluginApiGaps().`
          )
        }

        return (...args: unknown[]) => {
          recordGapCall('VaultAdapter', prop)
          void args
          return undefined
        }
      },
    }) as VaultAdapterShim & Record<string, unknown>
  }
}

// ─── Internal Helpers ──────────────────────────────────────────────────────────

/** Node-backed members only Obsidian desktop's FileSystemAdapter has; `undefined` elsewhere. */
const NODE_ONLY_ADAPTER_MEMBERS: ReadonlySet<string> = new Set(['fs', 'fsPromises', 'path', 'basePath'])

/** How long an own write overrides the directory-tree snapshot. */
const OVERLAY_TTL_MS = 30_000

/** How long a probe of a hidden file is reused; the file endpoint has no cheaper way to ask than reading it. */
const HIDDEN_STAT_TTL_MS = 3_000

/** An `Error` carrying a Node-style `code`, which plugins branch on (`err.code === 'EEXIST'`). */
function adapterError(message: string, code: string, cause?: unknown): Error {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code })
}

/** True when any path segment starts with a dot (hidden from the directory tree). */
/**
 * Obsidian's adapter accepts vault-absolute paths such as "/data.json" (and "./data.json"); the server rejects
 * a leading slash as path traversal. Strips them so the path is relative to the vault root.
 */
export function toVaultPath(path: string): string {
  return path.replace(/^(?:\.?\/+)+/, '')
}

function isHiddenPath(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.') && segment !== '.' && segment !== '..')
}

/**
 * Find a node in the DirectoryTree by its path.
 */
function findNodeByPath(tree: DirectoryTree, targetPath: string): DirectoryTree | null {
  if (tree.path === targetPath) return tree
  if (tree.children) {
    for (const child of tree.children) {
      const found = findNodeByPath(child, targetPath)
      if (found) return found
    }
  }
  return null
}

/** Base64 of a byte buffer, built in slices so a large buffer does not overflow the call stack. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const slice = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += slice) {
    binary += String.fromCharCode(...bytes.subarray(i, i + slice))
  }
  return btoa(binary)
}
