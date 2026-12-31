import { describe, it, expect } from 'vitest'
import { MarkdownContentService } from './index.js'
import type { DirectoryTree } from '../vault/index.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('MarkdownContentService byte limit', () => {
  it('stops reading notes once the byte limit is passed', async () => {
    const names = Array.from({ length: 100 }, (_, i) => `n${String(i).padStart(3, '0')}.md`)
    const tree = {
      type: 'directory', name: '', path: '',
      children: names.map((name) => ({ type: 'file', name, path: name })),
    } as unknown as DirectoryTree
    let reads = 0
    const service = new MarkdownContentService(
      {
        getVaultTree: () => tree,
        getFileContent: async (_vaultId: string, filePath: string) => {
          reads++
          return { path: filePath, content: 'x'.repeat(1000), isBinary: false, isTruncated: false } as never
        },
      },
      logger,
      { maxFiles: 10_000, maxTotalBytes: 3500, concurrency: 2 },
    )
    const result = await service.getMarkdownContents('v')
    expect(result.truncated).toBe(true)
    expect(result.files.map((f) => f.path)).toEqual(['n000.md', 'n001.md', 'n002.md'])
    expect(reads).toBeLessThan(10)
  })
})
