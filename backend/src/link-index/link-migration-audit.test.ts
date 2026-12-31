import { describe, it, expect, vi } from 'vitest'
import { LinkMigrationService, mergeMigrationFailures, SEARCH_NOTICE_PATH } from './link-migration-service.js'
import type { ILinkIndex } from './types.js'
import type { IVaultService } from '../business/index.js'
import type { ISearchService, SearchResponse } from '../search/types.js'
import type { ILogger } from '../logger/index.js'
import type { DirectoryTree } from '../vault/index.js'

const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as unknown as ILogger
const tree: DirectoryTree = {
  name: 'vault', type: 'directory', path: '', children: [
    { name: 'Hello.md', type: 'file', path: 'Hello.md' },
    { name: 'Ref.md', type: 'file', path: 'Ref.md' },
  ],
}

function vaultWith(content: string, isTruncated = false) {
  const saveFile = vi.fn(async () => ({ path: '', name: '', size: 0, etag: 'n', created: false }))
  const vault = {
    getFileContent: vi.fn(async () => ({ path: 'Ref.md', name: 'Ref.md', content, size: content.length, encoding: 'utf-8', isBinary: false, isTruncated, etag: 'e1' })),
    saveFile,
  } as unknown as IVaultService
  return { vault, saveFile }
}

function search(response: Partial<SearchResponse> | Error): ISearchService {
  return {
    search: response instanceof Error
      ? vi.fn().mockRejectedValue(response)
      : vi.fn().mockResolvedValue({ results: [], totalHits: 0, filesSearched: 0, truncated: false, skippedFiles: [], durationMs: 0, ...response }),
    searchMultiVault: vi.fn(),
  }
}

const index = { getBacklinks: () => ['Ref.md'], updateFile: vi.fn() } as unknown as ILinkIndex

describe('LinkMigrationService write safety', () => {
  it('does not save a rewrite of a truncated read', async () => {
    const { vault, saveFile } = vaultWith('See [[Hello]]', true)
    const result = await new LinkMigrationService(vault, search({}), () => index, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(saveFile).not.toHaveBeenCalled()
    expect(result.failedFiles.map((f) => f.path)).toEqual(['Ref.md'])
  })

  it('saves with the etag it read', async () => {
    const { vault, saveFile } = vaultWith('See [[Hello]]')
    await new LinkMigrationService(vault, search({}), () => index, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(saveFile).toHaveBeenCalledWith('v', 'Ref.md', 'See [[New]]', 'e1')
  })

  it('reports a failed candidate search instead of swallowing it', async () => {
    const { vault } = vaultWith('x')
    const result = await new LinkMigrationService(vault, search(new Error('index down')), () => index, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(result.failedFiles.some((f) => f.reason.includes('index down'))).toBe(true)
  })

  it('a search notice is not tagged with the moved file and says nothing failed per file', async () => {
    const { vault } = vaultWith('x')
    const result = await new LinkMigrationService(vault, search({ truncated: true, truncationMessage: 'Dateilimit' }), () => index, logger)
      .migrateLinks('v', 'Hello.md', 'New.md', tree)
    const notice = result.failedFiles.find((f) => f.reason.includes('Dateilimit'))
    expect(notice?.path).toBe(SEARCH_NOTICE_PATH)
    expect(notice?.path).not.toBe('Hello.md')
    expect(notice?.reason).toContain('kein Dateifehler')
  })

  it('merges the repeated notices of a folder move', () => {
    const n = { path: SEARCH_NOTICE_PATH, reason: 'same' }
    expect(mergeMigrationFailures([n, { ...n }, { path: 'a.md', reason: 'x' }, { path: 'a.md', reason: 'y' }])).toHaveLength(3)
    expect(mergeMigrationFailures([])).toBeUndefined()
  })

  it('reports a cut-off candidate search', async () => {
    const { vault } = vaultWith('x')
    const result = await new LinkMigrationService(vault, search({ truncated: true, truncationReason: 'file_limit', truncationMessage: 'Dateilimit' }), () => index, logger)
      .migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(result.failedFiles.some((f) => f.reason.includes('Dateilimit'))).toBe(true)
  })

  it('reports an unreadable file the search had to skip', async () => {
    const { vault } = vaultWith('x')
    const result = await new LinkMigrationService(vault, search({ skippedFiles: [{ path: 'Locked.md', reason: 'unreadable' }] }), () => index, logger)
      .migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(result.failedFiles).toContainEqual({ path: 'Locked.md', reason: expect.any(String) })
  })
})
