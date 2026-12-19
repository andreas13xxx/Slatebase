import { describe, it, expect } from 'vitest'
import { SearchService } from './search-service.js'
import { RegexValidationError, RegexTooLongError } from './errors.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { ILinkIndex } from '../link-index/index.js'
import type { DirectoryTree, FileContent, VaultInfo } from '../vault/index.js'

// ─── Mock Factories ──────────────────────────────────────────────────────────

function createMockLogger(): ILogger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  }
}

function createMockVaultAccessControl(): IVaultAccessControl {
  return {
    checkReadAccess: async () => {},
    checkWriteAccess: async () => {},
    checkOwnerAccess: async () => {},
    createShare: async () => {},
    revokeShare: async () => {},
    updateSharePermission: async () => {},
    getUsersWithAccess: async () => [],
  }
}

interface MockVaultServiceOptions {
  files?: Record<string, { content: string; isBinary?: boolean }>
  tree?: DirectoryTree
  vaults?: VaultInfo[]
}

function createMockVaultService(opts: MockVaultServiceOptions = {}): IVaultService {
  const tree: DirectoryTree = opts.tree ?? {
    name: 'root',
    path: '',
    type: 'directory',
    children: Object.keys(opts.files ?? {}).map((filePath) => ({
      name: filePath.split('/').pop() ?? filePath,
      path: filePath,
      type: 'file' as const,
      children: [],
    })),
  }

  return {
    initializeVaults: async () => {},
    getVaultList: async () => opts.vaults ?? [],
    getVaultTree: async () => tree,
    getEntry: async () => ({ exists: false as const }),
    getFileContent: async (_vaultId: string, filePath: string): Promise<FileContent> => {
      const file = opts.files?.[filePath]
      if (!file) {
        throw new Error(`File not found: ${filePath}`)
      }
      return {
        content: file.content,
        path: filePath,
        name: filePath.split('/').pop() ?? filePath,
        size: Buffer.byteLength(file.content, 'utf-8'),
        isBinary: file.isBinary ?? false,
        isTruncated: false,
        encoding: 'utf-8',
        etag: 'mock-etag',
      }
    },
    resolveFilePath: (_vaultId: string, filePath: string) => `/data/vaults/test/${filePath}`,
    saveFile: async (_vaultId: string, filePath: string, content: string) => ({
      path: filePath, name: filePath.split('/').pop() ?? filePath, size: content.length, etag: 'new-etag', created: false,
    }),
    createVault: async () => ({ id: '', name: '', path: '', status: 'loaded' as const }),
    deleteVault: async () => {},
    renameVault: async () => ({ id: '', name: '', path: '', status: 'loaded' as const }),
    deleteVaultWithChecks: async () => {},
    transferOwnership: async () => {},
    deleteContent: async () => {},
    moveContent: async () => ({ newPath: '' }),
    renameContent: async () => ({ newPath: '' }),
  }
}

function defaultOptions(overrides: Partial<import('./types.js').ISearchOptions> = {}): import('./types.js').ISearchOptions {
  return {
    query: 'test',
    caseSensitive: false,
    regex: false,
    contextLines: 2,
    maxResults: 500,
    ...overrides,
  }
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe('SearchService', () => {
  const logger = createMockLogger()
  const accessControl = createMockVaultAccessControl()

  describe('search() — tag: operator is case-insensitive', () => {
    it('finds a note whose tag is stored with capitals', async () => {
      const vaultService = createMockVaultService({
        files: { 'a.md': { content: 'alpha' }, 'b.md': { content: 'alpha' } },
      })
      const linkIndex = {
        getGraph: () => ({
          nodes: [],
          edges: [{ source: 'a.md', target: 'tag:Projekt/Alpha', type: 'tag' }],
        }),
      } as unknown as ILinkIndex
      const service = new SearchService(vaultService, accessControl, logger, async () => linkIndex)

      for (const query of ['tag:Projekt', 'tag:#projekt', 'tag:PROJEKT/alpha']) {
        const result = await service.search('vault1', defaultOptions({ query }))
        expect(result.results.map((r) => r.filePath)).toEqual(['a.md'])
      }
    })
  })

  describe('search() — plain-text matching', () => {
    it('finds a single hit in a single file', async () => {
      const vaultService = createMockVaultService({
        files: { 'note.md': { content: 'hello world\nsecond line' } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'world' }))

      expect(result.totalHits).toBe(1)
      expect(result.results).toHaveLength(1)
      expect(result.results[0]!.filePath).toBe('note.md')
      expect(result.results[0]!.hits[0]!.matchLine).toBe('hello world')
    })

    it('is case-insensitive by default', async () => {
      const vaultService = createMockVaultService({
        files: { 'note.md': { content: 'Hello World' } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'world', caseSensitive: false }))
      expect(result.totalHits).toBe(1)
    })

    it('respects caseSensitive: true', async () => {
      const vaultService = createMockVaultService({
        files: { 'note.md': { content: 'Hello World' } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'world', caseSensitive: true }))
      expect(result.totalHits).toBe(0)
    })

    it('skips binary files', async () => {
      const vaultService = createMockVaultService({
        files: { 'image.png': { content: 'binarydata', isBinary: true } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'binarydata' }))
      expect(result.totalHits).toBe(0)
      expect(result.skippedFiles).toContainEqual({ path: 'image.png', reason: 'binary' })
    })

    it('returns no hits for a query not present in any file', async () => {
      const vaultService = createMockVaultService({
        files: { 'note.md': { content: 'hello world' } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'nonexistent' }))
      expect(result.totalHits).toBe(0)
      expect(result.results).toHaveLength(0)
    })
  })

  describe('search() — regex matching', () => {
    it('finds hits using a regex pattern', async () => {
      const vaultService = createMockVaultService({
        files: { 'note.md': { content: 'foo123 bar456' } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: '\\d+', regex: true }))
      expect(result.totalHits).toBe(2)
    })

    it('throws RegexValidationError for invalid regex syntax', async () => {
      const vaultService = createMockVaultService({ files: {} })
      const service = new SearchService(vaultService, accessControl, logger)

      await expect(service.search('vault1', defaultOptions({ query: '[invalid', regex: true })))
        .rejects.toThrow(RegexValidationError)
    })

    it('throws RegexTooLongError for patterns exceeding 1000 chars', async () => {
      const vaultService = createMockVaultService({ files: {} })
      const service = new SearchService(vaultService, accessControl, logger)

      await expect(service.search('vault1', defaultOptions({ query: 'a'.repeat(1001), regex: true })))
        .rejects.toThrow(RegexTooLongError)
    })

    it('throws RegexValidationError for a catastrophic-backtracking (nested quantifier) pattern', async () => {
      // Regression test: search() and searchMultiVault() both delegate regex
      // validation to the shared validateRegexPattern(), which must reject
      // patterns like (a+)+ before they are ever compiled against real content.
      const vaultService = createMockVaultService({ files: {} })
      const service = new SearchService(vaultService, accessControl, logger)

      await expect(service.search('vault1', defaultOptions({ query: '(a+)+', regex: true })))
        .rejects.toThrow(RegexValidationError)
    })
  })

  describe('search() — file size limit', () => {
    it('skips files over 10 MB with reason too_large', async () => {
      const hugeContent = 'x'.repeat(11 * 1024 * 1024)
      const vaultService = createMockVaultService({
        files: { 'huge.md': { content: hugeContent } },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'x' }))
      expect(result.skippedFiles).toContainEqual({ path: 'huge.md', reason: 'too_large' })
      expect(result.totalHits).toBe(0)
    })
  })

  describe('searchMultiVault() — regex validation', () => {
    it('throws RegexValidationError for a catastrophic-backtracking pattern before touching any vault', async () => {
      const vaultService = createMockVaultService({ files: {} })
      const service = new SearchService(vaultService, accessControl, logger)

      await expect(
        service.searchMultiVault('user-1', [], defaultOptions({ query: '(a+)+', regex: true })),
      ).rejects.toThrow(RegexValidationError)
    })
  })

  describe('search() — text operators', () => {
    it('finds hits for line: without free text and skips non-matching files', async () => {
      const vaultService = createMockVaultService({
        files: {
          'a.md': { content: 'mix flour\nother' },
          'b.md': { content: 'flour\nmix' },
        },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'line:(mix flour)' }))

      expect(result.results.map((r) => r.filePath)).toEqual(['a.md'])
      expect(result.results[0]?.hits[0]?.line).toBe(1)
    })

    it('combines a text operator with free text and a file operator', async () => {
      const vaultService = createMockVaultService({
        files: {
          'a.md': { content: '- [ ] buy milk\nmilk' },
          'b.md': { content: '- [x] buy milk' },
        },
      })
      const service = new SearchService(vaultService, accessControl, logger)

      const result = await service.search('vault1', defaultOptions({ query: 'task-todo:buy milk file:a' }))

      expect(result.results.map((r) => r.filePath)).toEqual(['a.md'])
      expect(result.results[0]?.hits.map((h) => h.line)).toEqual([1, 2])
    })
  })

  describe('search() — Obsidian query syntax', () => {
    const files = {
      'Projects/plan.md': { content: 'meeting notes\nwork on monday' },
      'Daily/today.md': { content: 'meetup in town' },
      'other.md': { content: 'nothing here' },
    }
    const run = (query: string, extra: Partial<import('./types.js').ISearchOptions> = {}) =>
      new SearchService(createMockVaultService({ files }), accessControl, logger).search('v', defaultOptions({ query, ...extra }))

    it('matches separate words anywhere in the file', async () => {
      const r = await run('meeting monday')
      expect(r.results.map((f) => f.filePath)).toEqual(['Projects/plan.md'])
      expect(r.results[0]!.hits.map((h) => h.line)).toEqual([1, 2])
    })

    it('supports OR, parentheses and negation', async () => {
      expect((await run('meeting OR meetup')).results.map((f) => f.filePath)).toEqual(['Daily/today.md', 'Projects/plan.md'])
      expect((await run('(meeting OR meetup) -monday')).results.map((f) => f.filePath)).toEqual(['Daily/today.md'])
    })

    it('lists the files a pure negation leaves, without hits', async () => {
      const r = await run('-meet')
      expect(r.results.map((f) => [f.filePath, f.hitCount])).toEqual([['other.md', 0]])
    })

    it('matches path: as a substring and path:/regex/', async () => {
      expect((await run('path:projects meeting')).results.map((f) => f.filePath)).toEqual(['Projects/plan.md'])
      expect((await run('path:/^daily/ meet')).results.map((f) => f.filePath)).toEqual(['Daily/today.md'])
    })

    it('reports the match ranges of a line and counts matches', async () => {
      const r = await run('work monday')
      const hit = r.results[0]!.hits[0]!
      expect(hit.ranges).toEqual([{ start: 0, end: 4 }, { start: 8, end: 14 }])
      expect(r.totalHits).toBe(2)
    })

    it('returns the parsed query', async () => {
      expect((await run('a OR b')).parsedQuery).toMatchObject({ kind: 'or' })
    })

    it('literal: treats syntax characters as plain text', async () => {
      const svc = new SearchService(createMockVaultService({ files: { 'x.md': { content: 'see -draft (A OR B)' } } }), accessControl, logger)
      expect((await svc.search('v', defaultOptions({ query: '-draft', literal: true }))).totalHits).toBe(1)
      expect((await svc.search('v', defaultOptions({ query: '(A OR B)', literal: true }))).totalHits).toBe(1)
    })

    it('passes the file timestamps through for sorting', async () => {
      const tree: DirectoryTree = {
        name: 'root', path: '', type: 'directory',
        children: [{ name: 'a.md', path: 'a.md', type: 'file', mtime: 200, ctime: 100 }],
      }
      const svc = new SearchService(createMockVaultService({ tree, files: { 'a.md': { content: 'x' } } }), accessControl, logger)
      expect((await svc.search('v', defaultOptions({ query: 'x' }))).results[0]).toMatchObject({ mtime: 200, ctime: 100 })
    })
  })

  describe('searchMultiVault() — query syntax', () => {
    it('applies operators and OR in every vault', async () => {
      const vaultService = createMockVaultService({
        files: { 'a.md': { content: 'alpha' }, 'b.md': { content: 'beta' }, 'c.md': { content: 'gamma' } },
        vaults: [{ id: 'v1', name: 'One', path: '', status: 'loaded' }],
      })
      const service = new SearchService(vaultService, accessControl, logger)
      const r = await service.searchMultiVault('u', [], defaultOptions({ query: 'alpha OR beta -file:b' }))
      expect(r.vaults[0]!.results.map((f) => f.filePath)).toEqual(['a.md'])
    })
  })
})


describe('SearchService — Excluded files (userIgnoreFilters)', () => {
  const files = {
    'notes/a.md': { content: 'needle in a' },
    'Private/secret.md': { content: 'needle in secret' },
  }
  const options = { query: 'needle', caseSensitive: false, regex: false, contextLines: 0, maxResults: 50 }
  const excludePrivate = async () => (path: string) => path.startsWith('Private/')

  function makeService(resolver?: (vaultId: string) => Promise<(path: string) => boolean>) {
    return new SearchService(createMockVaultService({ files }), createMockVaultAccessControl(), createMockLogger(), undefined, resolver)
  }

  it('finds files in every folder when the vault excludes nothing', async () => {
    const response = await makeService().search('v1', options)
    expect(response.results.map((r) => r.filePath).sort()).toEqual(['Private/secret.md', 'notes/a.md'])
  })

  it('leaves excluded files out of the results and does not read them', async () => {
    const response = await makeService(excludePrivate).search('v1', options)
    expect(response.results.map((r) => r.filePath)).toEqual(['notes/a.md'])
    expect(response.filesSearched).toBe(1)
  })

  it('searches excluded files too when an internal caller asks for it (link migration)', async () => {
    const response = await makeService(excludePrivate).search('v1', { ...options, includeExcluded: true })
    expect(response.results.map((r) => r.filePath).sort()).toEqual(['Private/secret.md', 'notes/a.md'])
  })
})
