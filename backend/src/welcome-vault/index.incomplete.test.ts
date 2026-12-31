import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { WelcomeVaultService } from './index.js'
import type { IVaultService } from '../business/index.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }
const CONFIG = { name: { de: 'Willkommen', en: 'Welcome' } }

describe('WelcomeVaultService incomplete copy', () => {
  let templates: string
  let vaultDir: string
  let service: WelcomeVaultService

  beforeEach(async () => {
    templates = await mkdtemp(path.join(tmpdir(), 'wv-t-'))
    vaultDir = await mkdtemp(path.join(tmpdir(), 'wv-v-'))
    const createVault = vi.fn(async (name: string) => ({ id: 'v1', name, path: vaultDir, status: 'loaded' as const }))
    service = new WelcomeVaultService({ createVault } as unknown as IVaultService, CONFIG, logger, templates)
  })
  afterEach(async () => {
    await chmod(vaultDir, 0o755).catch(() => undefined)
    await rm(templates, { recursive: true, force: true })
    await rm(vaultDir, { recursive: true, force: true })
  })

  it('keeps the vault and says why when the template folder is missing', async () => {
    const result = await service.createWelcomeVault('u', 'de')
    expect(result?.vaultId).toBe('v1')
    expect(result?.incomplete?.missingFiles).toBeNull()
    expect(result?.incomplete?.note).toBe('incomplete, files missing: template folder not available (ENOENT)')
    // no absolute server path in what the client gets
    expect(JSON.stringify(result?.incomplete)).not.toContain(templates)
  })

  it('counts files that could not be copied and names the first failure', async () => {
    const dir = path.join(templates, 'welcome-vault')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'a.md'), 'a')
    await writeFile(path.join(dir, 'b.md'), 'b')
    // a directory where a file should be written makes the copy of b.md fail
    await mkdir(path.join(vaultDir, 'b.md'))
    const result = await service.createWelcomeVault('u', 'de')
    expect(result?.incomplete?.missingFiles).toBe(1)
    expect(result?.incomplete?.note).toMatch(/^incomplete, 1 file missing: first failure b\.md: [A-Z]+$/)
    expect(JSON.stringify(result?.incomplete)).not.toContain(vaultDir)
  })

  it('names an empty template folder without its path', async () => {
    await mkdir(path.join(templates, 'welcome-vault'), { recursive: true })
    const result = await service.createWelcomeVault('u', 'de')
    expect(result?.incomplete?.reason).toBe('template folder is empty')
  })

  it('has no incomplete note after a full copy', async () => {
    const dir = path.join(templates, 'welcome-vault')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'a.md'), 'a')
    expect((await service.createWelcomeVault('u', 'de'))?.incomplete).toBeUndefined()
  })
})
