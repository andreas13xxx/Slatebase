import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { LinkIndexService } from './link-index-service.js'
import { LinkMigrationService } from './link-migration-service.js'
import type { IVaultService } from '../business/index.js'
import type { ISearchService } from '../search/types.js'
import type { ILogger } from '../logger/index.js'
import type { DirectoryTree } from '../vault/index.js'

const logger: ILogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
const emptySearch: ISearchService = {
  search: vi.fn().mockResolvedValue({ results: [], totalHits: 0, filesSearched: 0, truncated: false, skippedFiles: [], durationMs: 0 }),
  searchMultiVault: vi.fn(),
}

/** Notes on disk + the real index built from them; the vault mock reads and writes the same map. */
describe('link migration against the real LinkIndexService', () => {
  let dir: string
  let files: Record<string, string>
  let saved: Record<string, string>

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-real-'))
    saved = {}
    files = {}
  })
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  async function setup(notes: Record<string, string>) {
    files = { ...notes }
    for (const [rel, content] of Object.entries(notes)) {
      await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true })
      await fs.writeFile(path.join(dir, rel), content)
    }
    const index = new LinkIndexService(dir, 'v', 'V', logger)
    await index.rebuild()
    const vault = {
      getFileContent: async (_v: string, p: string) => ({ path: p, name: p, content: files[p] ?? '', size: 1, encoding: 'utf-8', isBinary: false, isTruncated: false, etag: 'e' }),
      saveFile: async (_v: string, p: string, c: string) => { saved[p] = c; return { path: p, name: p, size: c.length, etag: 'n', created: false } },
    } as unknown as IVaultService
    const service = new LinkMigrationService(vault, emptySearch, () => index, logger)
    return { index, service }
  }

  function treeOf(paths: string[]): DirectoryTree {
    return { name: 'v', type: 'directory', path: '', children: paths.map((p) => ({ name: p.split('/').pop()!, type: 'file' as const, path: p })) }
  }

  it('rewrites [[v1.2]] and [[v1.2.md]] for a note whose name has a dot', async () => {
    const { service } = await setup({ 'Sub/v1.2.md': 'x', 'A.md': 'see [[v1.2]]', 'B.md': 'see [[v1.2.md]]' })
    const result = await service.migrateLinks('v', 'Sub/v1.2.md', 'Sub/v1.3.md', treeOf(['Sub/v1.2.md', 'A.md', 'B.md']))
    expect(result.failedFiles).toEqual([])
    expect(saved['A.md']).toBe('see [[Sub/v1.3]]')
    expect(saved['B.md']).toBe('see [[Sub/v1.3]]')
  })

  it('matches case-insensitively and keeps heading and alias', async () => {
    const { service } = await setup({ 'Sub/Note.md': 'x', 'A.md': 'see [[note#H|alias]]' })
    await service.migrateLinks('v', 'Sub/Note.md', 'Sub/Other.md', treeOf(['Sub/Note.md', 'A.md']))
    expect(saved['A.md']).toBe('see [[Sub/Other#H|alias]]')
  })

  it('finds links in _ notes', async () => {
    const { service } = await setup({ 'Sub/Hello.md': 'x', '_draft.md': '[[Hello]]' })
    await service.migrateLinks('v', 'Sub/Hello.md', 'Sub/Hi.md', treeOf(['Sub/Hello.md', '_draft.md']))
    expect(saved['_draft.md']).toContain('Sub/Hi')
  })

  it('never takes hidden dot files as candidates', async () => {
    const { index, service } = await setup({ 'Sub/Hello.md': 'x', '.hidden.md': '[[Hello]]', '.obsidian/n.md': '[[Hello]]', 'A.md': '[[Hello]]' })
    expect(index.getFilesLinkingByName('Hello.md')).toEqual(['A.md'])
    await service.migrateLinks('v', 'Sub/Hello.md', 'Sub/Hi.md', treeOf(['Sub/Hello.md', 'A.md']))
    expect(Object.keys(saved)).toEqual(['A.md'])
  })

  it('sees a change made through updateFile (cache is dropped)', async () => {
    const { index } = await setup({ 'Sub/Hello.md': 'x', 'A.md': 'none' })
    expect(index.getFilesLinkingByName('Hello.md')).toEqual([])
    await index.updateFile('A.md', '[[Hello]]')
    expect(index.getFilesLinkingByName('Hello.md')).toEqual(['A.md'])
    await index.removeFile('A.md')
    expect(index.getFilesLinkingByName('Hello.md')).toEqual([])
  })
})
