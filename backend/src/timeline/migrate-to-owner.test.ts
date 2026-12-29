import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { migrateTimelineToOwners } from './migrate-to-owner.js'
import { TimelineConfigStore } from './config-store.js'
import type { ILogger } from '../logger/index.js'
import type { IListableModuleSecretStore } from '../shared-secrets/index.js'

function memorySecrets(): IListableModuleSecretStore & { data: Map<string, string> } {
  const data = new Map<string, string>()
  const k = (s: string, m: string, e: string) => `${s}|${m}|${e}`
  return {
    data,
    getSecret: async (s, m, e) => data.get(k(s, m, e)) ?? null,
    setSecret: async (s, m, e, v) => { data.set(k(s, m, e), v) },
    deleteSecret: async (s, m, e) => { data.delete(k(s, m, e)) },
    deleteAll: async (s, m) => { for (const key of [...data.keys()]) if (key.startsWith(`${s}|${m}|`)) data.delete(key) },
  } as IListableModuleSecretStore & { data: Map<string, string> }
}

const exists = (p: string) => access(p).then(() => true, () => false)

describe('migrateTimelineToOwners', () => {
  let dir: string
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger & { warn: ReturnType<typeof vi.fn> }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'timeline-migrate-'))
    vi.clearAllMocks()
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function seedVault(id: string, ownerId: string | undefined, cfg: unknown): Promise<{ id: string; storagePath: string; ownerId?: string }> {
    const storagePath = join(dir, 'vaults', id)
    await mkdir(join(storagePath, '.slatebase'), { recursive: true })
    if (cfg !== undefined) await writeFile(join(storagePath, '.slatebase', 'timeline.json'), typeof cfg === 'string' ? cfg : JSON.stringify(cfg))
    return ownerId === undefined ? { id, storagePath } : { id, storagePath, ownerId }
  }

  function build(entries: Array<{ id: string; storagePath: string; ownerId?: string }>) {
    const secrets = memorySecrets()
    const config = new TimelineConfigStore(dir, logger)
    const run = () => migrateTimelineToOwners({ vaultRegistry: { load: async () => entries as never }, config, secretStore: secrets, logger })
    return { secrets, config, run }
  }

  it('moves settings and key to the owner, names the vault as target and drops the old data', async () => {
    const v = await seedVault('aaaaaaaaaaaa', 'u1', { targetFolder: 'Reisen', geocoder: 'google', routes: true })
    const t = build([v])
    await t.secrets.setSecret('aaaaaaaaaaaa', 'timeline', 'google-places-key', 'KEY')
    expect(await t.run()).toBe(1)
    expect(await t.config.get('u1')).toEqual({ vaultId: 'aaaaaaaaaaaa', targetFolder: 'Reisen', geocoder: 'google', routes: true })
    expect(await t.secrets.getSecret('u1', 'timeline', 'google-places-key')).toBe('KEY')
    expect(await t.secrets.getSecret('aaaaaaaaaaaa', 'timeline', 'google-places-key')).toBeNull()
    expect(await exists(join(v.storagePath, '.slatebase', 'timeline.json'))).toBe(false)
  })

  it('keeps the first vault when one user had settings in several, and says so', async () => {
    const a = await seedVault('aaaaaaaaaaaa', 'u1', { targetFolder: 'A' })
    const b = await seedVault('bbbbbbbbbbbb', 'u1', { targetFolder: 'B' })
    const t = build([b, a])
    await t.run()
    expect(await t.config.get('u1')).toMatchObject({ vaultId: 'aaaaaaaaaaaa', targetFolder: 'A' })
    expect(logger.warn).toHaveBeenCalled()
  })

  it('keeps what it did not copy: the second vault\'s settings stay on disk, its Google key is set aside', async () => {
    const a = await seedVault('aaaaaaaaaaaa', 'u1', { targetFolder: 'A' })
    const b = await seedVault('bbbbbbbbbbbb', 'u1', { targetFolder: 'B' })
    const t = build([a, b])
    await t.secrets.setSecret('aaaaaaaaaaaa', 'timeline', 'google-places-key', 'KA')
    await t.secrets.setSecret('bbbbbbbbbbbb', 'timeline', 'google-places-key', 'KB')
    await t.run()
    expect(await exists(join(b.storagePath, '.slatebase', 'timeline.json'))).toBe(false)
    expect(await exists(join(b.storagePath, '.slatebase', 'timeline.json.not-migrated'))).toBe(true)
    expect(await t.secrets.getSecret('bbbbbbbbbbbb', 'timeline-not-migrated', 'google-places-key')).toBe('KB')
    expect(await t.secrets.getSecret('u1', 'timeline', 'google-places-key')).toBe('KA')
    expect(await t.run()).toBe(0)
  })

  it('leaves a vault without owner or with broken JSON alone', async () => {
    const orphan = await seedVault('aaaaaaaaaaaa', undefined, { targetFolder: 'A' })
    const broken = await seedVault('bbbbbbbbbbbb', 'u1', '{kaputt')
    const t = build([orphan, broken])
    expect(await t.run()).toBe(0)
    expect(await exists(join(orphan.storagePath, '.slatebase', 'timeline.json'))).toBe(true)
    expect(await exists(join(broken.storagePath, '.slatebase', 'timeline.json'))).toBe(true)
    expect(logger.warn).toHaveBeenCalledTimes(2)
  })

  it('is idempotent and ignores vaults without old data', async () => {
    const v = await seedVault('aaaaaaaaaaaa', 'u1', { targetFolder: 'A' })
    const none = await seedVault('bbbbbbbbbbbb', 'u1', undefined)
    const t = build([v, none])
    await t.run()
    expect(await t.run()).toBe(0)
    expect((await t.config.get('u1')).targetFolder).toBe('A')
  })
})
