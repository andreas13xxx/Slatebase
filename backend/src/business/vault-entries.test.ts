import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import fs from 'node:fs/promises'
import os from 'node:os'
import { VaultService, FileConflictError } from './index'
import type { IVaultManager, IVaultReader, Vault } from '../vault/index'
import { PathTraversalError, clearVaultRootRealPathCache } from '../vault/index'
import type { IConfigService } from '../config/index'
import type { ILogger } from '../logger/index'

const VAULT_ID = 'abc123def456'

function createService(vaultDir: string): VaultService {
  const vault: Vault = { info: { id: VAULT_ID, name: 'Test', path: vaultDir, status: 'loaded' } }
  const vaultManager = {
    getVault: (id: string) => (id === VAULT_ID ? vault : null),
    getAllVaults: () => [vault],
  } as unknown as IVaultManager
  const configService = {
    getServerConfig: () => ({ maxFileSize: 1_000_000, maxDirectoryDepth: 10 }),
    getVersionsConfig: () => ({ maxPerFile: 0 }),
  } as unknown as IConfigService
  const logger = { debug() {}, info() {}, warn() {}, error() {} } as unknown as ILogger
  return new VaultService(vaultManager, {} as IVaultReader, configService, logger)
}

describe('VaultService.getEntry and exclusive saveFile', () => {
  let root: string
  let vaultDir: string
  let service: VaultService

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'slatebase-entries-'))
    vaultDir = path.join(root, 'vault')
    await fs.mkdir(path.join(vaultDir, '.obsidian', 'plugins', 'operon'), { recursive: true })
    await fs.writeFile(path.join(vaultDir, '.obsidian', 'plugins', 'operon', 'main.js'), 'abc')
    await fs.writeFile(path.join(vaultDir, 'note.md'), '# n')
    clearVaultRootRealPathCache()
    service = createService(vaultDir)
  })

  afterEach(async () => {
    clearVaultRootRealPathCache()
    await fs.rm(root, { recursive: true, force: true })
  })

  it('saveFile sets a given modification time after the write', async () => {
    const mtime = Date.UTC(2020, 0, 2, 3, 4, 5)
    await service.saveFile(VAULT_ID, 'dated.md', 'x', undefined, undefined, false, mtime)
    const stat = await fs.stat(path.join(vaultDir, 'dated.md'))
    expect(stat.mtimeMs).toBe(mtime)
  })

  it('stats a hidden folder and lists its children', async () => {
    const entry = await service.getEntry(VAULT_ID, '.obsidian/plugins')
    expect(entry).toMatchObject({ exists: true, type: 'folder' })
    expect(entry.exists && entry.children).toEqual([
      { name: 'operon', path: '.obsidian/plugins/operon', type: 'folder' },
    ])
  })

  it('stats a file with size and times', async () => {
    const entry = await service.getEntry(VAULT_ID, '.obsidian/plugins/operon/main.js')
    expect(entry).toMatchObject({ exists: true, type: 'file', size: 3 })
    expect(entry.exists && entry.mtime).toBeGreaterThan(0)
  })

  it('lists the vault root including hidden entries', async () => {
    const entry = await service.getEntry(VAULT_ID, '')
    expect(entry.exists && entry.children?.map((c) => c.name)).toEqual(['.obsidian', 'note.md'])
  })

  it('answers a missing path with exists:false', async () => {
    expect(await service.getEntry(VAULT_ID, '.obsidian/nope')).toEqual({ exists: false })
    expect(await service.getEntry(VAULT_ID, 'note.md/below')).toEqual({ exists: false })
  })

  it('leaves .git out of a listing and reports it as absent, even though it exists', async () => {
    await fs.mkdir(path.join(vaultDir, '.git'))
    await fs.writeFile(path.join(vaultDir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    const entry = await service.getEntry(VAULT_ID, '')
    expect(entry.exists && entry.children?.map((c) => c.name)).not.toContain('.git')
    expect(await service.getEntry(VAULT_ID, '.git')).toEqual({ exists: false })
    expect(await service.getEntry(VAULT_ID, '.git/HEAD')).toEqual({ exists: false })
    expect(await service.getEntry(VAULT_ID, 'sub/.GIT/config')).toEqual({ exists: false })
    expect(await service.getEntry(VAULT_ID, 'GIT~1/HEAD')).toEqual({ exists: false })
  })

  it('still refuses traversal, absolute paths and NUL when a .git segment is present', async () => {
    await expect(service.getEntry(VAULT_ID, '../.git/HEAD')).rejects.toThrow(PathTraversalError)
    await expect(service.getEntry(VAULT_ID, '.git/../../outside')).rejects.toThrow(PathTraversalError)
    await expect(service.getEntry(VAULT_ID, '/etc/.git/HEAD')).rejects.toThrow(PathTraversalError)
    await expect(service.getEntry(VAULT_ID, '.git/HEAD\0')).rejects.toThrow(PathTraversalError)
  })

  it('refuses path traversal', async () => {
    await expect(service.getEntry(VAULT_ID, '../outside')).rejects.toThrow(PathTraversalError)
  })

  it('treats a symlink that leaves the vault as refused', async () => {
    await fs.symlink(root, path.join(vaultDir, 'escape'), 'dir')
    await expect(service.getEntry(VAULT_ID, 'escape')).rejects.toThrow(PathTraversalError)
  })

  it('createOnly creates a new file and refuses an existing one without touching it', async () => {
    await service.saveFile(VAULT_ID, 'new.md', 'first', undefined, undefined, true)
    expect(await fs.readFile(path.join(vaultDir, 'new.md'), 'utf-8')).toBe('first')

    await expect(service.saveFile(VAULT_ID, 'new.md', 'second', undefined, undefined, true)).rejects.toThrow(FileConflictError)
    expect(await fs.readFile(path.join(vaultDir, 'new.md'), 'utf-8')).toBe('first')
    expect((await fs.readdir(vaultDir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
  })
})
