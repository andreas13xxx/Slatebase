// An index persisted with older tag rules still holds wrong tags (hex colors in HTML
// attributes, link anchors). Loading it must rebuild once, and the rebuilt index
// must carry the current rules version.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { LinkIndexService } from './link-index-service.js'
import type { ILogger } from '../logger/index.js'

function createMockLogger(): ILogger {
  return { info: () => {}, warn: () => {}, error: () => {}, debug: () => {}, child: () => createMockLogger() } as unknown as ILogger
}

describe('LinkIndexService tag rules version', () => {
  let tempDir: string
  const logger = createMockLogger()

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tag-rules-'))
    await fs.writeFile(path.join(tempDir, 'a.md'), '<font color="#e63946">x</font> #real')
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  it('rebuilds an index without tagRules and drops the wrong tag', async () => {
    const first = new LinkIndexService(tempDir, 'v', 'V', logger)
    await first.rebuild()
    const file = path.join(tempDir, '.slatebase', 'link-index.json')
    const data = JSON.parse(await fs.readFile(file, 'utf-8')) as Record<string, unknown>
    expect(data['tagRules']).toBe(2)

    data['tagRules'] = undefined
    data['tags'] = { 'a.md': ['e63946', 'real'] }
    await fs.writeFile(file, JSON.stringify(data))

    const second = new LinkIndexService(tempDir, 'v', 'V', logger)
    await second.loadFromDisk()
    const stored = JSON.parse(await fs.readFile(file, 'utf-8')) as { tags: Record<string, string[]> }
    expect(stored.tags['a.md']).toEqual(['real'])
  })
})
