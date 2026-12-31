import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { GitSyncEngine } from './sync-engine.js'
import type { IGitCli, GitFileChange } from './git-cli.js'
import type { IVaultRegistry, VaultRegistryEntry } from '../vault/registry.js'
import type { IGitSyncConfigStore } from './config-store.js'
import type { IGitSyncStatusStore } from './status-store.js'
import type { IModuleSecretStore } from '../shared-secrets/index.js'
import type { GitSyncRemoteConfig, GitSyncVaultData, GitSyncRemoteStatus } from './types.js'

const execFileAsync = promisify(execFile)

const createMockLogger = () => ({
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as unknown as import('../logger/index.js').ILogger)

function makeRemote(overrides: Partial<GitSyncRemoteConfig> = {}): GitSyncRemoteConfig {
  return {
    id: 'remote-1',
    vaultId: 'vault-1',
    name: 'Origin',
    remoteUrl: 'https://example.invalid/repo.git',
    authMethod: 'https-token',
    intervalMinutes: 15,
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

class FakeGitCli implements IGitCli {
  public isRepoValue = false
  public mergeResult: 'merged' | 'up-to-date' | 'conflict' = 'merged'
  public fetchShouldThrow = false
  public fetchError = "fatal: couldn't find remote ref main"
  public conflicted: string[] = []
  public hasCommitsValue = true
  public calls: string[] = []
  /** Consumed in order by successive `getHead()` calls; the last entry repeats once exhausted. */
  public headSequence: Array<string | null> = ['head-1', 'head-2', 'head-3']
  private headIndex = 0
  /** Returned by every `diffNameOnly()` call. */
  public diffResult: string[] = ['file.md']

  async isRepo(): Promise<boolean> { this.calls.push('isRepo'); return this.isRepoValue }
  async init(): Promise<void> { this.calls.push('init'); this.isRepoValue = true }
  async configureIdentity(): Promise<void> { this.calls.push('configureIdentity') }
  async hasCommits(): Promise<boolean> { this.calls.push('hasCommits'); return this.hasCommitsValue }
  async remoteAddOrSetUrl(): Promise<void> { this.calls.push('remoteAddOrSetUrl') }
  async hasUncommittedChanges(): Promise<boolean> { return false }
  async commitAll(): Promise<void> { this.calls.push('commitAll') }
  async fetch(): Promise<void> {
    this.calls.push('fetch')
    if (this.fetchShouldThrow) throw new Error(this.fetchError)
  }
  async mergeNoEdit(): Promise<'merged' | 'up-to-date' | 'conflict'> { this.calls.push('merge'); return this.mergeResult }
  /** When set, conflicts only exist once the merge ran (a fresh conflict, not one left by an earlier run). */
  public conflictsOnlyAfterMerge = false
  async conflictedFiles(): Promise<string[]> { return this.conflictsOnlyAfterMerge && !this.calls.includes('merge') ? [] : this.conflicted }
  async push(): Promise<void> { this.calls.push('push') }
  async getHead(): Promise<string | null> {
    this.calls.push('getHead')
    const value = this.headSequence[this.headIndex] ?? this.headSequence.at(-1) ?? null
    this.headIndex++
    return value
  }
  async diffNameOnly(): Promise<string[]> { this.calls.push('diffNameOnly'); return this.diffResult }
  /** Returned by every `diffNameStatus()` call; deliberately not recorded in `calls`. */
  public statusResult: GitFileChange[] = []
  /** Old file contents by path, returned by `showFileAt()`. */
  public fileContents: Record<string, Buffer> = {}
  async diffNameStatus(): Promise<GitFileChange[]> { return this.statusResult }
  async showFileAt(_cwd: string, _ref: string, file: string): Promise<Buffer | null> { return this.fileContents[file] ?? null }
  /** Content of the three conflict stages, by stage number; a missing one means "no such file". */
  public stages: Partial<Record<1 | 2 | 3, string>> = {}
  async showStage(_cwd: string, stage: 1 | 2 | 3): Promise<string | null> { return this.stages[stage] ?? null }
  async stageFile(_cwd: string, file: string): Promise<void> {
    this.calls.push('stageFile')
    this.conflicted = this.conflicted.filter((name) => name !== file)
  }
  async lastChangeTime(): Promise<number> { return 0 }
  async concludeMerge(): Promise<void> { this.calls.push('concludeMerge') }
}

describe('GitSyncEngine', () => {
  let vaultPath: string
  let gitCli: FakeGitCli
  let vaultRegistry: IVaultRegistry
  let configStore: IGitSyncConfigStore
  let statusStore: IGitSyncStatusStore
  let secretStore: IModuleSecretStore
  let recordedStatuses: GitSyncRemoteStatus[]
  let engine: GitSyncEngine

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'git-sync-vault-'))
    gitCli = new FakeGitCli()
    recordedStatuses = []

    vaultRegistry = {
      findById: (id: string) => (id === 'vault-1' ? ({ id: 'vault-1', storagePath: vaultPath } as VaultRegistryEntry) : null),
    } as unknown as IVaultRegistry

    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote()] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async (_vaultId: string, remoteId: string) => vaultData.remotes.find((r) => r.id === remoteId) ?? null,
    } as unknown as IGitSyncConfigStore

    statusStore = {
      setStatus: async (_vaultId: string, status: GitSyncRemoteStatus) => { recordedStatuses.push(status) },
    } as unknown as IGitSyncStatusStore

    secretStore = {
      getSecret: async () => 'dummy-token',
    } as unknown as IModuleSecretStore

    engine = new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger())
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('initializes the repo, writes .gitignore, commits, fetches, merges and pushes on first run', async () => {
    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(gitCli.calls).toEqual([
      'isRepo', 'init', 'configureIdentity', 'remoteAddOrSetUrl',
      'getHead', 'commitAll', 'getHead', 'diffNameOnly',
      'fetch', 'merge', 'getHead', 'diffNameOnly',
      'hasCommits', 'push',
    ])

    const gitignore = await readFile(join(vaultPath, '.gitignore'), 'utf-8')
    expect(gitignore).toContain('.slatebase/*')
    expect(gitignore).toContain('!.slatebase/config.json')
    expect(gitignore).toContain('!.slatebase/spellcheck-words.json')
    expect(gitignore).toContain('.obsidian/workspace.json')
    expect(gitignore).not.toContain('workspace*.json')
    expect(gitignore).not.toMatch(/^\.obsidian\/$/m)

    expect(recordedStatuses).toHaveLength(1)
    expect(recordedStatuses[0]).toMatchObject({ remoteId: 'remote-1', lastResult: 'success' })
  })

  describe('.gitignore against a real git', () => {
    const isIgnored = async (file: string): Promise<boolean> => {
      try {
        await execFileAsync('git', ['check-ignore', '-q', '--no-index', file], { cwd: vaultPath })
        return true
      } catch (error: unknown) {
        if ((error as { code?: number }).code === 1) return false
        throw error
      }
    }

    it('syncs the vault-wide Obsidian files and keeps the per-user and per-instance state out', async () => {
      await engine.runOne('vault-1', 'remote-1')
      await execFileAsync('git', ['init', '-q'], { cwd: vaultPath })

      for (const file of [
        '.obsidian/app.json', '.obsidian/appearance.json', '.obsidian/daily-notes.json', '.obsidian/bookmarks.json',
        '.obsidian/hotkeys.json', '.obsidian/graph.json', '.obsidian/types.json', '.obsidian/workspaces.json',
        '.obsidian/core-plugins.json', '.slatebase/config.json', '.slatebase/property-types.json',
      ]) {
        expect(await isIgnored(file), file).toBe(false)
      }
      for (const file of ['.obsidian/workspace.json', '.obsidian/workspace-mobile.json', '.slatebase/link-index.json']) {
        expect(await isIgnored(file), file).toBe(true)
      }
    })
  })

  describe('.gitignore managed block', () => {
    const readGitignore = () => readFile(join(vaultPath, '.gitignore'), 'utf-8')

    it('appends the managed block and keeps user lines', async () => {
      await writeFile(join(vaultPath, '.gitignore'), '*.tmp\nprivate/\n')

      await engine.runOne('vault-1', 'remote-1')

      const content = await readGitignore()
      expect(content).toContain('*.tmp\nprivate/\n')
      expect(content).toContain('# >>> slatebase managed')
    })

    it('is idempotent and refreshes a stale managed block', async () => {
      await engine.runOne('vault-1', 'remote-1')
      const first = await readGitignore()
      await engine.runOne('vault-1', 'remote-1')
      expect(await readGitignore()).toBe(first)

      await writeFile(join(vaultPath, '.gitignore'), first.replace('!.slatebase/config.json\n', ''))
      await engine.runOne('vault-1', 'remote-1')
      expect(await readGitignore()).toBe(first)
    })

    it('syncs plugin data.json and drops the old exclusion from an existing managed block', async () => {
      await engine.runOne('vault-1', 'remote-1')
      const first = await readGitignore()
      expect(first).not.toContain('data.json')

      await writeFile(join(vaultPath, '.gitignore'), first.replace('.obsidian/workspace.json\n', '.obsidian/workspace.json\n.obsidian/plugins/*/data.json\n'))
      await engine.runOne('vault-1', 'remote-1')
      expect(await readGitignore()).toBe(first)
    })

    it('handles CRLF files', async () => {
      await writeFile(join(vaultPath, '.gitignore'), 'mine/\r\nother/\r\n')
      await engine.runOne('vault-1', 'remote-1')
      const content = await readGitignore()
      expect(content).toContain('mine/\n')
      expect(content).toContain('other/\n')
    })
  })

  it('reports how many files were pulled from the merge and pushed from the local commit', async () => {
    gitCli.diffResult = ['a.md', 'b.md'] // same fake list returned for both diff calls in this test

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome).toMatchObject({ result: 'success', pulledFiles: 2, pushedFiles: 2 })
    expect(recordedStatuses[0]).toMatchObject({ lastPulledFiles: 2, lastPushedFiles: 2 })
  })

  it('reports zero pushed files when the local commit head does not move (nothing local to commit)', async () => {
    gitCli.headSequence = ['head-1', 'head-1', 'head-2'] // pre/post-commit head identical -> nothing committed locally

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.pushedFiles).toBe(0)
    // Only the merge's diff should have run — the local-commit diff is skipped since heads didn't move.
    expect(gitCli.calls.filter((c) => c === 'diffNameOnly')).toHaveLength(1)
  })

  it('skips merge and proceeds to push when fetch fails (new/empty remote)', async () => {
    gitCli.isRepoValue = true
    gitCli.fetchShouldThrow = true

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(outcome.pulledFiles).toBe(0) // never fetched -> nothing to have pulled
    expect(gitCli.calls).not.toContain('merge')
    expect(gitCli.calls).toContain('push')
  })

  it('reports a conflict outcome and does not push', async () => {
    gitCli.isRepoValue = true
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['notes/example.md']

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('conflict')
    expect(outcome.conflictFiles).toEqual(['notes/example.md'])
    expect(gitCli.calls).not.toContain('push')
    expect(recordedStatuses[0]).toMatchObject({ lastResult: 'conflict', conflictFiles: ['notes/example.md'], lastPulledFiles: null, lastPushedFiles: null })
  })

  it('resolves a conflict in a config file on its own, commits the merge and carries on', async () => {
    gitCli.isRepoValue = true
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['.obsidian/app.json']
    gitCli.stages = { 1: '{"a":1,"b":1}', 2: '{"a":2,"b":1}', 3: '{"a":1,"b":2}' }
    await mkdir(join(vaultPath, '.obsidian'), { recursive: true })

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(JSON.parse(await readFile(join(vaultPath, '.obsidian', 'app.json'), 'utf-8'))).toEqual({ a: 2, b: 2 })
    expect(gitCli.calls).toContain('concludeMerge')
    expect(gitCli.calls).toContain('push')
  })

  it('still reports a conflict for the files it cannot resolve, and keeps the ones it resolved staged', async () => {
    gitCli.isRepoValue = true
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['.obsidian/app.json', 'notes/example.md']
    gitCli.stages = { 1: '{"a":1}', 2: '{"a":2}', 3: '{"a":1,"b":2}' }
    await mkdir(join(vaultPath, '.obsidian'), { recursive: true })

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('conflict')
    expect(outcome.conflictFiles).toEqual(['notes/example.md'])
    expect(gitCli.calls).toContain('stageFile')
    expect(gitCli.calls).not.toContain('push')
  })

  it('skips the push when the repo has no commits yet (e.g. an empty vault)', async () => {
    gitCli.isRepoValue = true
    gitCli.hasCommitsValue = false

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(outcome).toMatchObject({ pulledFiles: 0, pushedFiles: 0 })
    expect(gitCli.calls).not.toContain('push')
  })

  it('skips a run whose previous conflict markers are still present in the working tree', async () => {
    gitCli.isRepoValue = true
    gitCli.conflicted = ['notes/example.md']
    await mkdir(join(vaultPath, 'notes'), { recursive: true })
    await writeFile(join(vaultPath, 'notes', 'example.md'), 'before\n<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> origin/main\nafter\n')

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome).toEqual({ result: 'conflict', conflictFiles: ['notes/example.md'] })
    // Nothing else should have been attempted — no commit, no fetch, no push.
    expect(gitCli.calls).toEqual(['isRepo'])
  })

  it('proceeds normally once the previously-conflicted file no longer contains conflict markers', async () => {
    gitCli.isRepoValue = true
    gitCli.conflicted = ['notes/example.md']
    await mkdir(join(vaultPath, 'notes'), { recursive: true })
    await writeFile(join(vaultPath, 'notes', 'example.md'), 'resolved content, no markers here\n')

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(gitCli.calls).toContain('commitAll')
    expect(gitCli.calls).toContain('push')
  })

  it('treats a previously-conflicted file that no longer exists as resolved (e.g. resolved by deleting it)', async () => {
    gitCli.isRepoValue = true
    gitCli.conflicted = ['notes/deleted.md'] // never written to vaultPath -> ENOENT on read

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(gitCli.calls).toContain('commitAll')
  })

  it('reports an error outcome when no credential is stored, without invoking git', async () => {
    secretStore = { getSecret: async () => null } as unknown as IModuleSecretStore
    engine = new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger())

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('error')
    expect(outcome.error).toMatch(/credential/i)
    // Only the prior-conflict check runs before the credential lookup; no actual git mutation is attempted.
    expect(gitCli.calls).toEqual(['isRepo'])
  })

  it('throws when the remote config does not exist', async () => {
    await expect(engine.runOne('vault-1', 'missing-remote')).rejects.toThrow()
  })

  it('refuses a stored local-path remote (saved before the URL policy) without invoking git', async () => {
    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote({ remoteUrl: '/app/data/vaults/abcdef123456' })] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async (_vaultId: string, remoteId: string) => vaultData.remotes.find((r) => r.id === remoteId) ?? null,
    } as unknown as IGitSyncConfigStore
    engine = new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger())

    const outcome = await engine.runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('error')
    expect(outcome.error).toMatch(/local paths are not allowed/)
    expect(gitCli.calls).toEqual([])
  })
})

describe('GitSyncEngine — sync.completed recording (Task 2.6, L3)', () => {
  let vaultPath: string
  let gitCli: FakeGitCli
  let vaultRegistry: IVaultRegistry
  let configStore: IGitSyncConfigStore
  let statusStore: IGitSyncStatusStore
  let secretStore: IModuleSecretStore
  let recorded: Array<{ remoteName: string; pulledFiles: number; pushedFiles: number }>

  function makeEngine(): GitSyncEngine {
    const record = (_vaultId: string, event: { remoteName: string; pulledFiles: number; pushedFiles: number }): void => {
      recorded.push(event)
    }
    return new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger(), undefined, undefined, record)
  }

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'git-sync-rec-'))
    gitCli = new FakeGitCli()
    recorded = []
    vaultRegistry = {
      findById: (id: string) => (id === 'vault-1' ? ({ id: 'vault-1', storagePath: vaultPath } as VaultRegistryEntry) : null),
    } as unknown as IVaultRegistry
    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote()] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async (_v: string, remoteId: string) => vaultData.remotes.find((r) => r.id === remoteId) ?? null,
    } as unknown as IGitSyncConfigStore
    statusStore = { setStatus: async () => {} } as unknown as IGitSyncStatusStore
    secretStore = { getSecret: async () => 'dummy-token' } as unknown as IModuleSecretStore
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('records exactly one sync.completed when files were pulled (pulledFiles > 0)', async () => {
    gitCli.diffResult = ['a.md', 'b.md']
    const outcome = await makeEngine().runOne('vault-1', 'remote-1')
    expect(outcome.result).toBe('success')
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ remoteName: 'Origin', pulledFiles: 2 })
  })

  it('records NOTHING on a pure push (pulledFiles = 0, pushedFiles > 0) — L3', async () => {
    // Fetch fails => no merge => pulledFiles stays 0; a local commit still produces a push.
    gitCli.fetchShouldThrow = true
    gitCli.isRepoValue = true
    gitCli.diffResult = ['local.md'] // the local-commit diff
    const outcome = await makeEngine().runOne('vault-1', 'remote-1')
    expect(outcome.result).toBe('success')
    expect(outcome.pulledFiles).toBe(0)
    expect(recorded).toHaveLength(0)
  })

  it('records NOTHING on a conflict', async () => {
    gitCli.isRepoValue = true
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['x.md']
    await makeEngine().runOne('vault-1', 'remote-1')
    expect(recorded).toHaveLength(0)
  })

  it('records NOTHING when no credential is stored (error path)', async () => {
    secretStore = { getSecret: async () => null } as unknown as IModuleSecretStore
    await makeEngine().runOne('vault-1', 'remote-1')
    expect(recorded).toHaveLength(0)
  })
})

describe('GitSyncEngine — side effects of a pull (trash, versions, per-file activity)', () => {
  let vaultPath: string
  let gitCli: FakeGitCli
  let vaultRegistry: IVaultRegistry
  let configStore: IGitSyncConfigStore
  let statusStore: IGitSyncStatusStore
  let secretStore: IModuleSecretStore
  let applyCalls: Array<{ vaultId: string; cwd: string; fromRef: string | null; toRef: string }>

  function makeEngine(sideEffects: { apply(vaultId: string, cwd: string, fromRef: string | null, toRef: string): Promise<unknown> }): GitSyncEngine {
    return new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger(), undefined, undefined, undefined, sideEffects)
  }

  const recording = {
    apply: async (vaultId: string, cwd: string, fromRef: string | null, toRef: string): Promise<unknown> => {
      applyCalls.push({ vaultId, cwd, fromRef, toRef })
      return {}
    },
  }

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'git-sync-fx-'))
    gitCli = new FakeGitCli()
    applyCalls = []
    vaultRegistry = {
      findById: (id: string) => (id === 'vault-1' ? ({ id: 'vault-1', storagePath: vaultPath } as VaultRegistryEntry) : null),
    } as unknown as IVaultRegistry
    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote()] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async (_v: string, remoteId: string) => vaultData.remotes.find((r) => r.id === remoteId) ?? null,
    } as unknown as IGitSyncConfigStore
    statusStore = { setStatus: async () => {} } as unknown as IGitSyncStatusStore
    secretStore = { getSecret: async () => 'dummy-token' } as unknown as IModuleSecretStore
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('applies side effects between the head before and after the merge', async () => {
    gitCli.headSequence = ['head-before-local', 'head-pre-merge', 'head-post-merge']
    const outcome = await makeEngine(recording).runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(applyCalls).toEqual([{ vaultId: 'vault-1', cwd: vaultPath, fromRef: 'head-pre-merge', toRef: 'head-post-merge' }])
  })

  it('applies nothing when the merge brought nothing in', async () => {
    gitCli.mergeResult = 'up-to-date'
    await makeEngine(recording).runOne('vault-1', 'remote-1')
    expect(applyCalls).toHaveLength(0)
  })

  it('applies nothing on a conflict', async () => {
    gitCli.isRepoValue = true
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['x.md']
    gitCli.conflictsOnlyAfterMerge = true
    await makeEngine(recording).runOne('vault-1', 'remote-1')
    expect(applyCalls).toHaveLength(0)
  })

  it('does not fail the sync when the side effects throw', async () => {
    const outcome = await makeEngine({ apply: async () => { throw new Error('boom') } }).runOne('vault-1', 'remote-1')
    expect(outcome.result).toBe('success')
  })
})

describe('GitSyncEngine — audit 9b regressions', () => {
  let vaultPath: string
  let gitCli: FakeGitCli
  let vaultRegistry: IVaultRegistry
  let configStore: IGitSyncConfigStore
  let statusStore: IGitSyncStatusStore
  let secretStore: IModuleSecretStore
  let applyCalls: Array<{ fromRef: string | null; toRef: string }>
  let published: unknown[]

  function makeEngine(): GitSyncEngine {
    const sideEffects = { apply: async (_v: string, _c: string, fromRef: string | null, toRef: string): Promise<unknown> => { applyCalls.push({ fromRef, toRef }); return {} } }
    const eventBus = { publish: (event: unknown) => { published.push(event) } } as unknown as import('../realtime/types.js').IEventBus
    return new GitSyncEngine(gitCli, vaultRegistry, configStore, statusStore, secretStore, vaultPath, createMockLogger(), eventBus, undefined, undefined, sideEffects)
  }

  beforeEach(async () => {
    vaultPath = await mkdtemp(join(tmpdir(), 'git-sync-9b-'))
    gitCli = new FakeGitCli()
    gitCli.isRepoValue = true
    applyCalls = []
    published = []
    vaultRegistry = {
      findById: (id: string) => (id === 'vault-1' ? ({ id: 'vault-1', storagePath: vaultPath } as VaultRegistryEntry) : null),
    } as unknown as IVaultRegistry
    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote()] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async (_v: string, remoteId: string) => vaultData.remotes.find((r) => r.id === remoteId) ?? null,
    } as unknown as IGitSyncConfigStore
    statusStore = { setStatus: async () => {} } as unknown as IGitSyncStatusStore
    secretStore = { getSecret: async () => 'dummy-token' } as unknown as IModuleSecretStore
  })

  afterEach(async () => {
    await rm(vaultPath, { recursive: true, force: true })
  })

  it('refuses a stored URL with a token and tells the user what to do', async () => {
    const vaultData: GitSyncVaultData = { branch: 'main', remotes: [makeRemote({ remoteUrl: 'https://me:secret-token@example.invalid/repo.git' })] }
    configStore = {
      getVaultData: async () => vaultData,
      getRemote: async () => vaultData.remotes[0] ?? null,
    } as unknown as IGitSyncConfigStore

    const outcome = await makeEngine().runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('error')
    expect(outcome.error).toMatch(/without it and put the token in the credential field/)
    expect(gitCli.calls).toEqual([])
  })

  it('reports a fetch failure that is not "no such branch" instead of calling the run a success', async () => {
    gitCli.fetchShouldThrow = true
    gitCli.fetchError = "fatal: Authentication failed for 'https://example.invalid/repo.git/'"

    const outcome = await makeEngine().runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('error')
    expect(outcome.error).toMatch(/Authentication failed/)
    expect(gitCli.calls).not.toContain('push')
  })

  it('applies the pull side effects when the user finishes a conflicted merge by hand', async () => {
    gitCli.conflicted = ['notes/a.md']
    gitCli.mergeResult = 'up-to-date'
    gitCli.headSequence = ['head-ours', 'head-merge-commit', 'head-merge-commit']
    await mkdir(join(vaultPath, 'notes'), { recursive: true })
    await writeFile(join(vaultPath, 'notes', 'a.md'), 'resolved\n')

    const outcome = await makeEngine().runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('success')
    expect(applyCalls).toEqual([{ fromRef: 'head-ours', toRef: 'head-merge-commit' }])
  })

  it('refreshes open file trees when a merge stops on a conflict (the clean part is already on disk)', async () => {
    gitCli.mergeResult = 'conflict'
    gitCli.conflicted = ['notes/a.md']
    gitCli.conflictsOnlyAfterMerge = true

    const outcome = await makeEngine().runOne('vault-1', 'remote-1')

    expect(outcome.result).toBe('conflict')
    expect(published).toHaveLength(1)
  })
})
