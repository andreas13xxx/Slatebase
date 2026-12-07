import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ILogger } from '../logger/index.js'
import { TimelineConfigStore } from './config-store.js'
import { PlaceCache } from './place-cache.js'
import { createTimelineVaultAccess, MAX_DAY_FILE_BYTES } from './vault-access.js'
import type { ITimelineVaultAccess } from './types.js'

const VAULT = 'abcdef012345'
const logger: ILogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }

describe('createTimelineVaultAccess', () => {
  let root: string
  let access: ITimelineVaultAccess
  let saved: Array<{ path: string; content: string | Buffer }>

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-vault-'))
    saved = []
    access = createTimelineVaultAccess({
      vaultService: {
        resolveFilePath: (_v, p) => path.join(root, p),
        saveFile: async (_v, p, content) => {
          saved.push({ path: p, content })
          await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true })
          await fs.writeFile(path.join(root, p), content)
          return { path: p, name: path.basename(p), size: 0, etag: '', created: true } as never
        },
      },
      getVaultRoot: () => root,
      logger,
    })
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('reads a file and tells a missing one from an unreadable one', async () => {
    await fs.mkdir(path.join(root, 'T'), { recursive: true })
    await fs.writeFile(path.join(root, 'T/a.md'), 'hallo')
    expect(await access.readText(VAULT, 'T/a.md')).toBe('hallo')
    expect(await access.readText(VAULT, 'T/missing.md')).toBeNull()
    await expect(access.readText(VAULT, 'T')).rejects.toThrow(/Not a file/)
  })

  it('refuses a day file that is too large instead of reading it', async () => {
    await fs.writeFile(path.join(root, 'big.md'), Buffer.alloc(MAX_DAY_FILE_BYTES + 1))
    await expect(access.readText(VAULT, 'big.md')).rejects.toThrow(/too large/)
  })

  it('does not read through a symlink that leaves the vault', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-outside-'))
    await fs.writeFile(path.join(outside, 'secret.md'), 'geheim')
    await fs.symlink(path.join(outside, 'secret.md'), path.join(root, 'link.md'))
    await expect(access.readText(VAULT, 'link.md')).rejects.toThrow()
    await fs.rm(outside, { recursive: true, force: true })
  })

  it('writes through the vault service', async () => {
    await access.writeText(VAULT, 'T/x.md', 'inhalt')
    expect(saved).toEqual([{ path: 'T/x.md', content: 'inhalt' }])
  })

  it('lists files below a folder without hidden entries and symlinks', async () => {
    await fs.mkdir(path.join(root, 'T/2026/09'), { recursive: true })
    await fs.mkdir(path.join(root, 'T/.hidden'), { recursive: true })
    await fs.writeFile(path.join(root, 'T/2026/09/a.md'), '')
    await fs.writeFile(path.join(root, 'T/b.md'), '')
    await fs.writeFile(path.join(root, 'T/.hidden/c.md'), '')
    await fs.symlink(path.join(root, 'T/b.md'), path.join(root, 'T/link.md'))
    expect(await access.listFiles(VAULT, 'T')).toEqual(['T/2026/09/a.md', 'T/b.md'])
    expect(await access.listFiles(VAULT, 'Nope')).toEqual([])
  })
})

describe('TimelineConfigStore', () => {
  let root: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-config-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('returns defaults, then saved values', async () => {
    const store = new TimelineConfigStore(() => root, logger)
    expect(await store.get(VAULT)).toEqual({ targetFolder: 'Timeline', geocoder: 'none', routes: false })
    await store.patch(VAULT, { routes: true })
    await store.patch(VAULT, { targetFolder: 'Reisen' })
    expect(await store.get(VAULT)).toEqual({ targetFolder: 'Reisen', geocoder: 'none', routes: true })
  })

  it('ignores invalid values in the file', async () => {
    await fs.mkdir(path.join(root, '.slatebase'), { recursive: true })
    await fs.writeFile(path.join(root, '.slatebase/timeline.json'), JSON.stringify({ targetFolder: '../x', geocoder: 'bing', routes: 'ja' }))
    expect(await new TimelineConfigStore(() => root, logger).get(VAULT)).toEqual({ targetFolder: 'Timeline', geocoder: 'none', routes: false })
  })

  it('survives a file that is not JSON', async () => {
    await fs.mkdir(path.join(root, '.slatebase'), { recursive: true })
    await fs.writeFile(path.join(root, '.slatebase/timeline.json'), '{kaputt')
    expect((await new TimelineConfigStore(() => root, logger).get(VAULT)).targetFolder).toBe('Timeline')
  })
})

describe('PlaceCache', () => {
  let root: string

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'timeline-places-'))
  })

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true })
  })

  it('keeps names, including an empty one, across instances', async () => {
    await new PlaceCache(() => root, logger).merge(VAULT, { 'osm:50.1000,8.5000': 'Café', 'osm:1.0000,2.0000': '' })
    expect(await new PlaceCache(() => root, logger).load(VAULT)).toEqual({ 'osm:50.1000,8.5000': 'Café', 'osm:1.0000,2.0000': '' })
  })

  it('drops entries with an unknown key shape or a non-text value', async () => {
    await fs.mkdir(path.join(root, '.slatebase'), { recursive: true })
    await fs.writeFile(path.join(root, '.slatebase/timeline-places.json'), JSON.stringify({ 'osm:1.0000,2.0000': 'ok', '../x': 'bad', 'osm:3.0000,4.0000': 5 }))
    expect(await new PlaceCache(() => root, logger).load(VAULT)).toEqual({ 'osm:1.0000,2.0000': 'ok' })
  })
})
