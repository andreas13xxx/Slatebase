import { describe, it, expect, vi, afterEach } from 'vitest'
import { MetadataCacheShim } from './shims/metadata-cache-shim'
import { primeMetadataCache, waitAtMost } from './metadata-cache-prime'
import type { TFile } from './types'
import type { MarkdownContentsResult } from '../../api'
import { resetLogDedup } from './log'

function makeTFile(path: string): TFile {
  const name = path.split('/').pop() ?? path
  return { path, name, basename: name.replace(/\.md$/, ''), extension: 'md', stat: { mtime: 0, ctime: 0, size: 1 }, parent: null }
}

const tree = {
  name: 'vault',
  type: 'directory' as const,
  path: '',
  children: [
    { name: 'Tasks.md', type: 'file' as const, path: 'Plugins/Tasks.md', size: 10 },
    { name: 'Plain.md', type: 'file' as const, path: 'Plain.md', size: 10 },
  ],
}

function apiReturning(result: MarkdownContentsResult) {
  return { fetchMarkdownContents: vi.fn(async () => result) }
}

afterEach(() => {
  vi.restoreAllMocks()
  resetLogDedup()
})

describe('primeMetadataCache', () => {
  it('makes list items of unread notes visible to getFileCache (the Tasks case)', async () => {
    const shim = new MetadataCacheShim(tree)
    // Before: an unread note looks empty, so Tasks would skip it.
    expect(shim.getFileCache(makeTFile('Plugins/Tasks.md'))?.listItems).toBeUndefined()

    const ok = await primeMetadataCache(
      apiReturning({ files: [{ path: 'Plugins/Tasks.md', content: '- [ ] Write docs 📅 2026-08-20\n- [x] Done' }], truncated: false, skipped: 0 }),
      'v1', shim, () => true,
    )

    expect(ok).toBe(true)
    const items = shim.getFileCache(makeTFile('Plugins/Tasks.md'))?.listItems ?? []
    expect(items.map(i => i.task)).toEqual([' ', 'x'])
    expect(shim.getCachedFiles()).toContain('Plugins/Tasks.md')
  })

  it('does not overwrite a note a plugin already read or wrote', async () => {
    const shim = new MetadataCacheShim(tree)
    shim.refreshFileCache(makeTFile('Plain.md'), '#fresh')

    await primeMetadataCache(apiReturning({ files: [{ path: 'Plain.md', content: '#stale' }], truncated: false, skipped: 0 }), 'v1', shim, () => true)

    expect(shim.getFileCache(makeTFile('Plain.md'))?.tags?.map(t => t.tag)).toEqual(['#fresh'])
  })

  it('does not overwrite metadata a plugin set for a note it never read', async () => {
    const shim = new MetadataCacheShim(tree)
    shim.updateFileCache(makeTFile('Plain.md'), { tags: [{ tag: '#fromPlugin', position: { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } } }] })

    await primeMetadataCache(apiReturning({ files: [{ path: 'Plain.md', content: '#stale' }], truncated: false, skipped: 0 }), 'v1', shim, () => true)

    expect(shim.getFileCache(makeTFile('Plain.md'))?.tags?.map(t => t.tag)).toEqual(['#fromPlugin'])
  })

  it('drops the result when the vault was switched meanwhile', async () => {
    const shim = new MetadataCacheShim(tree)
    const ok = await primeMetadataCache(
      apiReturning({ files: [{ path: 'Plugins/Tasks.md', content: '- [ ] x' }], truncated: false, skipped: 0 }),
      'v1', shim, () => false,
    )
    expect(ok).toBe(false)
    expect(shim.getFileCache(makeTFile('Plugins/Tasks.md'))?.listItems).toBeUndefined()
  })

  it('warns and resolves false when loading fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const shim = new MetadataCacheShim(tree)
    const ok = await primeMetadataCache({ fetchMarkdownContents: vi.fn(async () => { throw new Error('offline') }) }, 'v1', shim, () => true)
    expect(ok).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('warns once when the server cut the list', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const shim = new MetadataCacheShim(tree)
    await primeMetadataCache(apiReturning({ files: [], truncated: true, skipped: 0 }), 'v1', shim, () => true)
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('MetadataCacheShim.markResolved', () => {
  it("emits 'resolved' exactly once", () => {
    const shim = new MetadataCacheShim(tree)
    const listener = vi.fn()
    shim.on('resolved', listener)
    shim.markResolved()
    shim.markResolved()
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('waitAtMost', () => {
  it('resolves true when the promise settles in time', async () => {
    expect(await waitAtMost(Promise.resolve(), 1000)).toBe(true)
  })

  it('resolves false after the timeout', async () => {
    vi.useFakeTimers()
    const pending = waitAtMost(new Promise(() => {}), 50)
    await vi.advanceTimersByTimeAsync(60)
    expect(await pending).toBe(false)
    vi.useRealTimers()
  })
})
