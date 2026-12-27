import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { Readable } from 'node:stream'
import {
  ImportService,
  InvalidFilenameError,
  FileTooLargeError,
  FileConflictError,
  DepthExceededError,
  FileCountExceededError,
  parseImportTargetDir,
} from './index.js'
import { VaultNotFoundError } from '../business/index.js'
import { PathTraversalError } from '../vault/index.js'
import type { IVaultManager, Vault } from '../vault/index.js'
import type { IConfigService, ServerConfig } from '../config/index.js'
import type { ILogger } from '../logger/index.js'
import type { UploadedFile } from './index.js'

// --- Test Helpers ---

function createMockLogger(): ILogger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  }
}

function createMockConfig(overrides?: Partial<ServerConfig>): IConfigService {
  const config: ServerConfig = {
    port: 3000,
    host: '127.0.0.1',
    logLevel: 'info',
    vaults: [],
    maxFileSize: 5242880,
    maxDirectoryDepth: 50,
    maxVaultsPerUser: 50,
    allowedOrigins: [],
    dataDir: './data',
    templatesDir: './assets/templates',
    maxImportFileSize: 524288000, // 500 MB
    maxImportFiles: 500,
    maxImportDepth: 10,
    trustedProxies: [],
    sessionDurationHours: 24,
    sessionMaxLifetimeDays: 7,
    cookieSecure: 'auto',
    features: {},
    mcp: { maxFileSize: 16777216, rateLimit: 60 },
    transcription: { timeoutMs: 120000, maxAudioBytes: 26214400, supportedLanguages: ['de', 'en'] },
    sse: { maxConnections: 1000, maxPerUser: 3, heartbeatInterval: 30000, replayBufferSize: 100, replayTtl: 300000, batchWindow: 100, batchMax: 20 },
    trash: { retentionDays: 30 },
    versions: { maxPerFile: 20 },
    cleanup: { intervalHours: 24 },
    templates: { directory: 'Templates' },
    upload: { maxFileSizeBytes: 104857600, maxFilesPerDrop: 50, maxImagePasteSize: 10485760 },
    proxy: { allowedOrigins: ['api.github.com'] },
    welcomeVault: { name: { de: 'Willkommen', en: 'Welcome' } },
    ...overrides,
  }
  return {
    getServerConfig: () => config,
    getVaultConfigs: () => config.vaults,
    getFeaturesConfig: () => config.features,
    getSseConfig: () => config.sse,
    getTranscriptionConfig: () => config.transcription,
    getTrashConfig: () => config.trash,
    getVersionsConfig: () => config.versions,
    getCleanupConfig: () => config.cleanup,
    getTemplatesConfig: () => config.templates,
    getUploadConfig: () => config.upload,
    getProxyConfig: () => config.proxy,
    getWelcomeVaultConfig: () => config.welcomeVault,
    getOverrides: () => ({}),
    getShadowedKeys: () => [],
    updateOverrides: async () => [],
  }
}

function createMockVaultManager(vault: Vault | null): IVaultManager {
  const vaults = new Map<string, Vault>()
  if (vault) {
    vaults.set(vault.info.id, vault)
  }
  return {
    loadVaults: async () => {},
    getVault: (id: string) => vaults.get(id) ?? null,
    getAllVaults: () => Array.from(vaults.values()),
    addVault: (v: Vault) => { vaults.set(v.info.id, v) },
    removeVault: (id: string) => { vaults.delete(id) },
  }
}

function createUploadedFile(name: string, content: string, size?: number): UploadedFile {
  const buffer = Buffer.from(content, 'utf-8')
  const readable = new Readable({
    read() {
      this.push(buffer)
      this.push(null)
    },
  })
  // Convert Node.js Readable to Web ReadableStream
  const webStream = Readable.toWeb(readable)
  return {
    name,
    relativePath: name,
    size: size ?? buffer.length,
    stream: webStream as ReadableStream,
  }
}

function createUploadedFileWithPath(relativePath: string, content: string, size?: number): UploadedFile {
  const buffer = Buffer.from(content, 'utf-8')
  const readable = new Readable({
    read() {
      this.push(buffer)
      this.push(null)
    },
  })
  const webStream = Readable.toWeb(readable)
  const name = relativePath.split('/').pop() || relativePath
  return {
    name,
    relativePath,
    size: size ?? buffer.length,
    stream: webStream as ReadableStream,
  }
}

// --- Tests ---

describe('ImportService', () => {
  let tempDir: string
  let vaultPath: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-test-'))
    vaultPath = path.join(tempDir, 'vault')
    await fs.mkdir(vaultPath, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  function createTestVault(): Vault {
    return {
      info: {
        id: 'testvault123',
        name: 'Test Vault',
        path: vaultPath,
        status: 'loaded',
      },
    }
  }

  describe('importFile', () => {
    it('should import a valid file into the vault root', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const file = createUploadedFile('hello.txt', 'Hello, World!')
      await service.importFile('testvault123', file)

      // Verify file was written
      const filePath = path.join(vaultPath, 'hello.txt')
      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toBe('Hello, World!')
    })

    it('should throw VaultNotFoundError for non-existent vault', async () => {
      const vaultManager = createMockVaultManager(null)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const file = createUploadedFile('test.txt', 'content')
      await expect(service.importFile('nonexistent', file))
        .rejects.toThrow(VaultNotFoundError)
    })

    it('should throw InvalidFilenameError for empty filename', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const file = createUploadedFile('', 'content')
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(InvalidFilenameError)
    })

    it('should throw InvalidFilenameError for filename exceeding 255 chars', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const longName = 'a'.repeat(256) + '.txt'
      const file = createUploadedFile(longName, 'content')
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(InvalidFilenameError)
    })

    it('should throw InvalidFilenameError for filename with forward slash', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const file = createUploadedFile('path/file.txt', 'content')
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(InvalidFilenameError)
    })

    it('should throw InvalidFilenameError for filename with backslash', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const file = createUploadedFile('path\\file.txt', 'content')
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(InvalidFilenameError)
    })

    it('should throw FileTooLargeError when file exceeds max size', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportFileSize: 100 }),
        createMockLogger(),
      )

      // File reports size > 100 bytes
      const file = createUploadedFile('big.txt', 'x', 200)
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(FileTooLargeError)
    })

    it('should throw FileConflictError when file already exists', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // Create existing file
      await fs.writeFile(path.join(vaultPath, 'existing.txt'), 'already here')

      const file = createUploadedFile('existing.txt', 'new content')
      await expect(service.importFile('testvault123', file))
        .rejects.toThrow(FileConflictError)
    })

    it('should clean up partial file on write failure', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // Create a stream that errors mid-write
      const errorStream = new Readable({
        read() {
          this.push('partial data')
          this.destroy(new Error('Connection lost'))
        },
      })
      const webStream = Readable.toWeb(errorStream)

      const file: UploadedFile = {
        name: 'failing.txt',
        relativePath: 'failing.txt',
        size: 100,
        stream: webStream as ReadableStream,
      }

      await expect(service.importFile('testvault123', file)).rejects.toThrow()

      // Verify partial file was cleaned up
      const targetPath = path.join(vaultPath, 'failing.txt')
      await expect(fs.access(targetPath)).rejects.toThrow()
    })

    it('should accept a filename with exactly 255 characters', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const name = 'a'.repeat(251) + '.txt' // 255 chars total
      const file = createUploadedFile(name, 'content')
      await service.importFile('testvault123', file)

      const filePath = path.join(vaultPath, name)
      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toBe('content')
    })

    it('should accept a file with exactly the max size', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportFileSize: 10 }),
        createMockLogger(),
      )

      // File size is exactly 10 bytes (at the limit)
      const file = createUploadedFile('exact.txt', '0123456789', 10)
      await service.importFile('testvault123', file)

      const filePath = path.join(vaultPath, 'exact.txt')
      const content = await fs.readFile(filePath, 'utf-8')
      expect(content).toBe('0123456789')
    })

  })

  describe('importFolder', () => {
    it('should import multiple files preserving directory structure', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const files = [
        createUploadedFileWithPath('docs/readme.md', '# Readme'),
        createUploadedFileWithPath('docs/guide.md', '# Guide'),
        createUploadedFileWithPath('src/index.ts', 'export {}'),
      ]

      await service.importFolder('testvault123', files)

      // Verify files were written with correct structure
      const readme = await fs.readFile(path.join(vaultPath, 'docs/readme.md'), 'utf-8')
      expect(readme).toBe('# Readme')

      const guide = await fs.readFile(path.join(vaultPath, 'docs/guide.md'), 'utf-8')
      expect(guide).toBe('# Guide')

      const index = await fs.readFile(path.join(vaultPath, 'src/index.ts'), 'utf-8')
      expect(index).toBe('export {}')
    })

    it('should throw VaultNotFoundError for non-existent vault', async () => {
      const vaultManager = createMockVaultManager(null)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const files = [createUploadedFileWithPath('file.txt', 'content')]
      await expect(service.importFolder('nonexistent', files))
        .rejects.toThrow(VaultNotFoundError)
    })

    it('should throw FileCountExceededError when file count exceeds limit', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportFiles: 2 }),
        createMockLogger(),
      )

      const files = [
        createUploadedFileWithPath('a.txt', 'a'),
        createUploadedFileWithPath('b.txt', 'b'),
        createUploadedFileWithPath('c.txt', 'c'),
      ]

      await expect(service.importFolder('testvault123', files))
        .rejects.toThrow(FileCountExceededError)
    })

    it('should throw DepthExceededError when nesting exceeds max depth', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportDepth: 3 }),
        createMockLogger(),
      )

      // 4 levels deep: a/b/c/d/file.txt = 5 segments > 3 max depth
      const files = [
        createUploadedFileWithPath('a/b/c/d/file.txt', 'deep'),
      ]

      await expect(service.importFolder('testvault123', files))
        .rejects.toThrow(DepthExceededError)
    })

    it('should accept files at exactly the max depth', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportDepth: 3 }),
        createMockLogger(),
      )

      // 3 segments: a/b/file.txt = exactly 3 levels
      const files = [
        createUploadedFileWithPath('a/b/file.txt', 'ok'),
      ]

      await service.importFolder('testvault123', files)

      const content = await fs.readFile(path.join(vaultPath, 'a/b/file.txt'), 'utf-8')
      expect(content).toBe('ok')
    })

    it('should throw FileConflictError when a target file already exists', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // Create existing file
      await fs.mkdir(path.join(vaultPath, 'docs'), { recursive: true })
      await fs.writeFile(path.join(vaultPath, 'docs/existing.md'), 'old content')

      const files = [
        createUploadedFileWithPath('docs/existing.md', 'new content'),
      ]

      await expect(service.importFolder('testvault123', files))
        .rejects.toThrow(FileConflictError)
    })

    it('should reject a relativePath that traverses outside the vault', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // A crafted upload target escaping the vault root via '..' segments
      const files = [
        createUploadedFileWithPath('../../outside.txt', 'malicious content'),
      ]

      await expect(service.importFolder('testvault123', files)).rejects.toThrow()

      // Verify nothing was written outside the vault
      await expect(fs.access(path.join(tempDir, 'outside.txt'))).rejects.toThrow()
    })

    it('should not write any files when a conflict is detected', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // Create existing file that will conflict with the second file
      await fs.mkdir(path.join(vaultPath, 'docs'), { recursive: true })
      await fs.writeFile(path.join(vaultPath, 'docs/existing.md'), 'old content')

      const files = [
        createUploadedFileWithPath('new-file.txt', 'should not be written'),
        createUploadedFileWithPath('docs/existing.md', 'conflict'),
      ]

      await expect(service.importFolder('testvault123', files))
        .rejects.toThrow(FileConflictError)

      // Verify the non-conflicting file was NOT written
      await expect(fs.access(path.join(vaultPath, 'new-file.txt'))).rejects.toThrow()
    })

    it('should roll back created files and directories on write failure', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      // First file succeeds
      const goodFile = createUploadedFileWithPath('subdir/good.txt', 'good content')

      // Second file targets a path where we'll create a directory to block the write
      // Create a directory at the target file path so the write fails
      await fs.mkdir(path.join(vaultPath, 'subdir2'), { recursive: true })
      await fs.mkdir(path.join(vaultPath, 'subdir2/bad.txt'), { recursive: true }) // directory blocks file write

      // Create a file that targets the blocked path (unused, conflict check catches it)
      createUploadedFileWithPath('subdir2/bad.txt', 'will fail')

      // The conflict check won't catch this because it checks for file existence,
      // but writing will fail because there's a directory at that path.
      // Actually, fs.access will succeed for the directory, so conflict check will catch it.
      // Let me use a different approach: make the target path unwritable after conflict check passes.

      // Better approach: use a mock that throws during the write phase
      // We need to test the rollback logic, so let's directly test with a file that
      // causes pipeline to fail. Use a ReadableStream that errors after yielding some data.
      const errorStream = new ReadableStream({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode('partial'))
          controller.error(new Error('Disk full'))
        },
      })
      const badFile2: UploadedFile = {
        name: 'bad.txt',
        relativePath: 'otherdir/bad.txt',
        size: 100,
        stream: errorStream,
      }

      await expect(service.importFolder('testvault123', [goodFile, badFile2]))
        .rejects.toThrow('Disk full')

      // Verify rollback: good.txt should be removed
      await expect(fs.access(path.join(vaultPath, 'subdir/good.txt'))).rejects.toThrow()
      // Verify rollback: subdir should be removed
      await expect(fs.access(path.join(vaultPath, 'subdir'))).rejects.toThrow()
    })

    it('should create intermediate directories for nested files', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const files = [
        createUploadedFileWithPath('a/b/c/deep.txt', 'deep content'),
      ]

      await service.importFolder('testvault123', files)

      // Verify intermediate directories exist
      const stat = await fs.stat(path.join(vaultPath, 'a/b/c'))
      expect(stat.isDirectory()).toBe(true)

      const content = await fs.readFile(path.join(vaultPath, 'a/b/c/deep.txt'), 'utf-8')
      expect(content).toBe('deep content')
    })

    it('should import a single file at root level', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig(),
        createMockLogger(),
      )

      const files = [
        createUploadedFileWithPath('root-file.txt', 'root content'),
      ]

      await service.importFolder('testvault123', files)

      const content = await fs.readFile(path.join(vaultPath, 'root-file.txt'), 'utf-8')
      expect(content).toBe('root content')
    })

    it('should accept exactly the max number of files', async () => {
      const vault = createTestVault()
      const vaultManager = createMockVaultManager(vault)
      const service = new ImportService(
        vaultManager,
        createMockConfig({ maxImportFiles: 3 }),
        createMockLogger(),
      )

      const files = [
        createUploadedFileWithPath('a.txt', 'a'),
        createUploadedFileWithPath('b.txt', 'b'),
        createUploadedFileWithPath('c.txt', 'c'),
      ]

      await service.importFolder('testvault123', files)

      const contentA = await fs.readFile(path.join(vaultPath, 'a.txt'), 'utf-8')
      expect(contentA).toBe('a')
    })

  })

  describe('targetDir', () => {
    function service(): ImportService {
      return new ImportService(createMockVaultManager(createTestVault()), createMockConfig(), createMockLogger())
    }

    it('importFile writes into the target folder, creating it when missing', async () => {
      await service().importFile('testvault123', createUploadedFile('note.txt', 'in folder'), 'fail', 'Projekte/Alpha')
      expect(await fs.readFile(path.join(vaultPath, 'Projekte/Alpha/note.txt'), 'utf-8')).toBe('in folder')
      await expect(fs.stat(path.join(vaultPath, 'note.txt'))).rejects.toThrow()
    })

    it('importFile checks the conflict in the target folder, not at the root', async () => {
      await fs.writeFile(path.join(vaultPath, 'note.txt'), 'root')
      await fs.mkdir(path.join(vaultPath, 'docs'))
      await service().importFile('testvault123', createUploadedFile('note.txt', 'new'), 'fail', 'docs')
      expect(await fs.readFile(path.join(vaultPath, 'note.txt'), 'utf-8')).toBe('root')
      expect(await fs.readFile(path.join(vaultPath, 'docs/note.txt'), 'utf-8')).toBe('new')
    })

    it('importFolder places the files under the target folder and keeps their structure', async () => {
      await fs.mkdir(path.join(vaultPath, 'docs'))
      await service().importFolder('testvault123', [
        createUploadedFileWithPath('a.txt', 'A'),
        createUploadedFileWithPath('sub/b.txt', 'B'),
      ], 'fail', 'docs')
      expect(await fs.readFile(path.join(vaultPath, 'docs/a.txt'), 'utf-8')).toBe('A')
      expect(await fs.readFile(path.join(vaultPath, 'docs/sub/b.txt'), 'utf-8')).toBe('B')
      await expect(fs.stat(path.join(vaultPath, 'a.txt'))).rejects.toThrow()
    })

    it('importFolder counts the depth limit from the picked folder, not from the target', async () => {
      const deepTarget = 'a/b/c/d/e/f/g/h'
      const files = [createUploadedFileWithPath('x/y.txt', 'ok')]
      await service().importFolder('testvault123', files, 'fail', deepTarget)
      expect(await fs.readFile(path.join(vaultPath, deepTarget, 'x/y.txt'), 'utf-8')).toBe('ok')
    })

    it('importFolder still refuses a target that leaves the vault', async () => {
      await expect(
        service().importFolder('testvault123', [createUploadedFileWithPath('a.txt', 'A')], 'fail', '../outside'),
      ).rejects.toThrow(PathTraversalError)
    })
  })

  describe('parseImportTargetDir', () => {
    it.each([
      [undefined, ''],
      ['', ''],
      ['/', ''],
      ['docs', 'docs'],
      ['docs/sub/', 'docs/sub'],
      ['docs\\sub', 'docs/sub'],
    ])('accepts %j as %j', (input, expected) => {
      expect(parseImportTargetDir(input)).toBe(expected)
    })

    it.each([['..'], ['../x'], ['a/../b'], ['a//b'], ['./a'], ['/abs/path'], ['a\0b'], [42], ['x'.repeat(1001)]])(
      'rejects %j',
      (input) => {
        expect(parseImportTargetDir(input)).toBeUndefined()
      },
    )
  })

  describe('symlink escape', () => {
    let outside: string

    beforeEach(async () => {
      outside = path.join(tempDir, 'outside')
      await fs.mkdir(outside, { recursive: true })
      await fs.symlink(outside, path.join(vaultPath, 'link'), 'dir')
    })

    function newService(): ImportService {
      return new ImportService(createMockVaultManager(createTestVault()), createMockConfig(), createMockLogger())
    }

    it('importFolder refuses to write through a symlinked directory', async () => {
      const err = await newService()
        .importFolder('testvault123', [createUploadedFileWithPath('link/evil.txt', 'x')])
        .catch((e: Error) => e)
      expect(err).toBeInstanceOf(PathTraversalError)
      expect((err as Error).message).not.toContain(tempDir)
      await expect(fs.access(path.join(outside, 'evil.txt'))).rejects.toThrow()
    })

    it('importFolder refuses to create directories through a symlink', async () => {
      await expect(
        newService().importFolder('testvault123', [createUploadedFileWithPath('link/sub/evil.txt', 'x')]),
      ).rejects.toBeInstanceOf(PathTraversalError)
      await expect(fs.access(path.join(outside, 'sub'))).rejects.toThrow()
    })

    it('importFolder refuses a dangling symlink as file target', async () => {
      await fs.symlink(path.join(outside, 'new.txt'), path.join(vaultPath, 'dangling.txt'))
      await expect(
        newService().importFolder('testvault123', [createUploadedFileWithPath('dangling.txt', 'x')]),
      ).rejects.toThrow()
      await expect(fs.access(path.join(outside, 'new.txt'))).rejects.toThrow()
    })

    it('importFile refuses a dangling symlink as file target', async () => {
      await fs.symlink(path.join(outside, 'new.txt'), path.join(vaultPath, 'dangling.txt'))
      await expect(newService().importFile('testvault123', createUploadedFile('dangling.txt', 'x'))).rejects.toThrow()
      await expect(fs.access(path.join(outside, 'new.txt'))).rejects.toThrow()
    })

    it('still imports into a normal nested folder', async () => {
      await newService().importFolder('testvault123', [createUploadedFileWithPath('ok/deep/a.txt', 'a')])
      expect(await fs.readFile(path.join(vaultPath, 'ok', 'deep', 'a.txt'), 'utf-8')).toBe('a')
    })
  })

  describe('conflict policy', () => {
    function newService() {
      return new ImportService(createMockVaultManager(createTestVault()), createMockConfig(), createMockLogger())
    }

    beforeEach(async () => {
      await fs.mkdir(path.join(vaultPath, 'dir'), { recursive: true })
      await fs.writeFile(path.join(vaultPath, 'dir', 'old.txt'), 'old')
    })

    it('skip leaves existing files alone and imports the rest', async () => {
      const result = await newService().importFolder(
        'testvault123',
        [createUploadedFileWithPath('dir/old.txt', 'new'), createUploadedFileWithPath('dir/fresh.txt', 'fresh')],
        'skip',
      )
      expect(result).toEqual({ imported: 1, skipped: 1, overwritten: 0 })
      expect(await fs.readFile(path.join(vaultPath, 'dir', 'old.txt'), 'utf-8')).toBe('old')
      expect(await fs.readFile(path.join(vaultPath, 'dir', 'fresh.txt'), 'utf-8')).toBe('fresh')
    })

    it('overwrite replaces existing files and leaves no temp files behind', async () => {
      const result = await newService().importFolder(
        'testvault123',
        [createUploadedFileWithPath('dir/old.txt', 'new'), createUploadedFileWithPath('dir/fresh.txt', 'fresh')],
        'overwrite',
      )
      expect(result).toEqual({ imported: 2, skipped: 0, overwritten: 1 })
      expect(await fs.readFile(path.join(vaultPath, 'dir', 'old.txt'), 'utf-8')).toBe('new')
      expect((await fs.readdir(path.join(vaultPath, 'dir'))).sort()).toEqual(['fresh.txt', 'old.txt'])
    })

    it('fail (default) still refuses and changes nothing', async () => {
      await expect(
        newService().importFolder('testvault123', [createUploadedFileWithPath('dir/old.txt', 'new')]),
      ).rejects.toThrow(FileConflictError)
      expect(await fs.readFile(path.join(vaultPath, 'dir', 'old.txt'), 'utf-8')).toBe('old')
    })

    it('overwrite never replaces a folder with a file', async () => {
      await expect(
        newService().importFolder('testvault123', [createUploadedFileWithPath('dir', 'x')], 'overwrite'),
      ).rejects.toThrow(FileConflictError)
    })

    it('importFile honours skip and overwrite', async () => {
      await fs.writeFile(path.join(vaultPath, 'a.txt'), 'old')
      expect(await newService().importFile('testvault123', createUploadedFile('a.txt', 'new'), 'skip'))
        .toEqual({ imported: 0, skipped: 1, overwritten: 0 })
      expect(await fs.readFile(path.join(vaultPath, 'a.txt'), 'utf-8')).toBe('old')
      expect(await newService().importFile('testvault123', createUploadedFile('a.txt', 'new'), 'overwrite'))
        .toEqual({ imported: 1, skipped: 0, overwritten: 1 })
      expect(await fs.readFile(path.join(vaultPath, 'a.txt'), 'utf-8')).toBe('new')
    })
  })
})
