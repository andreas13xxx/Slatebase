// MCP Tool Handlers — list_vaults, get_vault_structure, search_vault, read_file,
//                     query_base, write_file, create_directory, delete_file, move_file, rename_file

import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import {
  VaultNotFoundError,
  VaultAccessDeniedError,
  FileTooLargeError,
  ConflictError,
  StorageError,
  InvalidMoveError,
  FileConflictError,
  InvalidNameError,
} from '../business/index.js'
import type { UserIgnoreResolver } from '../obsidian-config/user-ignore.js'
import type { DirectoryTree } from '../vault/index.js'
import { PathTraversalError, isBinaryContent } from '../vault/index.js'
import { getMediaTypeFromExtension } from '../vault/mime.js'
import { computeAffectedFilePairs, mergeMigrationFailures } from '../link-index/index.js'
import type { ILogger } from '../logger/index.js'
import type { ILinkIndex } from '../link-index/index.js'
import type { McpConfig } from './config.js'
import { mcpToolError, mcpToolSuccess } from './tool-results.js'
import { registerQueryBase } from './query-base-tool.js'
import { registerErrorReportTools, type ErrorReportToolDeps } from './error-report-tools.js'
import { resolveContainedPath } from './real-path.js'
import {
  MCP_ERROR_ACCESS_DENIED,
  MCP_ERROR_NOT_FOUND,
  MCP_ERROR_FILE_TOO_LARGE,
  MCP_ERROR_INVALID_PARAMS,
  MCP_ERROR_CONFLICT,
  MCP_ERROR_STORAGE,
} from './error-codes.js'

// ─── Helper: Count files recursively in a DirectoryTree ──────────────────────

/**
 * Recursively counts all file entries in a DirectoryTree.
 */
function countFiles(tree: DirectoryTree): number {
  if (tree.type === 'file') return 1
  let count = 0
  if (tree.children) {
    for (const child of tree.children) {
      count += countFiles(child)
    }
  }
  return count
}

// ─── Helper: Collect all file paths from a DirectoryTree ─────────────────────

/**
 * Collects all file relative paths from a DirectoryTree, sorted alphabetically.
 * Stops at maxFiles to prevent resource exhaustion.
 */
function collectFilePaths(tree: DirectoryTree, maxFiles: number, isExcluded: (path: string) => boolean = () => false): string[] {
  const paths: string[] = []
  collectFilePathsRecursive(tree, paths, maxFiles, isExcluded)
  paths.sort((a, b) => a.localeCompare(b))
  return paths.slice(0, maxFiles)
}

function collectFilePathsRecursive(node: DirectoryTree, paths: string[], maxFiles: number, isExcluded: (path: string) => boolean): void {
  if (paths.length >= maxFiles) return
  if (node.type === 'file') {
    // Files the vault lists under "Excluded files" stay out of the count too, so they cannot crowd out real hits.
    if (!isExcluded(node.path)) paths.push(node.path)
    return
  }
  if (node.children) {
    for (const child of node.children) {
      if (paths.length >= maxFiles) return
      collectFilePathsRecursive(child, paths, maxFiles, isExcluded)
    }
  }
}

// ─── Search result type ──────────────────────────────────────────────────────

interface SearchResult {
  path: string
  name: string
  snippet: string
  hitCount: number
}

// ─── Helper: Run Link-Migration for a move/rename ─────────────────────────────

/**
 * Runs Link-Migration for a move/rename (Requirement 3, graph-polish-link-integrity):
 * computes the {oldPath, newPath} pairs affected (one per descendant file for a
 * folder operation) and invokes `deps.migrateLinks` for each. Returns undefined
 * when nothing failed, or a flat list of failures otherwise — the move/rename
 * itself already succeeded by this point and is never rolled back.
 */
async function runLinkMigration(
  deps: ToolHandlerDeps,
  vaultId: string,
  oldTree: DirectoryTree,
  sourcePath: string,
  newPath: string,
): Promise<{ path: string; reason: string }[] | undefined> {
  if (!deps.migrateLinks) return undefined

  const pairs = computeAffectedFilePairs(oldTree, sourcePath, newPath)
  const failures: { path: string; reason: string }[] = []

  for (const pair of pairs) {
    const result = await deps.migrateLinks(vaultId, pair.oldPath, pair.newPath, oldTree)
    failures.push(...result.failedFiles)
  }

  return mergeMigrationFailures(failures)
}

/**
 * Returns an MCP error result if the session's OAuth scope lacks `mcp:write`, else null.
 * Checked in addition to the vault-level `checkWriteAccess`, never instead of it.
 */
function writeScopeError(deps: ToolHandlerDeps): ReturnType<typeof mcpToolError> | null {
  const scope = deps.getScope?.()
  if (scope === undefined || scope.includes('mcp:write')) return null
  return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: this connection was granted read-only access')
}

// ─── Tool Registration ───────────────────────────────────────────────────────

/**
 * Dependencies required by the MCP tool handlers.
 */
export interface ToolHandlerDeps {
  vaultService: IVaultService
  /** The vault's "Excluded files" (app.json `userIgnoreFilters`); `search_vault` leaves matching files out. */
  userIgnore?: UserIgnoreResolver
  vaultAccessControl: IVaultAccessControl
  logger: ILogger
  mcpConfig: McpConfig
  /** Returns the userId for the current MCP session. */
  getUserId: () => string
  /**
   * Returns the OAuth scope of the current MCP session, or undefined for a manually created
   * token (full rights of the user). A session without `mcp:write` cannot use the write tools.
   */
  getScope?: () => readonly string[] | undefined
  /**
   * Optional — when set, move_file/rename_file rewrite wikilinks elsewhere in
   * the vault that pointed at the old path (Link-Migration), mirroring the
   * REST API's `moveContent`/`renameContent` behavior (see
   * `.kiro/specs/graph-polish-link-integrity/`). `oldTree` must be the
   * DirectoryTree snapshot taken just before the move/rename.
   */
  migrateLinks?: (vaultId: string, oldPath: string, newPath: string, oldTree: DirectoryTree) => Promise<{
    migratedFiles: { path: string; replacements: number }[]
    failedFiles: { path: string; reason: string }[]
  }>
  /**
   * Optional — when set, publishes a realtime vault:change event after a
   * successful write/delete/move/rename, so open sessions (including the
   * calling user's own browser tabs, which the MCP write bypasses entirely)
   * refresh their file tree instead of only picking up the change on next
   * manual reload.
   */
  publishVaultChange?: (vaultId: string, action: 'saved' | 'deleted' | 'renamed', path: string, userId: string) => Promise<void>
  /**
   * Optional — resolves a vault's link index. When set, the `query_base` tool
   * is registered (it evaluates a `.base` file against the index's metadata).
   */
  linkIndexResolver?: (vaultId: string) => Promise<ILinkIndex | undefined>
  /** Optional — the `bases` feature toggle; `query_base` refuses while it is off (like the REST route). */
  isBasesEnabled?: () => boolean
  /** Optional — the list keys the vault's property-type registry declares (same as the REST route adds). */
  listKeysFor?: (vaultId: string) => Promise<string[]>
  /**
   * Optional — when set, the admin-only `list_error_reports` / `get_error_report` tools are
   * registered (read only; the feature `error-reporting` decides whether new reports arrive).
   */
  errorReports?: ErrorReportToolDeps
  /**
   * Optional — when set, write/delete/move/rename keep the link index in sync,
   * the same way the REST API does. Without it an MCP client can delete a note
   * whose tags and properties then linger in the Graph and in the context
   * panel's tag list until the index is rebuilt.
   */
  linkIndexHook?: {
    onFileSaved(vaultId: string, filePath: string, content: string): void
    onFileDeleted(vaultId: string, filePath: string): void | Promise<void>
    onFileRenamed(vaultId: string, oldPath: string, newPath: string): void | Promise<void>
  }
  /**
   * Optional — when set, write/delete/move/rename record a timeline activity
   * event, the same way the REST API does. The MCP write path is a SECOND
   * entry point to these operations and must carry the same side effect, or an
   * MCP client leaves blind spots in the activity timeline (see
   * `.kiro/specs/activity-timeline/`, lesson in `lessons-learned.md`).
   * `user` is a human-readable actor label resolved by the composition root.
   */
  recordActivity?: ((
    vaultId: string,
    event:
      | { type: 'note.created' | 'note.edited' | 'note.deleted'; path: string; userId: string }
      | { type: 'note.moved'; path: string; oldPath: string; userId: string },
  ) => void) | undefined
}

/**
 * Registers all MCP tool handlers on the given McpServer instance.
 * Tools: list_vaults, get_vault_structure, search_vault, read_file,
 *        write_file, create_directory, delete_file, move_file, rename_file
 *
 * All tools check vault access via VaultAccessControlService before execution.
 * Returns appropriate MCP error codes on failure.
 */
export function registerToolHandlers(server: McpServer, deps: ToolHandlerDeps): void {
  // Read tools
  registerListVaults(server, deps)
  registerGetVaultStructure(server, deps)
  registerSearchVault(server, deps)
  registerReadFile(server, deps)
  // Bases (needs the link index; omitted when no resolver is wired)
  if (deps.linkIndexResolver) registerQueryBase(server, deps, deps.linkIndexResolver)
  // Error reports (admin only; omitted when no service is wired)
  if (deps.errorReports) registerErrorReportTools(server, deps, deps.errorReports)
  // Write tools
  registerWriteFile(server, deps)
  registerCreateDirectory(server, deps)
  registerDeleteFile(server, deps)
  registerMoveFile(server, deps)
  registerRenameFile(server, deps)
}

// ─── list_vaults ─────────────────────────────────────────────────────────────

function registerListVaults(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'list_vaults',
    'List all accessible vaults with ID, name, permission, and file count',
    async () => {
      try {
        const userId = deps.getUserId()
        const vaults = await deps.vaultService.getVaultList(userId)

        const results = await Promise.all(vaults.map(async (vault) => {
          let fileCount = 0
          try {
            const tree = await deps.vaultService.getVaultTree(vault.id)
            fileCount = countFiles(tree)
          } catch (error) {
            // Report 0 files rather than failing the whole listing, but say why.
            deps.logger.warn('list_vaults: the vault tree is not available; reporting 0 files', {
              vaultId: vault.id, error: error instanceof Error ? error.message : String(error),
            })
          }

          return {
            id: vault.id,
            name: vault.name,
            permission: vault.permission ?? 'owner',
            fileCount,
          }
        }))

        return mcpToolSuccess(results)
      } catch (error) {
        deps.logger.error('list_vaults failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
      }
    },
  )
}

// ─── get_vault_structure ─────────────────────────────────────────────────────

function registerGetVaultStructure(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'get_vault_structure',
    'Get the directory tree structure of a vault as JSON',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // Check access
        try {
          await deps.vaultAccessControl.checkReadAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Get tree
        const tree = await deps.vaultService.getVaultTree(args.vaultId)
        return mcpToolSuccess(tree)
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        deps.logger.error('get_vault_structure failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
      }
    },
  )
}

// ─── search_vault ────────────────────────────────────────────────────────────

const MAX_SEARCH_FILES = 1000
const MAX_FILE_SIZE_FOR_SEARCH = 10 * 1024 * 1024 // 10 MB
const SEARCH_TIMEOUT_MS = 30_000
const SNIPPET_LENGTH = 200

function registerSearchVault(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'search_vault',
    'Search for text across all files in a vault (case-insensitive)',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      query: z.string()
        .min(1, 'Search query must not be empty')
        .max(500, 'Search query must not exceed 500 characters'),
      maxResults: z.number()
        .int('maxResults must be an integer')
        .min(1, 'maxResults must be at least 1')
        .max(100, 'maxResults must not exceed 100')
        .optional()
        .default(20),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // Validate query is not whitespace-only
        if (args.query.trim().length === 0) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Search query must not be empty or whitespace-only')
        }

        // Check access
        try {
          await deps.vaultAccessControl.checkReadAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Get vault tree and resolve vault path
        let tree: DirectoryTree
        try {
          tree = await deps.vaultService.getVaultTree(args.vaultId)
        } catch (error) {
          if (error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Collect file paths (max 1000, alphabetical)
        const isExcluded = (await deps.userIgnore?.(args.vaultId)) ?? (() => false)
        const filePaths = collectFilePaths(tree, MAX_SEARCH_FILES, isExcluded)

        // Perform search with timeout
        const results = await searchFiles(
          filePaths,
          (relativePath) => resolveContainedPath(deps.vaultService, args.vaultId, relativePath, deps.logger),
          args.query,
          args.maxResults,
          deps.logger,
        )

        return mcpToolSuccess(results.map(({ path: filePath, name, snippet }) => ({
          path: filePath,
          name,
          snippet,
        })))
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        deps.logger.error('search_vault failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Search failed')
      }
    },
  )
}

/**
 * Performs case-insensitive text search across files.
 * Skips binary files and files larger than 10 MB.
 * Aborts after 30 seconds.
 * Returns results sorted by hit count descending.
 */
async function searchFiles(
  filePaths: string[],
  resolveFile: (relativePath: string) => Promise<string>,
  query: string,
  maxResults: number,
  logger: ILogger,
): Promise<SearchResult[]> {
  const results: SearchResult[] = []
  const queryLower = query.toLowerCase()
  const startTime = Date.now()

  for (const relativePath of filePaths) {
    // Check timeout
    if (Date.now() - startTime > SEARCH_TIMEOUT_MS) {
      logger.warn('search_vault timeout reached', { scannedFiles: filePaths.indexOf(relativePath) })
      break
    }

    try {
      // Defense in depth: the cached tree may predate a symlink created later
      const absolutePath = await resolveFile(relativePath)

      // Check file size
      const stat = await fs.stat(absolutePath)
      if (stat.size > MAX_FILE_SIZE_FOR_SEARCH) {
        continue // Skip oversized files
      }

      if (stat.size === 0) {
        continue // Skip empty files
      }

      // Read first 8192 bytes for binary detection
      const fileHandle = await fs.open(absolutePath, 'r')
      try {
        const sampleSize = Math.min(stat.size, 8192)
        const sampleBuffer = Buffer.alloc(sampleSize)
        await fileHandle.read(sampleBuffer, 0, sampleSize, 0)

        if (isBinaryContent(sampleBuffer)) {
          continue // Skip binary files
        }

        // Read full content for search
        const contentBuffer = Buffer.alloc(stat.size)
        await fileHandle.read(contentBuffer, 0, stat.size, 0)
        const content = contentBuffer.toString('utf-8')
        const contentLower = content.toLowerCase()

        // Count occurrences
        let hitCount = 0
        let firstMatchIndex = -1
        let searchIndex = 0

        while (searchIndex < contentLower.length) {
          const idx = contentLower.indexOf(queryLower, searchIndex)
          if (idx === -1) break
          hitCount++
          if (firstMatchIndex === -1) firstMatchIndex = idx
          searchIndex = idx + 1
        }

        if (hitCount > 0) {
          // Extract snippet (200 chars centered around first match)
          const snippetStart = Math.max(0, firstMatchIndex - Math.floor(SNIPPET_LENGTH / 2))
          const snippetEnd = Math.min(content.length, snippetStart + SNIPPET_LENGTH)
          const snippet = content.slice(snippetStart, snippetEnd)

          results.push({
            path: relativePath,
            name: path.basename(relativePath),
            snippet,
            hitCount,
          })
        }
      } finally {
        await fileHandle.close()
      }
    } catch (error) {
      // Skip unreadable files (graceful degradation), but leave a trace: the result is then incomplete.
      logger.warn('search_vault skipped a file it could not read', { path: relativePath, error: error instanceof Error ? error.message : String(error) })
      continue
    }
  }

  // Sort by hit count descending
  results.sort((a, b) => b.hitCount - a.hitCount)

  // Return top maxResults
  return results.slice(0, maxResults)
}

// ─── read_file ───────────────────────────────────────────────────────────────

/**
 * Builds the `vault://` resource URI for a file, matching the resource
 * template registered in handlers.ts. Each path segment is percent-encoded so
 * spaces and non-ASCII names stay valid inside the URI.
 */
function vaultFileUri(vaultId: string, filePath: string): string {
  const encodedPath = filePath.split('/').map(encodeURIComponent).join('/')
  return `vault://${vaultId}/${encodedPath}`
}

/**
 * Wraps raw file bytes in the MCP content block that fits its media type:
 * images and audio get the dedicated `image`/`audio` blocks that clients can
 * render or play directly, anything else an embedded resource carrying the
 * bytes as a base64 `blob` under the file's `vault://` URI.
 */
function buildBinaryContent(vaultId: string, filePath: string, buffer: Buffer): CallToolResult['content'][number] {
  const mimeType = getMediaTypeFromExtension(filePath)
  const data = buffer.toString('base64')

  if (mimeType.startsWith('image/')) {
    return { type: 'image', data, mimeType }
  }
  if (mimeType.startsWith('audio/')) {
    return { type: 'audio', data, mimeType }
  }
  return {
    type: 'resource',
    resource: { uri: vaultFileUri(vaultId, filePath), blob: data, mimeType },
  }
}

function registerReadFile(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'read_file',
    'Read the content of a single file from a vault. Text files are returned as text, binary files (images, audio, PDFs, ...) base64-encoded.',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      path: z.string().min(1, 'File path is required'),
      encoding: z.enum(['auto', 'base64'])
        .optional()
        .default('auto')
        .describe("'auto' (default): text files are returned as text, binary files base64-encoded. 'base64': always return the raw bytes base64-encoded, even for text files."),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // Check access
        try {
          await deps.vaultAccessControl.checkReadAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Validate file path (path traversal protection)
        let resolvedPath: string
        try {
          resolvedPath = await resolveContainedPath(deps.vaultService, args.vaultId, args.path, deps.logger)
        } catch (error) {
          if (error instanceof PathTraversalError) {
            return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
          }
          if (error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Check file exists
        let stat: Awaited<ReturnType<typeof fs.stat>>
        try {
          stat = await fs.stat(resolvedPath)
        } catch {
          return mcpToolError(MCP_ERROR_NOT_FOUND, 'Resource not found')
        }

        // Check file size — measured on the raw bytes, before base64 expands
        // a binary payload by ~4/3 on the way to the client
        if (stat.size > deps.mcpConfig.maxFileSize) {
          return mcpToolError(MCP_ERROR_FILE_TOO_LARGE, `File too large: ${stat.size} bytes (max: ${deps.mcpConfig.maxFileSize} bytes)`)
        }

        // Read file content
        const buffer = await fs.readFile(resolvedPath)

        // Binary files (and any file when base64 was requested explicitly) go
        // back base64-encoded; everything else stays plain UTF-8 text
        if (args.encoding === 'base64' || isBinaryContent(buffer)) {
          return {
            content: [buildBinaryContent(args.vaultId, args.path, buffer)],
          } satisfies CallToolResult
        }

        // Return text content
        const content = buffer.toString('utf-8')
        return {
          content: [{ type: 'text' as const, text: content }],
        } satisfies CallToolResult
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        deps.logger.error('read_file failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_NOT_FOUND, 'Resource not found')
      }
    },
  )
}

// ─── write_file ──────────────────────────────────────────────────────────────

/**
 * Decodes base64 input into a Buffer, returning null for anything malformed.
 * `Buffer.from(input, 'base64')` silently drops invalid characters, which
 * would turn a truncated or mistyped payload into a corrupt file instead of an
 * error — so the input is validated up front and the result re-encoded to
 * confirm it round-trips. Whitespace (line-wrapped MIME base64) is tolerated.
 */
function decodeBase64Strict(input: string): Buffer | null {
  const normalized = input.replace(/\s/g, '')
  if (normalized.length === 0) return Buffer.alloc(0)
  if (normalized.length % 4 !== 0) return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) return null

  const buffer = Buffer.from(normalized, 'base64')
  if (buffer.toString('base64') !== normalized) return null
  return buffer
}

function registerWriteFile(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'write_file',
    'Create or overwrite a file in a vault — UTF-8 text, or binary content passed base64-encoded. Supports ETag-based conflict detection via optional ifMatch parameter.',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      path: z.string().min(1, 'File path is required'),
      content: z.string().describe('File content: UTF-8 text, or base64-encoded bytes when encoding is "base64"'),
      encoding: z.enum(['utf-8', 'base64'])
        .optional()
        .default('utf-8')
        .describe("'utf-8' (default) writes content as text. 'base64' decodes content into raw bytes first — use this for images, PDFs and other binary files."),
      ifMatch: z.string()
        .optional()
        .describe('Optional ETag for conflict detection. If provided, the write will fail with a conflict error if the file has been modified since the ETag was obtained.'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // OAuth scope first (read-only grants), then the vault-level permission
        const scopeError = writeScopeError(deps)
        if (scopeError !== null) return scopeError

        // Check write access
        try {
          await deps.vaultAccessControl.checkWriteAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: write permission required')
          }
          throw error
        }

        // Decode base64 payloads into raw bytes before handing them to the
        // VaultService — a string would be written as literal base64 text
        let content: string | Buffer = args.content
        if (args.encoding === 'base64') {
          const decoded = decodeBase64Strict(args.content)
          if (decoded === null) {
            return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid base64 content')
          }
          content = decoded
        }

        // Save file via VaultService (handles path validation, size check, atomic write, tree refresh).
        // The MCP limit is passed explicitly so a binary file can be written
        // back at the same size read_file will serve it.
        const result = await deps.vaultService.saveFile(args.vaultId, args.path, content, args.ifMatch, deps.mcpConfig.maxFileSize)

        // Only text markdown is indexed — a base64 payload is a Buffer here.
        if (typeof content === 'string' && (result.path.endsWith('.md') || result.path.endsWith('.canvas'))) {
          deps.linkIndexHook?.onFileSaved(args.vaultId, result.path, content)
        }

        await deps.publishVaultChange?.(args.vaultId, 'saved', result.path, userId)

        // Record timeline activity (second entry point; same side effect as REST)
        deps.recordActivity?.(args.vaultId, {
          type: result.created ? 'note.created' : 'note.edited',
          path: result.path,
          userId,
        })

        return mcpToolSuccess({
          path: result.path,
          name: result.name,
          size: result.size,
          etag: result.etag,
          message: 'File saved successfully',
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        if (error instanceof PathTraversalError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
        }
        if (error instanceof FileTooLargeError) {
          return mcpToolError(MCP_ERROR_FILE_TOO_LARGE, `File too large: ${error.actualSize} bytes (max: ${error.maxSize} bytes)`)
        }
        if (error instanceof ConflictError) {
          return mcpToolError(MCP_ERROR_CONFLICT, `Conflict: file has been modified (current ETag: ${error.currentEtag}, provided: ${error.providedEtag})`)
        }
        if (error instanceof StorageError) {
          return mcpToolError(MCP_ERROR_STORAGE, `Storage error: ${error.message}`)
        }
        deps.logger.error('write_file failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to write file')
      }
    },
  )
}

// ─── create_directory ────────────────────────────────────────────────────────

function registerCreateDirectory(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'create_directory',
    'Create a directory (and any missing intermediate directories) in a vault',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      path: z.string().min(1, 'Directory path is required'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // OAuth scope first (read-only grants), then the vault-level permission
        const scopeError = writeScopeError(deps)
        if (scopeError !== null) return scopeError

        // Check write access
        try {
          await deps.vaultAccessControl.checkWriteAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: write permission required')
          }
          throw error
        }

        // Resolve and validate path
        let resolvedPath: string
        try {
          resolvedPath = await resolveContainedPath(deps.vaultService, args.vaultId, args.path, deps.logger)
        } catch (error) {
          if (error instanceof PathTraversalError) {
            return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid directory path')
          }
          if (error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
          }
          throw error
        }

        // Create directory (recursive — creates intermediate dirs)
        await fs.mkdir(resolvedPath, { recursive: true })

        await deps.publishVaultChange?.(args.vaultId, 'saved', args.path, userId)

        return mcpToolSuccess({
          path: args.path,
          message: 'Directory created successfully',
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        deps.logger.error('create_directory failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to create directory')
      }
    },
  )
}

// ─── delete_file ─────────────────────────────────────────────────────────────

function registerDeleteFile(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'delete_file',
    'Delete a file or folder (recursively) from a vault',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      path: z.string().min(1, 'Path to delete is required'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // OAuth scope first (read-only grants), then the vault-level permission
        const scopeError = writeScopeError(deps)
        if (scopeError !== null) return scopeError

        // Check write access
        try {
          await deps.vaultAccessControl.checkWriteAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: write permission required')
          }
          throw error
        }

        // Delete via VaultService (handles path validation, existence check, tree refresh)
        await deps.vaultService.deleteContent(args.vaultId, args.path)

        // Not restricted to `.md`: deleting a folder removes every note inside
        // it, and that path carries no extension.
        await deps.linkIndexHook?.onFileDeleted(args.vaultId, args.path)

        await deps.publishVaultChange?.(args.vaultId, 'deleted', args.path, userId)

        // Record timeline activity (second entry point; same side effect as REST)
        deps.recordActivity?.(args.vaultId, {
          type: 'note.deleted',
          path: args.path,
          userId,
        })

        return mcpToolSuccess({
          path: args.path,
          message: 'Deleted successfully',
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        if (error instanceof PathTraversalError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return mcpToolError(MCP_ERROR_NOT_FOUND, 'File or folder not found')
        }
        deps.logger.error('delete_file failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to delete')
      }
    },
  )
}

// ─── move_file ───────────────────────────────────────────────────────────────

function registerMoveFile(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'move_file',
    'Move a file or folder to a new location within the same vault. Creates intermediate directories automatically.',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      sourcePath: z.string().min(1, 'Source path is required'),
      destinationPath: z.string().min(1, 'Destination path is required'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // OAuth scope first (read-only grants), then the vault-level permission
        const scopeError = writeScopeError(deps)
        if (scopeError !== null) return scopeError

        // Check write access
        try {
          await deps.vaultAccessControl.checkWriteAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: write permission required')
          }
          throw error
        }

        // Snapshot the tree before the move — Link-Migration needs it to
        // resolve bare-name wikilinks against paths that are about to disappear.
        const oldTree = deps.migrateLinks ? await deps.vaultService.getVaultTree(args.vaultId) : null

        // Move via VaultService (handles path validation, conflict check, tree refresh)
        const result = await deps.vaultService.moveContent(args.vaultId, args.sourcePath, args.destinationPath)

        // Folders included, and awaited before the migration below — see the
        // REST moveContent for why the ordering matters.
        await deps.linkIndexHook?.onFileRenamed(args.vaultId, args.sourcePath, result.newPath)

        const linkMigrationWarnings = oldTree
          ? await runLinkMigration(deps, args.vaultId, oldTree, args.sourcePath, result.newPath)
          : undefined

        await deps.publishVaultChange?.(args.vaultId, 'renamed', result.newPath, userId)

        // Record timeline activity: one note.moved with old + new path (D3)
        deps.recordActivity?.(args.vaultId, {
          type: 'note.moved',
          path: result.newPath,
          oldPath: args.sourcePath,
          userId,
        })

        return mcpToolSuccess({
          sourcePath: args.sourcePath,
          newPath: result.newPath,
          message: 'Moved successfully',
          ...(linkMigrationWarnings ? { linkMigrationWarnings } : {}),
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        if (error instanceof PathTraversalError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
        }
        if (error instanceof InvalidMoveError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, `Invalid move: ${error.message}`)
        }
        if (error instanceof FileConflictError) {
          return mcpToolError(MCP_ERROR_CONFLICT, `Conflict: a file or folder already exists at ${error.targetPath}`)
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return mcpToolError(MCP_ERROR_NOT_FOUND, 'Source file or folder not found')
        }
        if (error instanceof StorageError) {
          return mcpToolError(MCP_ERROR_STORAGE, `Storage error: ${error.message}`)
        }
        deps.logger.error('move_file failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to move')
      }
    },
  )
}

// ─── rename_file ─────────────────────────────────────────────────────────────

function registerRenameFile(server: McpServer, deps: ToolHandlerDeps): void {
  server.tool(
    'rename_file',
    'Rename a file or folder within a vault (stays in the same directory)',
    {
      vaultId: z.string().min(1, 'vaultId is required'),
      path: z.string().min(1, 'Path of the file or folder to rename is required'),
      newName: z.string()
        .min(1, 'New name must not be empty')
        .max(255, 'New name must not exceed 255 characters'),
    },
    async (args) => {
      try {
        const userId = deps.getUserId()

        // OAuth scope first (read-only grants), then the vault-level permission
        const scopeError = writeScopeError(deps)
        if (scopeError !== null) return scopeError

        // Check write access
        try {
          await deps.vaultAccessControl.checkWriteAccess(args.vaultId, userId)
        } catch (error) {
          if (error instanceof VaultAccessDeniedError || error instanceof VaultNotFoundError) {
            return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied: write permission required')
          }
          throw error
        }

        // Snapshot the tree before the rename — Link-Migration needs it to
        // resolve bare-name wikilinks against paths that are about to disappear.
        const oldTree = deps.migrateLinks ? await deps.vaultService.getVaultTree(args.vaultId) : null

        // Rename via VaultService (handles path validation, name validation, conflict check, tree refresh)
        const result = await deps.vaultService.renameContent(args.vaultId, args.path, args.newName)

        // Folders included, and awaited before the migration below — see
        // move_file above.
        await deps.linkIndexHook?.onFileRenamed(args.vaultId, args.path, result.newPath)

        const linkMigrationWarnings = oldTree
          ? await runLinkMigration(deps, args.vaultId, oldTree, args.path, result.newPath)
          : undefined

        await deps.publishVaultChange?.(args.vaultId, 'renamed', result.newPath, userId)

        // Record timeline activity: one note.moved with old + new path (D3)
        deps.recordActivity?.(args.vaultId, {
          type: 'note.moved',
          path: result.newPath,
          oldPath: args.path,
          userId,
        })

        return mcpToolSuccess({
          oldPath: args.path,
          newPath: result.newPath,
          message: 'Renamed successfully',
          ...(linkMigrationWarnings ? { linkMigrationWarnings } : {}),
        })
      } catch (error) {
        if (error instanceof VaultNotFoundError) {
          return mcpToolError(MCP_ERROR_ACCESS_DENIED, 'Access denied')
        }
        if (error instanceof PathTraversalError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, 'Invalid file path')
        }
        if (error instanceof InvalidNameError) {
          return mcpToolError(MCP_ERROR_INVALID_PARAMS, `Invalid name: ${error.message}`)
        }
        if (error instanceof FileConflictError) {
          return mcpToolError(MCP_ERROR_CONFLICT, `Conflict: a file or folder already exists at ${error.targetPath}`)
        }
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return mcpToolError(MCP_ERROR_NOT_FOUND, 'File or folder not found')
        }
        if (error instanceof StorageError) {
          return mcpToolError(MCP_ERROR_STORAGE, `Storage error: ${error.message}`)
        }
        deps.logger.error('rename_file failed', { error: error instanceof Error ? error.message : String(error) })
        return mcpToolError(MCP_ERROR_STORAGE, 'Failed to rename')
      }
    },
  )
}
