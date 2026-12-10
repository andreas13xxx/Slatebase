import { describe, it, expect } from 'vitest'
import type { DirectoryTree, FileContent } from '../vault/index.js'
import type { ILogger } from '../logger/index.js'
import { VaultNotFoundError } from '../business/index.js'
import { MarkdownContentService, collectMarkdownPaths, type IMarkdownVaultSource, type MarkdownContentLimits } from './index.js'

function createMockLogger(): ILogger & { warnings: string[] } {
  const warnings: string[] = []
  return {
    warnings,
    debug: () => {},
    info: () => {},
    warn: (message: string) => { warnings.push(message) },
    error: () => {},
  } as unknown as ILogger & { warnings: string[] }
}

function file(path: string): DirectoryTree {
  return { name: path.split('/').pop() ?? path, type: 'file', path }
}

function dir(path: string, children: DirectoryTree[]): DirectoryTree {
  return { name: path.split('/').pop() ?? path, type: 'directory', path, children }
}

function content(path: string, text: string, extra: Partial<FileContent> = {}): FileContent {
  return {
    path,
    name: path,
    content: text,
    size: Buffer.byteLength(text),
    encoding: 'utf-8',
    isBinary: false,
    isTruncated: false,
    etag: '0',
    ...extra,
  }
}

function createMockSource(tree: DirectoryTree, files: Record<string, FileContent | Error>): IMarkdownVaultSource & { reads: string[] } {
  const reads: string[] = []
  return {
    reads,
    getVaultTree: (vaultId: string) => {
      if (vaultId !== 'v1') throw new VaultNotFoundError(vaultId)
      return tree
    },
    getFileContent: async (_vaultId: string, filePath: string) => {
      reads.push(filePath)
      const entry = files[filePath]
      if (entry === undefined) throw new Error(`no such file ${filePath}`)
      if (entry instanceof Error) throw entry
      return entry
    },
  }
}

const tree = dir('', [
  file('b.md'),
  file('image.png'),
  dir('Notes', [file('Notes/a.md'), file('Notes/c.MD'), file('Notes/data.canvas')]),
])

describe('collectMarkdownPaths', () => {
  it('collects .md files in sorted order and ignores other types', () => {
    expect(collectMarkdownPaths(tree)).toEqual(['b.md', 'Notes/a.md', 'Notes/c.MD'])
  })
})

describe('MarkdownContentService', () => {
  it('returns the text of every Markdown note, sorted by path', async () => {
    const source = createMockSource(tree, {
      'b.md': content('b.md', 'B'),
      'Notes/a.md': content('Notes/a.md', '- [ ] task'),
      'Notes/c.MD': content('Notes/c.MD', 'C'),
    })
    const service = new MarkdownContentService(source, createMockLogger())

    const result = await service.getMarkdownContents('v1')

    expect(result).toEqual({
      files: [
        { path: 'b.md', content: 'B' },
        { path: 'Notes/a.md', content: '- [ ] task' },
        { path: 'Notes/c.MD', content: 'C' },
      ],
      truncated: false,
      skipped: 0,
    })
    expect(source.reads).not.toContain('image.png')
  })

  it('skips binary, oversized and unreadable notes and counts them', async () => {
    const source = createMockSource(tree, {
      'b.md': content('b.md', '', { isBinary: true }),
      'Notes/a.md': content('Notes/a.md', 'cut', { isTruncated: true }),
      'Notes/c.MD': new Error('EACCES'),
    })
    const service = new MarkdownContentService(source, createMockLogger())

    const result = await service.getMarkdownContents('v1')

    expect(result.files).toEqual([])
    expect(result.skipped).toBe(3)
    expect(result.truncated).toBe(false)
  })

  it('stops at the file limit and reports truncation', async () => {
    const source = createMockSource(tree, {
      'b.md': content('b.md', 'B'),
      'Notes/a.md': content('Notes/a.md', 'A'),
      'Notes/c.MD': content('Notes/c.MD', 'C'),
    })
    const logger = createMockLogger()
    const limits: MarkdownContentLimits = { maxFiles: 2, maxTotalBytes: 1000, concurrency: 4 }
    const service = new MarkdownContentService(source, logger, limits)

    const result = await service.getMarkdownContents('v1')

    expect(result.files.map(f => f.path)).toEqual(['b.md', 'Notes/a.md'])
    expect(result.truncated).toBe(true)
    expect(source.reads).not.toContain('Notes/c.MD')
    expect(logger.warnings).toHaveLength(1)
  })

  it('stops at the byte limit in path order, independent of read order', async () => {
    const source = createMockSource(tree, {
      'b.md': content('b.md', 'xxxx'),
      'Notes/a.md': content('Notes/a.md', 'yyyy'),
      'Notes/c.MD': content('Notes/c.MD', 'z'),
    })
    const service = new MarkdownContentService(source, createMockLogger(), { maxFiles: 100, maxTotalBytes: 6, concurrency: 3 })

    const result = await service.getMarkdownContents('v1')

    expect(result.files.map(f => f.path)).toEqual(['b.md'])
    expect(result.truncated).toBe(true)
  })

  it('handles an empty vault', async () => {
    const service = new MarkdownContentService(createMockSource(dir('', []), {}), createMockLogger())
    expect(await service.getMarkdownContents('v1')).toEqual({ files: [], truncated: false, skipped: 0 })
  })

  it('propagates VaultNotFoundError for an unknown vault', async () => {
    const service = new MarkdownContentService(createMockSource(tree, {}), createMockLogger())
    await expect(service.getMarkdownContents('nope')).rejects.toBeInstanceOf(VaultNotFoundError)
  })
})
