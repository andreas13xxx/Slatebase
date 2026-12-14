import { describe, it, expect, vi } from 'vitest'
import {
  describeDailyRequest,
  describeUniqueRequest,
  parseDailyRequest,
  parseSearchRequest,
  parseUniqueRequest,
  runDailyRequest,
  runUniqueRequest,
  type DailyDeps,
  type DailyRequest,
} from './uriActions'

const vaults = [
  { id: 'v1', name: 'Privat', permission: 'owner' as const },
  { id: 'v2', name: 'Lesen', permission: 'read' as const },
  { id: 'v3', name: 'Kaputt', permission: 'owner' as const, status: 'error' },
]

const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? JSON.stringify(params) : ''}`

describe('parseDailyRequest', () => {
  it('opens only when there is nothing to add', () => {
    expect(parseDailyRequest({ vault: 'Privat' })).toMatchObject({ vault: 'Privat', mode: 'open', heading: null, spacing: 'auto' })
  })

  it('appends content, never replaces the note', () => {
    expect(parseDailyRequest({ content: 'x' })?.mode).toBe('append')
    expect(parseDailyRequest({ content: 'x', overwrite: 'true' })?.mode).toBe('append')
    expect(parseDailyRequest({ clipboard: 'true' })?.mode).toBe('append')
    expect(parseDailyRequest({ heading: 'Log' })).toMatchObject({ mode: 'append', heading: 'Log' })
    expect(parseDailyRequest({ prepend: 'true', content: 'x' })?.mode).toBe('prepend')
  })

  it('refuses unusable parameters', () => {
    expect(parseDailyRequest({ path: '/x' })).toBeNull()
    expect(parseDailyRequest({ append: 'true', prepend: 'true' })).toBeNull()
    expect(parseDailyRequest({ heading: '  ' })).toBeNull()
    expect(parseDailyRequest({ heading: 'a\nb' })).toBeNull()
    expect(parseDailyRequest({ spacing: 'wide' })).toBeNull()
  })
})

describe('parseUniqueRequest / parseSearchRequest', () => {
  it('reads the unique parameters and refuses a file-system path', () => {
    expect(parseUniqueRequest({ content: 'x', silent: 'true' })).toEqual({ vault: null, silent: true, content: 'x', clipboard: false })
    expect(parseUniqueRequest({ path: '/x' })).toBeNull()
  })

  it('reads the search query', () => {
    expect(parseSearchRequest({ vault: 'Privat', query: ' foo bar ' })).toEqual({ vault: 'Privat', query: 'foo bar' })
    expect(parseSearchRequest({})).toEqual({ vault: null, query: '' })
    expect(parseSearchRequest({ query: 'a\nb' })).toBeNull()
  })
})

describe('describe*', () => {
  it('shows what will be written', () => {
    const daily = parseDailyRequest({ content: 'hello', heading: 'Log' }) as DailyRequest
    const text = describeDailyRequest(daily, t)
    expect(text).toContain('deepLink.dailyMessage')
    expect(text).toContain('hello')
    expect(text).toContain('deepLink.newModeAppend')
    expect(describeUniqueRequest({ vault: null, silent: false, content: '', clipboard: true }, t)).toContain('deepLink.newClipboardSource')
  })
})

function dailyDeps(over: Partial<DailyDeps> = {}) {
  const saveFile = vi.fn().mockResolvedValue({})
  const fetchFileContent = vi.fn().mockResolvedValue({ content: '# Heute\n', isBinary: false, isTruncated: false, etag: 'e1' })
  const deps: DailyDeps = {
    api: { saveFile, fetchFileContent } as unknown as DailyDeps['api'],
    vaults,
    selectedVaultId: 'v1',
    readClipboard: vi.fn().mockResolvedValue('from clipboard'),
    openOrCreateDaily: vi.fn().mockResolvedValue('Daily/2026-12-14.md'),
    ...over,
  }
  return { deps, saveFile, fetchFileContent }
}

describe('runDailyRequest', () => {
  it('open: creates/finds the note, writes nothing and leaves the loading to the caller', async () => {
    const { deps, saveFile } = dailyDeps()
    const result = await runDailyRequest(parseDailyRequest({}) as DailyRequest, deps)
    expect(result).toEqual({ ok: true, vaultId: 'v1', path: 'Daily/2026-12-14.md', content: null })
    expect(deps.openOrCreateDaily).toHaveBeenCalledWith('v1')
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('append: adds the content and sends the etag', async () => {
    const { deps, saveFile } = dailyDeps()
    const result = await runDailyRequest(parseDailyRequest({ content: 'neu', vault: 'Privat' }) as DailyRequest, deps)
    expect(result.ok).toBe(true)
    expect(saveFile).toHaveBeenCalledWith('v1', 'Daily/2026-12-14.md', '# Heute\n\nneu\n', 'e1')
  })

  it('reads the clipboard when asked, and reports a refusal', async () => {
    const ok = dailyDeps()
    await runDailyRequest(parseDailyRequest({ clipboard: 'true' }) as DailyRequest, ok.deps)
    expect(ok.saveFile).toHaveBeenCalledWith('v1', 'Daily/2026-12-14.md', '# Heute\n\nfrom clipboard\n', 'e1')
    const denied = dailyDeps({ readClipboard: vi.fn().mockRejectedValue(new Error('no')) })
    expect(await runDailyRequest(parseDailyRequest({ clipboard: 'true' }) as DailyRequest, denied.deps)).toEqual({ ok: false, failure: 'clipboard' })
    expect(denied.saveFile).not.toHaveBeenCalled()
  })

  it('writes nothing when the heading is missing', async () => {
    const { deps, saveFile } = dailyDeps()
    const result = await runDailyRequest(parseDailyRequest({ content: 'x', heading: 'Log' }) as DailyRequest, deps)
    expect(result).toEqual({ ok: false, failure: 'heading-missing' })
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('refuses unknown, broken and read-only vaults before touching anything', async () => {
    const { deps } = dailyDeps()
    expect(await runDailyRequest(parseDailyRequest({ vault: 'Nope' }) as DailyRequest, deps)).toEqual({ ok: false, failure: 'vault-not-found' })
    expect(await runDailyRequest(parseDailyRequest({ vault: 'v3' }) as DailyRequest, deps)).toEqual({ ok: false, failure: 'vault-not-found' })
    expect(await runDailyRequest(parseDailyRequest({ vault: 'Lesen' }) as DailyRequest, deps)).toEqual({ ok: false, failure: 'read-only' })
    expect(deps.openOrCreateDaily).not.toHaveBeenCalled()
  })

  it('maps a conflict and an unexpected error', async () => {
    const conflict = dailyDeps()
    conflict.saveFile.mockRejectedValue({ code: 'FILE_CONFLICT' })
    expect(await runDailyRequest(parseDailyRequest({ content: 'x' }) as DailyRequest, conflict.deps)).toEqual({ ok: false, failure: 'conflict' })
    const broken = dailyDeps({ openOrCreateDaily: vi.fn().mockRejectedValue(new Error('boom')) })
    expect(await runDailyRequest(parseDailyRequest({}) as DailyRequest, broken.deps)).toEqual({ ok: false, failure: 'failed' })
  })

  it('refuses a binary or truncated daily note', async () => {
    const { deps, saveFile, fetchFileContent } = dailyDeps()
    fetchFileContent.mockResolvedValue({ content: '', isBinary: true, isTruncated: false, etag: 'e' })
    expect(await runDailyRequest(parseDailyRequest({ content: 'x' }) as DailyRequest, deps)).toEqual({ ok: false, failure: 'failed' })
    expect(saveFile).not.toHaveBeenCalled()
  })
})

describe('runUniqueRequest', () => {
  function uniqueDeps() {
    const createUnique = vi.fn().mockResolvedValue('Zettel/20261214100000.md')
    return { createUnique, deps: { vaults, selectedVaultId: 'v1', readClipboard: vi.fn().mockResolvedValue('clip'), createUnique } }
  }

  it('creates the note with the content', async () => {
    const { deps, createUnique } = uniqueDeps()
    const result = await runUniqueRequest({ vault: null, silent: false, content: 'x', clipboard: false }, deps)
    expect(result).toEqual({ ok: true, vaultId: 'v1', path: 'Zettel/20261214100000.md', content: 'x' })
    expect(createUnique).toHaveBeenCalledWith('v1', 'x')
  })

  it('uses the clipboard and refuses a read-only vault', async () => {
    const { deps, createUnique } = uniqueDeps()
    await runUniqueRequest({ vault: 'Privat', silent: false, content: '', clipboard: true }, deps)
    expect(createUnique).toHaveBeenCalledWith('v1', 'clip')
    createUnique.mockClear()
    expect(await runUniqueRequest({ vault: 'Lesen', silent: false, content: '', clipboard: false }, deps)).toEqual({ ok: false, failure: 'read-only' })
    expect(createUnique).not.toHaveBeenCalled()
  })

  it('reports a failed create', async () => {
    const { deps, createUnique } = uniqueDeps()
    createUnique.mockRejectedValue(new Error('x'))
    expect(await runUniqueRequest({ vault: null, silent: false, content: '', clipboard: false }, deps)).toEqual({ ok: false, failure: 'failed' })
  })
})
