// A version timestamp is part of a file name: only the version format may reach the disk.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { VersionService } from './version-service.js'
import { VersionNotFoundError } from './errors.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('VersionService timestamp validation', () => {
  let tempDir: string
  let vaultPath: string
  let service: VersionService

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'version-ts-'))
    vaultPath = path.join(tempDir, 'vault')
    await fs.mkdir(vaultPath, { recursive: true })
    service = new VersionService((id) => (id === 'v' ? vaultPath : null), 20, logger)
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('does not read a file outside the version folder through a traversal timestamp', async () => {
    await fs.writeFile(path.join(tempDir, 'secret.md'), 'other vault data', 'utf-8')
    await expect(service.getVersionContent('v', 'a.md', '../../../../secret')).rejects.toBeInstanceOf(VersionNotFoundError)
  })

  it('does not restore from a traversal timestamp', async () => {
    await fs.writeFile(path.join(vaultPath, 'a.md'), 'current', 'utf-8')
    await fs.writeFile(path.join(tempDir, 'secret.md'), 'other vault data', 'utf-8')
    await expect(service.restoreVersion('v', 'a.md', '../../../../secret')).rejects.toBeInstanceOf(VersionNotFoundError)
    expect(await fs.readFile(path.join(vaultPath, 'a.md'), 'utf-8')).toBe('current')
  })

  it('still reads a version with a real timestamp', async () => {
    await service.createVersion('v', 'a.md', Buffer.from('old'))
    const [entry] = await service.listVersions('v', 'a.md')
    expect((await service.getVersionContent('v', 'a.md', entry!.timestamp)).toString()).toBe('old')
  })

  it('leaves the version list unchanged after a restore with a bad or unknown timestamp', async () => {
    await fs.writeFile(path.join(vaultPath, 'a.md'), 'current', 'utf-8')
    await service.createVersion('v', 'a.md', Buffer.from('old'))
    const before = await service.listVersions('v', 'a.md')

    await expect(service.restoreVersion('v', 'a.md', '../../../../secret')).rejects.toBeInstanceOf(VersionNotFoundError)
    await expect(service.restoreVersion('v', 'a.md', '20200101T000000000')).rejects.toBeInstanceOf(VersionNotFoundError)

    expect(await service.listVersions('v', 'a.md')).toEqual(before)
  })
})
