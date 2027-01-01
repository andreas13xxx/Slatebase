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

const index = { getBacklinks: () => ['Ref.md'], isReady: () => false, updateFile: vi.fn() } as unknown as ILinkIndex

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

describe('bare-name links come from the link index, not the capped search', () => {
  const COUNT = 1200
  const sources = Array.from({ length: COUNT }, (_, i) => (i % 2 === 0 ? `Notes/n${i}.md` : `Notes/_n${i}.md`))
  const bigTree: DirectoryTree = {
    name: 'vault', type: 'directory', path: '', children: [
      { name: 'Sub', type: 'directory', path: 'Sub', children: [{ name: 'Hello.md', type: 'file', path: 'Sub/Hello.md' }] },
      { name: 'Notes', type: 'directory', path: 'Notes', children: sources.map((p) => ({ name: p.split('/')[1]!, type: 'file' as const, path: p })) },
    ],
  }

  it('rewrites every bare-name link in a vault with more than 1000 notes when the search finds none', { timeout: 60000 }, async () => {
    const saveFile = vi.fn(async () => ({ path: '', name: '', size: 0, etag: 'n', created: false }))
    const vault = {
      getFileContent: vi.fn(async (_v: string, p: string) => ({ path: p, name: p, content: 'See [[Hello]]', size: 13, encoding: 'utf-8', isBinary: false, isTruncated: false, etag: 'e' })),
      saveFile,
    } as unknown as IVaultService
    const idx = { getBacklinks: () => [], isReady: () => true, getFilesLinkingByName: vi.fn(() => sources), updateFile: vi.fn() } as unknown as ILinkIndex
    const searchService = search({})
    const result = await new LinkMigrationService(vault, searchService, () => idx, logger).migrateLinks('v', 'Sub/Hello.md', 'Sub/Moved.md', bigTree)
    expect(result.migratedFiles).toHaveLength(COUNT)
    expect(result.failedFiles).toEqual([])
    expect(saveFile).toHaveBeenCalledTimes(COUNT)
  })

  it('unites index and search: a link only the search sees (stale index) is rewritten too', async () => {
    const { vault, saveFile } = vaultWith('See [[Hello]]')
    const idx = { getBacklinks: () => [], isReady: () => true, getFilesLinkingByName: vi.fn(() => []), updateFile: vi.fn() } as unknown as ILinkIndex
    const searchService = search({ results: [{ filePath: 'Ref.md', matches: [], matchCount: 0 }] as never })
    const result = await new LinkMigrationService(vault, searchService, () => idx, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(result.migratedFiles.map((f) => f.path)).toEqual(['Ref.md'])
    expect(saveFile).toHaveBeenCalledTimes(1)
  })

  it('a cut search is no notice while the index is ready, but is one without the index', async () => {
    const cut = { truncated: true, truncationMessage: 'Dateilimit' }
    const ready = { getBacklinks: () => [], isReady: () => true, getFilesLinkingByName: () => [], updateFile: vi.fn() } as unknown as ILinkIndex
    const a = await new LinkMigrationService(vaultWith('x').vault, search(cut), () => ready, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(a.failedFiles).toEqual([])
    const b = await new LinkMigrationService(vaultWith('x').vault, search(cut), () => index, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(b.failedFiles.some((f) => f.path === SEARCH_NOTICE_PATH)).toBe(true)
  })

  it('falls back to the search while the index is not ready', async () => {
    const { vault } = vaultWith('See [[Hello]]')
    const idx = { getBacklinks: () => [], isReady: () => false, getFilesLinkingByName: vi.fn(() => []), updateFile: vi.fn() } as unknown as ILinkIndex
    const searchService = search({ results: [{ filePath: 'Ref.md', matches: [], matchCount: 0 }] as never })
    const result = await new LinkMigrationService(vault, searchService, () => idx, logger).migrateLinks('v', 'Hello.md', 'New.md', tree)
    expect(searchService.search).toHaveBeenCalled()
    expect(result.migratedFiles.map((f) => f.path)).toEqual(['Ref.md'])
  })
})
