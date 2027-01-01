import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { LinkIndexService } from './link-index-service.js'
import type { ILogger } from '../logger/index.js'

const logger: ILogger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('LinkIndexService audit fixes', () => {
  let dir: string

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'li-audit-'))
  })
  afterEach(async () => {
    await fs.chmod(path.join(dir, 'Locked'), 0o755).catch(() => undefined)
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('keeps entries of a folder that could not be listed when the index is loaded', async () => {
    // Root runs ignore directory permissions, so the failure cannot be provoked there.
    if (process.getuid?.() === 0) return
    await fs.mkdir(path.join(dir, 'Locked'))
    await fs.writeFile(path.join(dir, 'Locked', 'Secret.md'), 'tag #keep [[Other]]')
    await fs.writeFile(path.join(dir, 'Open.md'), 'hello')
    const first = new LinkIndexService(dir, 'v', 'V', logger)
    await first.rebuild()

    await fs.chmod(path.join(dir, 'Locked'), 0o000)
    const second = new LinkIndexService(dir, 'v', 'V', logger)
    await second.loadFromDisk()

    expect(second.getForwardLinks('Locked/Secret.md')).toContain('Other.md')
  })

  it('finds bare-name and path links by file name, in `_` files too, without a cap', async () => {
    await fs.mkdir(path.join(dir, 'Sub'))
    await fs.writeFile(path.join(dir, '_under.md'), 'x [[Hello]]')
    await fs.writeFile(path.join(dir, 'Sub', 'Deep.md'), 'x [[Sub/hello|alias]]')
    await fs.writeFile(path.join(dir, 'Other.md'), 'x [[Hellos]]')
    const service = new LinkIndexService(dir, 'v', 'V', logger)
    await service.rebuild()
    expect(service.getFilesLinkingByName('Hello.md').sort()).toEqual(['Sub/Deep.md', '_under.md'])
  })

  it('overlapping updates leave the newest state on disk', async () => {
    const service = new LinkIndexService(dir, 'v', 'V', logger)
    await service.rebuild()
    const writes = []
    for (let i = 0; i < 20; i++) writes.push(service.updateFile('N.md', `[[Target${i}]]`))
    await Promise.all(writes)

    const reloaded = new LinkIndexService(dir, 'v', 'V', logger)
    await reloaded.loadFromDisk()
    expect(reloaded.getForwardLinks('N.md')).toEqual(['Target19.md'])
  })
})
