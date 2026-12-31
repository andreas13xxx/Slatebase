// Upload Routes — Route module for file upload endpoints

import fs from 'node:fs/promises'
import path from 'node:path'
import type { Context } from 'hono'
import { Hono } from 'hono'
import { z } from 'zod'
import type { ILogger } from '../logger/index.js'
import type { SessionContext } from '../auth/index.js'
import type { IVaultAccessControl } from '../business/index.js'
import type { IVaultRegistry } from '../vault/registry.js'
import { validateFilePath, assertRealPathInsideVault, PathTraversalError } from '../vault/index.js'
import type { IEventBus } from '../realtime/types.js'
import type { UploadConfig } from '../config/index.js'
import { UploadTooLargeError, UploadLimitExceededError } from '../upload/errors.js'
import { generateUniqueFilename } from '../business/unique-filename.js'
import { writeFileExclusive } from '../shared/exclusive-write.js'
import type { IActivityService } from '../activity/index.js'
import { publishVaultChange } from './vaultChangeEvents.js'

// --- Helper: API Error Response ---

interface ApiError {
  code: string
  message: string
  timestamp: string
}

/**
 * Creates a structured API error response object.
 */
function createApiError(code: string, message: string): ApiError {
  return {
    code,
    message,
    timestamp: new Date().toISOString(),
  }
}

// --- Zod Schemas ---

/**
 * Schema for route params on upload endpoints.
 * Validates the `vaultId` param (non-empty, max 24 hex chars).
 */
const uploadParamsSchema = z.object({
  vaultId: z.string().min(1, 'vaultId must not be empty').max(24, 'vaultId too long'),
})

/**
 * Schema for the query parameters on the upload endpoint.
 * `paste` is an optional flag — only the string `"true"` enables paste mode.
 */
const uploadQuerySchema = z.object({
  paste: z.enum(['true', 'false']).optional(),
})

/**
 * Schema for the `targetDir` form field extracted from multipart data.
 * Must be a string with max 1024 chars. Empty string means vault root.
 * Rejects obviously invalid characters (null bytes).
 */
const targetDirSchema = z.string().max(1024, 'targetDir too long').refine(
  (val) => !val.includes('\0'),
  { message: 'targetDir contains invalid characters' },
)

// --- Helper: Generate paste filename ---

/**
 * Generates a filename for image paste uploads in the format:
 * `paste-YYYY-MM-DD-HHmmss.<ext>`
 */
function generatePasteFilename(originalName: string): string {
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const hh = String(now.getHours()).padStart(2, '0')
  const min = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')

  const ext = path.extname(originalName) || '.png'
  return `paste-${yyyy}-${mm}-${dd}-${hh}${min}${ss}${ext}`
}

// --- UploadRouteDependencies ---

/**
 * Dependencies required by the upload route factory.
 */
export interface UploadRouteDependencies {
  accessControl: IVaultAccessControl
  vaultRegistry: IVaultRegistry
  uploadConfig: UploadConfig
  eventBus: IEventBus
  logger: ILogger
  /** Puts uploaded Markdown notes into the link index. */
  linkIndexHook?: { onFileSaved(vaultId: string, filePath: string, content: string): void }
  /** Records `note.created` in the activity timeline (no-op when the feature is off). */
  activityService?: Pick<IActivityService, 'record'> | undefined
}

// --- Upload Route Factory ---

/**
 * Creates a Hono app with the upload route registered.
 * Registers `POST /vaults/:vaultId/upload` for multipart file uploads and image paste.
 *
 * @returns A Hono instance with upload routes registered.
 */
export function createUploadRoutes(deps: UploadRouteDependencies): Hono {
  const { accessControl, vaultRegistry, uploadConfig, eventBus, logger, linkIndexHook, activityService } = deps
  const app = new Hono()

  /**
   * POST /vaults/:vaultId/upload
   *
   * Accepts multipart file uploads (max 50 files, max 100 MB each).
   * Image paste variant: max 10 MB, generates `paste-YYYY-MM-DD-HHmmss.<ext>` filename.
   * Applies unique filename logic for conflicts.
   * Validates file size before writing, rejects oversized files.
   * Publishes `vault:change` event after successful upload.
   *
   * Query params:
   * - `paste=true` — Enables image paste mode (10 MB limit, auto-generated filename)
   *
   * Form fields:
   * - File entries — One or more files to upload
   * - `targetDir` — Target directory within the vault (optional, defaults to root)
   *
   * Returns 201 with `{ uploaded: [{ fileName, path }] }`
   */
  app.post('/vaults/:vaultId/upload', async (c: Context) => {
    const rawParams = { vaultId: c.req.param('vaultId') }
    const paramsParsed = uploadParamsSchema.safeParse(rawParams)
    if (!paramsParsed.success) {
      const firstError = paramsParsed.error.issues[0]
      const message = firstError ? firstError.message : 'Invalid route parameters'
      const apiError = createApiError('VALIDATION_ERROR', message)
      return c.json(apiError, 400)
    }
    const vaultId = paramsParsed.data.vaultId

    // Validate query params
    const rawQuery = { paste: c.req.query('paste') }
    const queryParsed = uploadQuerySchema.safeParse(rawQuery)
    if (!queryParsed.success) {
      const firstError = queryParsed.error.issues[0]
      const message = firstError ? firstError.message : 'Invalid query parameters'
      const apiError = createApiError('VALIDATION_ERROR', message)
      return c.json(apiError, 400)
    }

    const session = c.get('session') as SessionContext | undefined

    if (!session) {
      const error = createApiError('UNAUTHORIZED', 'Missing session context')
      return c.json(error, 401)
    }

    // 1. Check vault exists
    const entry = vaultRegistry.findById(vaultId)
    if (!entry) {
      const error = createApiError('VAULT_NOT_FOUND', `Vault not found: ${vaultId}`)
      return c.json(error, 404)
    }

    // 3. Determine if paste mode
    const isPaste = queryParsed.data.paste === 'true'
    const maxFileSize = isPaste
      ? uploadConfig.maxImagePasteSize
      : uploadConfig.maxFileSizeBytes

    // 4. Parse multipart form data
    let formData: FormData
    try {
      formData = await c.req.formData()
    } catch {
      const apiError = createApiError('VALIDATION_ERROR', 'Invalid multipart form data')
      return c.json(apiError, 400)
    }

    // 5. Extract files and targetDir from form data
    const files: File[] = []
    let targetDir = ''

    for (const [key, value] of formData.entries()) {
      if (value instanceof File) {
        files.push(value)
      } else if (key === 'targetDir' && typeof value === 'string') {
        targetDir = value
      }
    }

    // Validate targetDir
    const targetDirParsed = targetDirSchema.safeParse(targetDir)
    if (!targetDirParsed.success) {
      const firstError = targetDirParsed.error.issues[0]
      const message = firstError ? firstError.message : 'Invalid targetDir'
      const apiError = createApiError('VALIDATION_ERROR', message)
      return c.json(apiError, 400)
    }
    targetDir = targetDirParsed.data

    if (files.length === 0) {
      const apiError = createApiError('VALIDATION_ERROR', 'No files provided')
      return c.json(apiError, 400)
    }

    // 6. Validate file count
    if (files.length > uploadConfig.maxFilesPerDrop) {
      const err = new UploadLimitExceededError(files.length, uploadConfig.maxFilesPerDrop)
      logger.warn('Upload limit exceeded', { fileCount: files.length, max: uploadConfig.maxFilesPerDrop })
      const apiError = createApiError(err.code, err.message)
      return c.json(apiError, 413)
    }

    // 7. Process each file
    const vaultPath = entry.storagePath
    const uploaded: Array<{ fileName: string; path: string }> = []

    try {
      // Determine absolute target directory once
      let absoluteDir: string
      if (targetDir === '') {
        absoluteDir = vaultPath
      } else {
        try {
          absoluteDir = validateFilePath(vaultPath, targetDir)
        } catch (error) {
          if (error instanceof PathTraversalError) {
            const apiError = createApiError('PATH_TRAVERSAL', error.message)
            return c.json(apiError, 400)
          }
          throw error
        }
      }

      // Read existing filenames in target dir for conflict detection
      let existingNames: string[] = []
      try {
        existingNames = await fs.readdir(absoluteDir)
      } catch {
        // Directory doesn't exist yet — no conflicts possible
      }

      // 7a. Validate every size before the first byte is written: a 413 must not leave half a batch behind
      for (const file of files) {
        if (file.size > maxFileSize) {
          const err = new UploadTooLargeError(file.name, maxFileSize)
          logger.warn('File too large', { fileName: file.name, size: file.size, max: maxFileSize })
          const apiError = createApiError(err.code, err.message)
          return c.json(apiError, 413)
        }
      }

      for (const file of files) {
        // 7b. Determine filename
        let desiredName: string
        if (isPaste) {
          desiredName = generatePasteFilename(file.name)
        } else {
          desiredName = file.name
        }

        // 7c-7f. Pick a free name and create the file exclusively. Another request may take the name
        // between the directory listing and the write; then the next free name is tried.
        const buffer = Buffer.from(await file.arrayBuffer())
        let created = false
        for (let attempt = 0; attempt < 20 && !created; attempt++) {
          const uniqueName = generateUniqueFilename(desiredName, existingNames)
          const relativePath = targetDir ? `${targetDir}/${uniqueName}` : uniqueName
          let absolutePath: string
          try {
            absolutePath = validateFilePath(vaultPath, relativePath)
            // Symlink-aware: a link inside the vault must not lead the write (or mkdir) outside
            await assertRealPathInsideVault(vaultPath, absolutePath, { vaultId, requestedPath: relativePath, logger })
          } catch (error) {
            if (error instanceof PathTraversalError) {
              const apiError = createApiError('PATH_TRAVERSAL', error.message)
              return c.json(apiError, 400)
            }
            throw error
          }
          await fs.mkdir(path.dirname(absolutePath), { recursive: true })
          created = await writeFileExclusive(absolutePath, buffer)
          existingNames.push(uniqueName)
          if (created) {
            uploaded.push({ fileName: uniqueName, path: relativePath })
            if (linkIndexHook !== undefined && uniqueName.toLowerCase().endsWith('.md')) {
              linkIndexHook.onFileSaved(vaultId, relativePath, buffer.toString('utf-8'))
            }
            void activityService?.record(vaultId, { type: 'note.created', path: relativePath, user: session.username, origin: 'web' })
          }
        }
        if (!created) throw new Error(`No free file name for ${desiredName}`)
      }
    } catch (error) {
      // Unexpected error during file processing
      logger.error('Upload failed', {
        vaultId,
        message: error instanceof Error ? error.message : String(error),
      })
      // Files written before the failure exist: tell the other clients, or their tree stays stale
      if (uploaded.length > 0) {
        await publishVaultChange({ eventBus, accessControl, logger }, c, vaultId, targetDir || '/', 'saved')
      }
      const apiError = createApiError('INTERNAL_ERROR', 'Upload failed')
      return c.json(apiError, 500)
    }

    // 8. Publish vault:change event, scoped to the vault's owner and shared users (best effort: the files are written)
    await publishVaultChange(
      { eventBus, accessControl, logger }, c, vaultId,
      uploaded.length === 1 ? uploaded[0]!.path : targetDir || '/', 'saved',
    )

    logger.info('Files uploaded', { vaultId, count: uploaded.length, isPaste })

    return c.json({ uploaded }, 201)
  })

  return app
}
