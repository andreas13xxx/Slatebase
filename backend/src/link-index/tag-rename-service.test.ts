import { describe, it, expect, vi } from 'vitest'
import { TagRenameService } from './tag-rename-service.js'
import type { ILinkIndex } from './types.js'
import type { IVaultService } from '../business/index.js'
import type { ILogger } from '../logger/index.js'

function createMockLogger(): ILogger {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as ILogger
}

function setup(files: Record<string, string>, tags: Record<string, string[]>) {
  const store = { ...files }
  const vaultService = {
    getFileContent: vi.fn(async (_v: string, path: string) => {
      if (store[path] === undefined) throw new Error('missing')
      return { content: store[path], isBinary: false }
    }),
    saveFile: vi.fn(async (_v: string, path: string, content: string) => { store[path] = content }),
  } as unknown as IVaultService
  const index = {
    isReady: () => true,
    rebuild: vi.fn(),
    getGraph: () => ({
      nodes: [],
      edges: Object.entries(tags).flatMap(([path, names]) => names.map((name) => ({ source: path, target: `tag:${name}`, type: 'tag' as const }))),
    }),
  } as unknown as ILinkIndex
  const onFileSaved = vi.fn()
  const service = new TagRenameService({ vaultService, getLinkIndex: () => index, onFileSaved, logger: createMockLogger() })
  return { service, store, vaultService, onFileSaved }
}

describe('TagRenameService', () => {
  it('rewrites the notes that carry the tag, saves them and tells the index', async () => {
    const { service, store, onFileSaved } = setup(
      { 'a.md': '#old text', 'b.md': '#old/child', 'c.md': '#other' },
      { 'a.md': ['old'], 'b.md': ['old/child'], 'c.md': ['other'] },
    )
    const result = await service.renameTag('v1', 'old', 'new')
    expect(result.renamedFiles.map((f) => f.path).sort()).toEqual(['a.md', 'b.md'])
    expect(store['a.md']).toBe('#new text')
    expect(store['b.md']).toBe('#new/child')
    expect(store['c.md']).toBe('#other')
    expect(onFileSaved).toHaveBeenCalledTimes(2)
  })

  it('reports a note it could not rewrite and carries on', async () => {
    const { service, vaultService } = setup({ 'a.md': '#old' }, { 'a.md': ['old'], 'gone.md': ['old'] })
    const result = await service.renameTag('v1', 'old', 'new')
    expect(result.failedFiles).toEqual([{ path: 'gone.md', reason: 'missing' }])
    expect(result.renamedFiles).toHaveLength(1)
    expect(vaultService.saveFile).toHaveBeenCalledTimes(1)
  })
})
