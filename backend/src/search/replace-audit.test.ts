import { describe, it, expect, vi } from 'vitest'
import { ReplaceService } from './replace-service.js'
import { compileUserRegex, validateRegexPattern } from './regex-safety.js'
import { RegexValidationError } from './errors.js'
import { ConflictError } from '../business/index.js'
import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { FileContent } from '../vault/index.js'

const logger: ILogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

function createVault(file: Partial<FileContent> & { content: string }) {
  const saveFile = vi.fn(async (_v: string, p: string, c: string) => ({ path: p, name: p, size: c.length, etag: 'n', created: false }))
  const vault = {
    getFileContent: async () => ({
      path: 'a.md', name: 'a.md', size: file.content.length, encoding: 'utf-8', isBinary: false, isTruncated: false, etag: 'etag-1', ...file,
    }),
    saveFile,
  } as unknown as IVaultService
  return { vault, saveFile }
}

describe('ReplaceService write safety', () => {
  it('never saves a truncated read back (would cut the file off)', async () => {
    const { vault, saveFile } = createVault({ content: 'foo head', isTruncated: true })
    const result = await new ReplaceService(vault, logger).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths: ['a.md'] })
    expect(saveFile).not.toHaveBeenCalled()
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.path).toBe('a.md')
  })

  it('saves with the etag it read, so a concurrent edit is a conflict and not overwritten', async () => {
    const { vault, saveFile } = createVault({ content: 'foo' })
    await new ReplaceService(vault, logger).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths: ['a.md'] })
    expect(saveFile).toHaveBeenCalledWith('v', 'a.md', 'bar', 'etag-1')
  })

  it('tells the link index about every rewritten note', async () => {
    const { vault } = createVault({ content: 'foo [[x]]' })
    const onSaved = vi.fn()
    await new ReplaceService(vault, logger, onSaved).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths: ['a.md'] })
    expect(onSaved).toHaveBeenCalledWith('v', 'a.md', 'bar [[x]]')
  })

  it('a failing index hook does not fail the replace', async () => {
    const { vault } = createVault({ content: 'foo' })
    const result = await new ReplaceService(vault, logger, () => { throw new Error('boom') })
      .replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths: ['a.md'] })
    expect(result.fileCount).toBe(1)
    expect(result.failed).toEqual([])
  })
})

describe('user regex engine', () => {
  it('rejects lookahead (cannot run in linear time) with a clear reason', () => {
    expect(() => validateRegexPattern('foo(?=bar)')).toThrow(RegexValidationError)
  })

  it('compiles on a linear-time engine: a backtracking-bomb finishes at once', () => {
    const re = compileUserRegex(['(a', 'aa)+$'].join('|'), 'g')
    const start = Date.now()
    re.test('a'.repeat(5000) + 'b')
    expect(Date.now() - start).toBeLessThan(1000)
  })
})

describe('ReplaceService file cap', () => {
  it('counts rewritten files, and reports the files left over', async () => {
    const names = Array.from({ length: 130 }, (_, i) => `n${String(i).padStart(3, '0')}.md`)
    const vault = {
      getVaultTree: async () => ({ name: 'r', path: '', type: 'directory', children: names.map((n) => ({ name: n, path: n, type: 'file' })) }),
      getFileContent: async (_v: string, p: string) => {
        // The first 20 files hold no match: they must not use up the cap.
        const content = Number(p.slice(1, 4)) < 20 ? 'nothing' : 'foo'
        return { path: p, name: p, content, size: content.length, encoding: 'utf-8', isBinary: false, isTruncated: false, etag: 'e' }
      },
      saveFile: async (_v: string, p: string) => ({ path: p, name: p, size: 1, etag: 'n', created: false }),
    } as unknown as IVaultService
    const result = await new ReplaceService(vault, logger).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false })
    expect(result.fileCount).toBe(100)
    expect(result.failed).toHaveLength(1)
    expect(result.failed[0]?.reason).toContain('10 weitere')
  })
})

describe('ReplaceService conflicts and timeout', () => {
  it('a concurrent edit (ConflictError) lands in failed with a readable reason', async () => {
    const { vault, saveFile } = createVault({ content: 'foo' })
    saveFile.mockRejectedValueOnce(new ConflictError('new', 'old'))
    const result = await new ReplaceService(vault, logger).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths: ['a.md'] })
    expect(result.fileCount).toBe(0)
    expect(result.failed).toEqual([{ path: 'a.md', reason: 'File has been modified by another session' }])
  })

  it('on timeout pushes one summary entry and stops', async () => {
    const { vault, saveFile } = createVault({ content: 'foo' })
    const paths = Array.from({ length: 50 }, (_, i) => `n${i}.md`)
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValueOnce(0).mockReturnValue(31_000)
    try {
      const result = await new ReplaceService(vault, logger).replace('v', { query: 'foo', replacement: 'bar', caseSensitive: true, regex: false, paths })
      expect(saveFile).not.toHaveBeenCalled()
      expect(result.failed).toHaveLength(1)
      expect(result.failed[0]?.reason).toContain('50 weitere Dateien')
    } finally {
      now.mockRestore()
    }
  })
})
