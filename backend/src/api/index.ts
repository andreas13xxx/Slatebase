// API Router Layer — Route modules and controllers

import fs from 'node:fs/promises'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'

export { UserController, UserRouteModule } from './userRoutes.js'
import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import {
  VaultNotFoundError,
  VaultValidationError,
  StorageError,
  FileTooLargeError as BusinessFileTooLargeError,
  ConflictError,
  InvalidMoveError,
  FileConflictError as BusinessFileConflictError,
  InvalidNameError,
  VaultAccessDeniedError,
  VaultHasActiveSharesError,
} from '../business/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import { PathTraversalError } from '../vault/index.js'
import type { DirectoryTree } from '../vault/index.js'
import { putFileBodySchema } from '@slatebase/shared-contracts'
import { getContentTypeFromExtension } from '../vault/mime.js'
import type { IVaultShareRegistry } from '../vault/registry.js'
import { computeAffectedFilePairs, mergeMigrationFailures } from '../link-index/index.js'
import type { IImportService, UploadedFile, ImportConflictPolicy } from '../import/index.js'
import type { IUserRepository } from '../user/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { IActivityService } from '../activity/index.js'
import {
  InvalidFilenameError,
  FileTooLargeError,
  FileConflictError,
  DepthExceededError,
  FileCountExceededError,
  parseImportTargetDir,
} from '../import/index.js'
import { isNodeError } from '../shared/fs-utils.js'
import { clientOriginOf } from './vaultChangeEvents.js'

// --- ApiError Response Format ---

interface ApiError {
  code: string
  message: string
  timestamp: string
}

function createApiError(code: string, message: string): ApiError {
  return {
    code,
    message,
    timestamp: new Date().toISOString(),
  }
}

/** Marks a request body that is not valid JSON (a parse error is a 400, not an internal error). */
const INVALID_JSON = Symbol('invalid-json')
const INVALID_JSON_ERROR = (): ApiError => createApiError('VALIDATION_ERROR', 'Request body must be valid JSON')

// --- Zod Schemas for Request Validation ---

/**
 * Schema for move request body.
 * Both sourcePath and destinationPath must be non-empty strings.
 */
export const moveRequestSchema = z.object({
  sourcePath: z.string().min(1, 'sourcePath must not be empty'),
  destinationPath: z.string().min(1, 'destinationPath must not be empty'),
})

/**
 * Schema for rename request body.
 * path must be a non-empty string, newName must be non-empty and at most 255 characters.
 */
export const renameRequestSchema = z.object({
  path: z.string().min(1, 'path must not be empty'),
  newName: z.string().min(1, 'newName must not be empty').max(255, 'newName must be at most 255 characters'),
})

/** Schema for the vault rename body (PATCH /vaults/:vaultId). Business rules run in validateVaultName. */
export const renameVaultRequestSchema = z.object({
  name: z.string().min(1, 'name must not be empty').max(128, 'name must be at most 128 characters'),
})

// --- Link Index Hook Interface ---

/**
 * Callback interface for notifying the link index about file operations.
 * Used by VaultController to trigger incremental index updates after successful file ops.
 */
export interface LinkIndexHook {
  /** Called after a markdown file is saved (created or updated). */
  onFileSaved(vaultId: string, filePath: string, content: string): void
  /**
   * Called after a file or folder is deleted. Awaited, so that anything keyed by the path (public
   * share links) is gone before the response returns and cannot attach to a note created there later;
   * implementations report their own failures rather than rejecting.
   */
  onFileDeleted(vaultId: string, filePath: string): void | Promise<void>
  /**
   * Called after a file or folder is renamed/moved (content may not be
   * available). Awaited before Link-Migration runs so the migration queries an
   * index that already knows the new paths; implementations report their own
   * failures rather than rejecting, since the move itself already succeeded.
   */
  onFileRenamed(vaultId: string, oldPath: string, newPath: string): void | Promise<void>
  /**
   * Rewrites wikilinks elsewhere in the vault that point at `oldPath` so they
   * point to `newPath` instead (Link-Migration). `oldTree` is the vault's
   * DirectoryTree from just before the rename/move — needed to resolve
   * bare-name wikilinks (e.g. `[[Note]]`) against a path that's about to
   * disappear. Awaited before the rename/move response is returned
   * (data-integrity takes precedence over latency here).
   */
  migrateLinks(vaultId: string, oldPath: string, newPath: string, oldTree: DirectoryTree): Promise<{
    migratedFiles: { path: string; replacements: number }[]
    failedFiles: { path: string; reason: string }[]
  }>
}

/**
 * Callback interface for cleanup actions after a vault is deleted.
 * Used by VaultController to trigger associated resource cleanup (plugins, link index, etc.).
 */
export interface VaultDeletionHook {
  /** Called after a vault has been successfully deleted. */
  onVaultDeleted(vaultId: string): void
}

/** Reads the optional `onConflict` form field; absent means 'fail', anything unknown is rejected (undefined). */
function parseImportConflictPolicy(value: unknown): ImportConflictPolicy | undefined {
  if (value === undefined || value === '') return 'fail'
  return value === 'fail' || value === 'skip' || value === 'overwrite' ? value : undefined
}

// --- IVaultController Interface ---

export interface IVaultController {
  listVaults(c: Context): Promise<Response>
  getVaultTree(c: Context): Promise<Response>
  getFileContent(c: Context): Response | Promise<Response>
  getEntry(c: Context): Promise<Response>
  saveFile(c: Context): Promise<Response>
  createVault(c: Context): Promise<Response>
  deleteVault(c: Context): Promise<Response>
  renameVault(c: Context): Promise<Response>
  importFile(c: Context): Promise<Response>
  importFolder(c: Context): Promise<Response>
  deleteContent(c: Context): Promise<Response>
  moveContent(c: Context): Promise<Response>
  renameContent(c: Context): Promise<Response>
}

// --- VaultController Implementation ---

export class VaultController implements IVaultController {
  private linkIndexHook?: LinkIndexHook
  private vaultDeletionHook?: VaultDeletionHook
  private eventBus?: IEventBus
  private activityService?: IActivityService

  constructor(
    private readonly vaultService: IVaultService,
    private readonly logger: ILogger,
    private readonly importService: IImportService | undefined,
    private readonly userRepository: IUserRepository | undefined,
    private readonly accessControl: IVaultAccessControl,
    private readonly shareRegistry?: IVaultShareRegistry,
  ) {}

  /**
   * Sets the event bus for publishing realtime events after file operations.
   * Called from the composition root when the realtime infrastructure is enabled.
   */
  setEventBus(eventBus: IEventBus): void {
    this.eventBus = eventBus
  }

  /**
   * Sets the link index hook for incremental index updates.
   * Called from the composition root after LinkIndexService is initialized.
   */
  setLinkIndexHook(hook: LinkIndexHook): void {
    this.linkIndexHook = hook
  }

  /**
   * Sets the activity service for recording vault activity (timeline feature).
   * Called from the composition root when the `activity-timeline` feature is on.
   * Recording is a fire-and-forget side effect — a failure never fails the request.
   */
  setActivityService(service: IActivityService): void {
    this.activityService = service
  }

  /**
   * Sets the vault deletion hook for resource cleanup after vault deletion.
   * Called from the composition root to wire plugin cleanup and other post-deletion actions.
   */
  setVaultDeletionHook(hook: VaultDeletionHook): void {
    this.vaultDeletionHook = hook
  }

  /**
   * GET /vaults — Returns 200 with VaultInfo[] JSON.
   * Strips the internal `path` field from each VaultInfo before responding.
   * Filters vaults by the authenticated user's access (ownership or shares).
   * Admins can pass ?all=true to get all vaults unfiltered.
   */
  async listVaults(c: Context): Promise<Response> {
    const session = c.get('session') as SessionContext
    const showAll = c.req.query('all') === 'true' && session.role === 'admin'
    const vaults = await this.vaultService.getVaultList(showAll ? undefined : session.userId)

    // Strip internal `path` field and resolve ownerName
    const publicVaults = await Promise.all(
      vaults.map(async ({ path: _path, ...rest }) => {
        let ownerName: string | undefined
        if (rest.ownerId && this.userRepository) {
          const owner = await this.userRepository.findById(rest.ownerId)
          if (owner) ownerName = owner.username
        }

        // Include share count for owned vaults
        let shareCount = 0
        if (rest.permission === 'owner' && this.shareRegistry) {
          const shares = await this.shareRegistry.getSharesForVault(rest.id)
          shareCount = shares.length
        }

        return { ...rest, ownerName, shareCount }
      }),
    )
    return c.json(publicVaults, 200)
  }

  /**
   * GET /vaults/:vaultId/tree — Returns 200 with DirectoryTree JSON
   * or structured ApiError on failure.
   */
  async getVaultTree(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    try {
      const tree = await this.vaultService.getVaultTree(vaultId)
      return c.json(tree, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * GET /vaults/:vaultId/files?path=...&raw=true — Returns raw file bytes with Content-Type header
   * GET /vaults/:vaultId/files?path=... — Returns 200 with FileContent JSON
   * or structured ApiError on failure.
   * URL-decodes the `path` query parameter before passing to VaultService.
   */
  async getFileContent(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    const rawPath = c.req.query('path')
    const rawParam = c.req.query('raw')

    if (!rawPath) {
      const error = createApiError('PATH_TRAVERSAL', 'Missing required query parameter: path')
      return c.json(error, 400)
    }

    // Hono has already percent-decoded the query value; decoding again would turn a file named
    // `100%.md` into an error and `a%20b.md` into `a b.md`.
    const decodedPath = rawPath

    // When raw=true, serve the file as binary with appropriate Content-Type
    if (rawParam === 'true') {
      try {
        const resolvedPath = this.vaultService.resolveFilePath(vaultId, decodedPath)
        const buffer = await fs.readFile(resolvedPath)
        const contentType = getContentTypeFromExtension(decodedPath)
        // SVG and HTML can carry <script>; browsers execute it when such a
        // response is opened as a top-level document (e.g. a shared raw-file
        // link opened in a new tab). Force a download instead of rendering it
        // inline — `<img>`/preview usage elsewhere in the app is unaffected,
        // since Content-Disposition only changes how a direct navigation is
        // handled, not how an <img> tag consumes the response.
        const disposition = isInlineUnsafeContentType(contentType) ? 'attachment' : 'inline'
        return new Response(buffer, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Content-Disposition': disposition,
            'Content-Length': buffer.length.toString(),
          },
        })
      } catch (error) {
        return this.handleError(c, error)
      }
    }

    try {
      const fileContent = await this.vaultService.getFileContent(vaultId, decodedPath)
      return c.json(fileContent, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * GET /vaults/:vaultId/entries?path=... — Stat (and, for a folder, the direct children) of any path in the
   * vault, dot-prefixed ones included. Answers 200 `{ exists: false }` for a missing path, so a plugin probing
   * with `adapter.exists()` does not fill the network log with errors. An empty `path` is the vault root.
   */
  async getEntry(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    const rawPath = c.req.query('path')
    if (rawPath === undefined) {
      return c.json(createApiError('VALIDATION_ERROR', 'Missing required query parameter: path'), 400)
    }
    try {
      const entry = await this.vaultService.getEntry(vaultId, rawPath)
      return c.json(entry, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * PUT /vaults/:vaultId/files — Saves file content.
   * Parses JSON body { path, content }, validates required fields,
   * extracts optional If-Match header for ETag-based conflict detection,
   * calls vaultService.saveFile(vaultId, path, content, ifMatch), returns 200 with { path, name, size, etag }.
   *
   * With `encoding: 'base64'` in the body, `content` holds the bytes of a binary file. They replace the file
   * through the same atomic write (the upload endpoint cannot: it never overwrites, it adds " (1)"). The server-wide
   * `maxFileSize` applies to the decoded bytes.
   */
  async saveFile(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    try {
      const body = await c.req.json().catch(() => INVALID_JSON)
      if (body === INVALID_JSON) return c.json(INVALID_JSON_ERROR(), 400)
      const parsed = putFileBodySchema.safeParse(body)

      if (!parsed.success) {
        const firstError = parsed.error.issues[0]
        const message = firstError ? firstError.message : 'Missing required field: content'
        const apiError = createApiError('VALIDATION_ERROR', message)
        return c.json(apiError, 400)
      }

      const { path: filePath, content } = parsed.data

      const encoding = (body as { encoding?: unknown }).encoding
      if (encoding !== undefined && encoding !== 'base64') {
        const apiError = createApiError('VALIDATION_ERROR', "Unsupported encoding: only 'base64' is allowed")
        return c.json(apiError, 400)
      }
      const isBinary = encoding === 'base64'
      if (isBinary && !/^[A-Za-z0-9+/]*={0,2}$/.test(content)) {
        const apiError = createApiError('VALIDATION_ERROR', 'content is not valid base64')
        return c.json(apiError, 400)
      }

      // Extract optional If-Match header for ETag conflict detection
      const ifMatch = c.req.header('If-Match')
      // `If-None-Match: *` = create only: fail with 409 when the file already exists
      const createOnly = c.req.header('If-None-Match') === '*'
      if (createOnly && ifMatch !== undefined) {
        return c.json(createApiError('VALIDATION_ERROR', 'If-Match and If-None-Match cannot be combined'), 400)
      }

      // Optional modification time in ms since the epoch (Obsidian's `DataWriteOptions.mtime`).
      const mtime = (body as { mtime?: unknown }).mtime
      if (mtime !== undefined && (typeof mtime !== 'number' || !Number.isFinite(mtime) || mtime < 0)) {
        return c.json(createApiError('VALIDATION_ERROR', 'mtime must be a non-negative number of milliseconds'), 400)
      }

      const result = await this.vaultService.saveFile(
        vaultId,
        filePath,
        isBinary ? Buffer.from(content, 'base64') : content,
        ifMatch,
        undefined,
        createOnly,
        mtime,
      )

      // Notify link index hook for markdown files (fire-and-forget)
      if (this.linkIndexHook && !isBinary && filePath.endsWith('.md')) {
        this.linkIndexHook.onFileSaved(vaultId, filePath, content)
      }

      // Publish vault:change event (the writing window skips its own echo)
      const session = c.get('session') as SessionContext
      await this.publishVaultChange(vaultId, 'saved', filePath, session.userId, session.username, clientOriginOf(c))

      // Record activity (fire-and-forget; never fails the save)
      void this.activityService?.record(vaultId, {
        type: result.created ? 'note.created' : 'note.edited',
        path: filePath,
        user: session.username,
        origin: 'web',
      })

      return c.json(result, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * POST /vaults — Creates a new vault.
   * Parses JSON body { name }, calls vaultService.createVault(name),
   * returns 201 with vault metadata (strips `path` field).
   * Sets ownerId from the authenticated session.
   */
  async createVault(c: Context): Promise<Response> {
    try {
      const body = (await c.req.json().catch(() => INVALID_JSON)) as { name?: unknown } | null | typeof INVALID_JSON
      if (body === INVALID_JSON) return c.json(INVALID_JSON_ERROR(), 400)
      const name = body?.name

      if (!name || typeof name !== 'string') {
        const apiError = createApiError('VALIDATION_ERROR', 'Missing required field: name')
        return c.json(apiError, 400)
      }

      // Auth middleware guarantees session is set for authenticated routes
      const session = c.get('session') as SessionContext
      const ownerId = session.userId

      const vaultInfo = await this.vaultService.createVault(name, ownerId)

      // Strip internal `path` field from response
      const { path: _path, ...publicVault } = vaultInfo
      return c.json(publicVault, 201)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * PATCH /vaults/:vaultId — Renames a vault (owner only; enforced by the
   * authorization middleware and again in VaultService.renameVault).
   */
  async renameVault(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    const session = c.get('session') as SessionContext

    try {
      const parsed = renameVaultRequestSchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) {
        return c.json(createApiError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid request body'), 400)
      }

      const clientIp = (c.get('clientIp') as string | undefined) ?? '0.0.0.0'
      const vaultInfo = await this.vaultService.renameVault(vaultId, session.userId, parsed.data.name, clientIp)

      // Tell every user with access (the renaming tab included; the update is idempotent)
      if (this.eventBus) {
        try {
          this.eventBus.publish({
            type: 'vault:renamed',
            payload: { vaultId, name: vaultInfo.name },
            target: { kind: 'users' as const, userIds: await this.accessControl.getUsersWithAccess(vaultId) },
          })
        } catch (error) {
          // The rename is saved; a 500 here would make the client retry it.
          this.logger.warn('Could not publish the vault rename', { vaultId, error: error instanceof Error ? error.message : String(error) })
        }
      }
      const { path: _path, ...publicVault } = vaultInfo
      return c.json(publicVault, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * DELETE /vaults/:vaultId — Deletes a vault.
   * Validates ownership and checks for active shares before deletion.
   * Returns 409 if the vault has active shares (use force deletion workflow).
   */
  async deleteVault(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    const session = c.get('session') as SessionContext

    try {
      await this.vaultService.deleteVaultWithChecks(vaultId, session.userId)

      // Fire-and-forget: notify vault deletion hook for resource cleanup (plugins, link index, etc.)
      if (this.vaultDeletionHook) {
        this.vaultDeletionHook.onVaultDeleted(vaultId)
      }

      return c.body(null, 204)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * POST /vaults/:vaultId/import/file — Imports a single file into a vault.
   * Parses multipart form data, extracts file, converts to UploadedFile format,
   * calls importService.importFile(vaultId, file), returns 201.
   */
  async importFile(c: Context): Promise<Response> {
    if (!this.importService) {
      const apiError = createApiError('INTERNAL_ERROR', 'Import service not configured')
      return c.json(apiError, 500)
    }

    const vaultId = c.req.param('vaultId') as string

    try {
      const session = c.get('session') as SessionContext

      const body = await c.req.parseBody()
      const file = body['file']

      if (!file || !(file instanceof File)) {
        const apiError = createApiError('VALIDATION_ERROR', 'Missing required file field')
        return c.json(apiError, 400)
      }

      const uploadedFile: UploadedFile = {
        name: file.name,
        relativePath: file.name,
        size: file.size,
        stream: file.stream(),
      }

      const onConflict = parseImportConflictPolicy(body['onConflict'])
      if (!onConflict) {
        return c.json(createApiError('VALIDATION_ERROR', "onConflict must be 'fail', 'skip' or 'overwrite'"), 400)
      }

      const targetDir = parseImportTargetDir(body['targetDir'])
      if (targetDir === undefined) {
        return c.json(createApiError('VALIDATION_ERROR', 'targetDir must be a relative folder path without . or .. segments'), 400)
      }

      const result = await this.importService.importFile(vaultId, uploadedFile, onConflict, targetDir)
      const importedPath = targetDir === '' ? file.name : `${targetDir}/${file.name}`

      // Publish vault:change event (the writing window skips its own echo)
      if (result.imported > 0) {
        await this.publishVaultChange(vaultId, 'saved', importedPath, session.userId, session.username, clientOriginOf(c))
      }

      return c.json({ path: importedPath, name: file.name, size: file.size, skipped: result.skipped }, 201)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * POST /vaults/:vaultId/import/folder — Imports a folder (multiple files) into a vault.
   * Parses multipart form data with multiple files (including relative paths),
   * calls importService.importFolder(vaultId, files), returns 201.
   */
  async importFolder(c: Context): Promise<Response> {
    if (!this.importService) {
      const apiError = createApiError('INTERNAL_ERROR', 'Import service not configured')
      return c.json(apiError, 500)
    }

    const vaultId = c.req.param('vaultId') as string

    try {
      const session = c.get('session') as SessionContext

      const body = await c.req.parseBody({ all: true })

      // Files can come as 'files' (array) or 'files[]'
      const rawFiles = body['files'] || body['files[]']
      const relativePaths = body['relativePaths'] || body['relativePaths[]']

      if (!rawFiles) {
        const apiError = createApiError('VALIDATION_ERROR', 'Missing required files field')
        return c.json(apiError, 400)
      }

      // Normalize to array
      const fileArray = Array.isArray(rawFiles) ? rawFiles : [rawFiles]
      const pathArray = Array.isArray(relativePaths) ? relativePaths : relativePaths ? [relativePaths] : []

      const uploadedFiles: UploadedFile[] = []
      let dirCount = 0
      const createdDirs = new Set<string>()

      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i]
        if (!(file instanceof File)) continue

        // Use the relativePath from form data if available, otherwise use file name
        const relPath = (pathArray[i] as string) || file.name

        uploadedFiles.push({
          name: file.name,
          relativePath: relPath,
          size: file.size,
          stream: file.stream(),
        })

        // Count unique directories
        const segments = relPath.split('/').filter((s: string) => s.length > 0)
        for (let j = 1; j < segments.length; j++) {
          createdDirs.add(segments.slice(0, j).join('/'))
        }
      }

      if (uploadedFiles.length === 0) {
        const apiError = createApiError('VALIDATION_ERROR', 'No valid files provided')
        return c.json(apiError, 400)
      }

      dirCount = createdDirs.size

      const onConflict = parseImportConflictPolicy(body['onConflict'])
      if (!onConflict) {
        return c.json(createApiError('VALIDATION_ERROR', "onConflict must be 'fail', 'skip' or 'overwrite'"), 400)
      }

      const targetDir = parseImportTargetDir(body['targetDir'])
      if (targetDir === undefined) {
        return c.json(createApiError('VALIDATION_ERROR', 'targetDir must be a relative folder path without . or .. segments'), 400)
      }

      const result = await this.importService.importFolder(vaultId, uploadedFiles, onConflict, targetDir)

      // Publish vault:change event (the writing window skips its own echo)
      if (result.imported > 0) {
        const onlyPath = uploadedFiles.length === 1 ? uploadedFiles[0]!.relativePath : null
        const changedPath = onlyPath === null ? '/' : targetDir === '' ? onlyPath : `${targetDir}/${onlyPath}`
        await this.publishVaultChange(vaultId, 'saved', changedPath, session.userId, session.username, clientOriginOf(c))
      }

      return c.json({
        importedFiles: result.imported,
        skippedFiles: result.skipped,
        overwrittenFiles: result.overwritten,
        importedFolders: dirCount,
      }, 201)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * DELETE /vaults/:vaultId/content?path=... — Deletes content within a vault.
   * Extracts vaultId and `path` query param, calls vaultService.deleteContent(vaultId, path),
   * returns 204.
   */
  async deleteContent(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string
    const rawPath = c.req.query('path')

    if (!rawPath) {
      const apiError = createApiError('PATH_TRAVERSAL', 'Missing required query parameter: path')
      return c.json(apiError, 400)
    }

    // Already decoded by Hono (see getFileContent).
    const decodedPath = rawPath

    try {
      await this.vaultService.deleteContent(vaultId, decodedPath)

      // Notify link index hook. Not restricted to `.md`: deleting a folder
      // removes every note inside it, and that path carries no extension. The
      // hook is a no-op for paths that aren't indexed.
      if (this.linkIndexHook) {
        await this.linkIndexHook.onFileDeleted(vaultId, decodedPath)
      }

      // Publish vault:change event (the writing window skips its own echo)
      const session = c.get('session') as SessionContext
      await this.publishVaultChange(vaultId, 'deleted', decodedPath, session.userId, session.username, clientOriginOf(c))

      // Record activity (fire-and-forget)
      void this.activityService?.record(vaultId, {
        type: 'note.deleted',
        path: decodedPath,
        user: session.username,
        origin: 'web',
      })

      return c.body(null, 204)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * PUT /vaults/:vaultId/move — Moves a file or folder within a vault.
   * Parses JSON body { sourcePath, destinationPath }, validates with Zod,
   * checks write access via VaultAccessControlService,
   * calls vaultService.moveContent(vaultId, sourcePath, destinationPath),
   * returns 200 with { newPath }.
   */
  async moveContent(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    try {
      const body = await c.req.json().catch(() => INVALID_JSON)
      if (body === INVALID_JSON) return c.json(INVALID_JSON_ERROR(), 400)
      const parsed = moveRequestSchema.safeParse(body)

      if (!parsed.success) {
        const firstError = parsed.error.issues[0]
        const message = firstError ? firstError.message : 'Invalid request body'
        const apiError = createApiError('VALIDATION_ERROR', message)
        return c.json(apiError, 400)
      }

      const { sourcePath, destinationPath } = parsed.data

      // Snapshot the tree before the move — Link-Migration needs it to resolve
      // bare-name wikilinks against paths that are about to disappear.
      const oldTree = this.linkIndexHook ? await this.vaultService.getVaultTree(vaultId) : null

      const result = await this.vaultService.moveContent(vaultId, sourcePath, destinationPath)

      // Re-home the moved path in the link index — its own forward-link entry
      // for a file, every descendant's for a folder. Not restricted to `.md`
      // (a folder path has no extension) and awaited, so the Link-Migration
      // below resolves backlinks against the new paths rather than paths that
      // no longer exist.
      if (this.linkIndexHook) {
        await this.linkIndexHook.onFileRenamed(vaultId, sourcePath, result.newPath)
      }

      const session = c.get('session') as SessionContext

      // Link-Migration: rewrite wikilinks in other files pointing at the old
      // path(s), synchronously — awaited before the response is returned.
      const linkMigrationWarnings = this.linkIndexHook && oldTree
        ? await this.runLinkMigration(this.linkIndexHook, vaultId, oldTree, sourcePath, result.newPath, session, clientOriginOf(c))
        : undefined

      // Publish vault:change event (the writing window skips its own echo)
      await this.publishVaultChange(vaultId, 'renamed', result.newPath, session.userId, session.username, clientOriginOf(c))

      // Record activity: a move is one note.moved carrying old + new path (D3)
      void this.activityService?.record(vaultId, {
        type: 'note.moved',
        path: result.newPath,
        oldPath: sourcePath,
        user: session.username,
        origin: 'web',
      })

      return c.json(linkMigrationWarnings ? { ...result, linkMigrationWarnings } : result, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * PUT /vaults/:vaultId/rename — Renames a file or folder within a vault.
   * Parses JSON body { path, newName }, validates with Zod,
   * checks write access via VaultAccessControlService,
   * calls vaultService.renameContent(vaultId, path, newName),
   * returns 200 with { newPath }.
   */
  async renameContent(c: Context): Promise<Response> {
    const vaultId = c.req.param('vaultId') as string

    try {
      const body = await c.req.json().catch(() => INVALID_JSON)
      if (body === INVALID_JSON) return c.json(INVALID_JSON_ERROR(), 400)
      const parsed = renameRequestSchema.safeParse(body)

      if (!parsed.success) {
        const firstError = parsed.error.issues[0]
        const message = firstError ? firstError.message : 'Invalid request body'
        const apiError = createApiError('VALIDATION_ERROR', message)
        return c.json(apiError, 400)
      }

      const { path: filePath, newName } = parsed.data

      // Snapshot the tree before the rename — Link-Migration needs it to
      // resolve bare-name wikilinks against paths that are about to disappear.
      const oldTree = this.linkIndexHook ? await this.vaultService.getVaultTree(vaultId) : null

      const result = await this.vaultService.renameContent(vaultId, filePath, newName)

      // Re-home the renamed path in the link index — see moveContent above for
      // why this covers folders and is awaited.
      if (this.linkIndexHook) {
        await this.linkIndexHook.onFileRenamed(vaultId, filePath, result.newPath)
      }

      const session = c.get('session') as SessionContext

      // Link-Migration: rewrite wikilinks in other files pointing at the old
      // path(s), synchronously — awaited before the response is returned.
      const linkMigrationWarnings = this.linkIndexHook && oldTree
        ? await this.runLinkMigration(this.linkIndexHook, vaultId, oldTree, filePath, result.newPath, session, clientOriginOf(c))
        : undefined

      // Publish vault:change event (the writing window skips its own echo)
      await this.publishVaultChange(vaultId, 'renamed', result.newPath, session.userId, session.username, clientOriginOf(c))

      // Record activity: a rename is one note.moved carrying old + new path (D3)
      void this.activityService?.record(vaultId, {
        type: 'note.moved',
        path: result.newPath,
        oldPath: filePath,
        user: session.username,
        origin: 'web',
      })

      return c.json(linkMigrationWarnings ? { ...result, linkMigrationWarnings } : result, 200)
    } catch (error) {
      return this.handleError(c, error)
    }
  }

  /**
   * Runs Link-Migration for a rename/move: computes the {oldPath, newPath}
   * pairs affected (one per descendant file for a folder operation), invokes
   * the hook for each, publishes a `saved` vault:change event for every file
   * it actually rewrote, and collects failures into a flat warnings list
   * (the rename/move itself already succeeded by this point and is not
   * rolled back on a partial migration failure).
   */
  private async runLinkMigration(
    hook: LinkIndexHook,
    vaultId: string,
    oldTree: DirectoryTree,
    sourcePath: string,
    newPath: string,
    session: SessionContext,
    originId: string | null,
  ): Promise<{ path: string; reason: string }[] | undefined> {
    const pairs = computeAffectedFilePairs(oldTree, sourcePath, newPath)
    const failures: { path: string; reason: string }[] = []

    for (const pair of pairs) {
      const migrationResult = await hook.migrateLinks(vaultId, pair.oldPath, pair.newPath, oldTree)
      for (const migrated of migrationResult.migratedFiles) {
        await this.publishVaultChange(vaultId, 'saved', migrated.path, session.userId, session.username, originId)
      }
      failures.push(...migrationResult.failedFiles)
    }

    // A folder move runs one migration per file: the same notice must not repeat for each of them.
    return mergeMigrationFailures(failures)
  }

  /**
   * Publishes a vault:change event via the event bus after a file operation.
   * Targets only the vault's owner and users it's been explicitly shared with.
   */
  private async publishVaultChange(
    vaultId: string,
    action: 'saved' | 'deleted' | 'renamed',
    filePath: string,
    userId: string,
    username: string,
    originId: string | null,
  ): Promise<void> {
    if (!this.eventBus) return

    // The change is already on disk: a failure here must not turn the request into a 500 (the client
    // would retry a write that happened). Other tabs miss one update; that is worth a log line.
    try {
      const target = { kind: 'users' as const, userIds: await this.accessControl.getUsersWithAccess(vaultId) }
      this.eventBus.publish({
        type: 'vault:change',
        payload: { vaultId, action, path: filePath, userId, username, originId },
        target,
      })
    } catch (error) {
      this.logger.warn('Could not publish the vault change', { vaultId, action, error: error instanceof Error ? error.message : String(error) })
    }
  }

  /**
   * Maps domain errors to HTTP status codes and structured ApiError responses.
   */
  private handleError(c: Context, error: unknown): Response {
    // VaultAccessDeniedError — 403 (no write permission)
    if (error instanceof VaultAccessDeniedError) {
      this.logger.warn('Vault access denied', { vaultId: error.vaultId, userId: error.userId, requiredPermission: error.requiredPermission })
      const apiError = createApiError('FORBIDDEN', error.message)
      return c.json(apiError, 403)
    }

    // VaultValidationError — 400 or 409 depending on code
    if (error instanceof VaultValidationError) {
      if (error.code === 'VAULT_NAME_CONFLICT') {
        this.logger.warn('Vault name conflict', { message: error.message })
        const apiError = createApiError('VAULT_NAME_CONFLICT', error.message)
        return c.json(apiError, 409)
      }
      this.logger.warn('Vault validation error', { code: error.code, message: error.message })
      const apiError = createApiError('VALIDATION_ERROR', error.message)
      return c.json(apiError, 400)
    }

    if (error instanceof VaultNotFoundError) {
      this.logger.warn('Vault not found', { vaultId: error.vaultId })
      const apiError = createApiError('VAULT_NOT_FOUND', error.message)
      return c.json(apiError, 404)
    }

    if (error instanceof PathTraversalError) {
      this.logger.warn('Path traversal detected', { rawPath: error.rawPath })
      const apiError = createApiError('PATH_TRAVERSAL', error.message)
      return c.json(apiError, 400)
    }

    // Import-related errors
    if (error instanceof InvalidFilenameError) {
      this.logger.warn('Invalid filename', { message: error.message })
      const apiError = createApiError('INVALID_FILENAME', error.message)
      return c.json(apiError, 400)
    }

    if (error instanceof FileTooLargeError) {
      this.logger.warn('File too large', { message: error.message })
      const apiError = createApiError('FILE_TOO_LARGE', error.message)
      return c.json(apiError, 413)
    }

    if (error instanceof BusinessFileTooLargeError) {
      this.logger.warn('File too large', { message: error.message })
      const apiError = createApiError('FILE_TOO_LARGE', error.message)
      return c.json(apiError, 413)
    }

    if (error instanceof FileConflictError) {
      this.logger.warn('File conflict', { message: error.message })
      const apiError = createApiError('FILE_CONFLICT', error.message)
      return c.json(apiError, 409)
    }

    if (error instanceof DepthExceededError) {
      this.logger.warn('Depth exceeded', { message: error.message })
      const apiError = createApiError('DEPTH_EXCEEDED', error.message)
      return c.json(apiError, 400)
    }

    if (error instanceof FileCountExceededError) {
      this.logger.warn('File count exceeded', { message: error.message })
      const apiError = createApiError('FILE_COUNT_EXCEEDED', error.message)
      return c.json(apiError, 400)
    }

    // ConflictError — 409 (ETag mismatch)
    if (error instanceof ConflictError) {
      this.logger.warn('ETag conflict detected', { currentEtag: error.currentEtag, providedEtag: error.providedEtag })
      const apiError = createApiError('CONFLICT', error.message)
      return c.json(apiError, 409)
    }

    // InvalidMoveError — 400 (destination is subdirectory of source)
    if (error instanceof InvalidMoveError) {
      this.logger.warn('Invalid move operation', { sourcePath: error.sourcePath, destinationPath: error.destinationPath })
      const apiError = createApiError('INVALID_MOVE', error.message)
      return c.json(apiError, 400)
    }

    // BusinessFileConflictError — 409 (file/folder already exists at target)
    if (error instanceof BusinessFileConflictError) {
      this.logger.warn('File conflict at target path', { targetPath: error.targetPath })
      const apiError = createApiError('CONFLICT', error.message)
      return c.json(apiError, 409)
    }

    // InvalidNameError — 400 (invalid characters in name)
    if (error instanceof InvalidNameError) {
      this.logger.warn('Invalid name', { name: error.invalidName, reason: error.reason })
      const apiError = createApiError('VALIDATION_ERROR', error.message)
      return c.json(apiError, 400)
    }

    // StorageError — 500
    if (error instanceof StorageError) {
      this.logger.error('Storage error', { message: error.message })
      const apiError = createApiError('STORAGE_ERROR', error.message)
      return c.json(apiError, 500)
    }

    // VaultHasActiveSharesError — 409 (vault still shared)
    if (error instanceof VaultHasActiveSharesError) {
      this.logger.warn('Vault has active shares', { vaultId: error.vaultId, shareCount: error.activeShares.length })
      const apiError = createApiError('VAULT_HAS_ACTIVE_SHARES', error.message)
      return c.json(apiError, 409)
    }

    // File not found (ENOENT)
    if (isNodeError(error) && error.code === 'ENOENT') {
      this.logger.warn('File not found', { message: error.message })
      const apiError = createApiError('FILE_NOT_FOUND', 'File not found')
      return c.json(apiError, 404)
    }

    // Path is a directory, not a file (EISDIR) — a client probing whether a folder exists
    if (isNodeError(error) && error.code === 'EISDIR') {
      this.logger.warn('Path is a directory', { message: error.message })
      const apiError = createApiError('IS_A_DIRECTORY', 'Path is a directory')
      return c.json(apiError, 400)
    }

    // Permission denied (EACCES)
    if (isNodeError(error) && error.code === 'EACCES') {
      this.logger.warn('Permission denied', { message: error.message })
      const apiError = createApiError('PERMISSION_DENIED', 'Permission denied')
      return c.json(apiError, 403)
    }

    // Unknown / internal errors
    this.logger.error('Unexpected error', {
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    })
    const apiError = createApiError('INTERNAL_ERROR', 'Internal server error')
    return c.json(apiError, 500)
  }
}

// --- Helper: Content-Type mapping from file extension ---
// The map itself lives in ../vault/mime.js — the MCP layer maps the same
// extensions for its own (base64) payloads.

/**
 * Content types that browsers will parse and execute as active documents
 * (embedded `<script>`) when opened as a top-level navigation. These must
 * never be served with `Content-Disposition: inline`.
 */
const INLINE_UNSAFE_CONTENT_TYPES = new Set([
  'image/svg+xml',
  'text/html; charset=utf-8',
  // XML can carry an XSLT/processing-instruction stylesheet that executes script
  // when opened as a top-level document in some browsers — force a download too.
  'application/xml; charset=utf-8',
])

function isInlineUnsafeContentType(contentType: string): boolean {
  return INLINE_UNSAFE_CONTENT_TYPES.has(contentType)
}

// --- RouteModule Interface ---

export interface RouteModule {
  register(router: Hono): void
}

// --- VaultRouteModule ---

export class VaultRouteModule implements RouteModule {
  constructor(private readonly controller: IVaultController) {}

  register(router: Hono): void {
    // GET routes (existing)
    router.get('/vaults', (c) => this.controller.listVaults(c))
    router.get('/vaults/:vaultId/tree', (c) => this.controller.getVaultTree(c))
    router.get('/vaults/:vaultId/files', (c) => this.controller.getFileContent(c))
    router.get('/vaults/:vaultId/entries', (c) => this.controller.getEntry(c))

    // PUT routes
    router.patch('/vaults/:vaultId', (c) => this.controller.renameVault(c))
    router.put('/vaults/:vaultId/files', (c) => this.controller.saveFile(c))
    router.put('/vaults/:vaultId/move', (c) => this.controller.moveContent(c))
    router.put('/vaults/:vaultId/rename', (c) => this.controller.renameContent(c))

    // POST routes (new)
    router.post('/vaults', (c) => this.controller.createVault(c))
    router.post('/vaults/:vaultId/import/file', (c) => this.controller.importFile(c))
    router.post('/vaults/:vaultId/import/folder', (c) => this.controller.importFolder(c))

    // DELETE routes (new)
    router.delete('/vaults/:vaultId', (c) => this.controller.deleteVault(c))
    router.delete('/vaults/:vaultId/content', (c) => this.controller.deleteContent(c))
  }
}

// --- Re-exports ---

export { createAdminRoutes, AdminRouteModule, AdminController } from './adminRoutes.js'
export type { IAdminController, AdminRouteDependencies } from './adminRoutes.js'

// --- Router Factory ---

export function createRouter(registry: RouteModule[]): Hono {
  const router = new Hono()
  for (const module of registry) {
    module.register(router)
  }
  return router
}

// --- Re-exports from route modules ---

export { AuthController, AuthRouteModule } from './authRoutes.js'
export type { IAuthController } from './authRoutes.js'

export { createTrashRoutes } from './trashRoutes.js'
export type { TrashRouteDependencies } from './trashRoutes.js'
