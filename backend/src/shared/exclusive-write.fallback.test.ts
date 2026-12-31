import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

// A filesystem without hard links: link() fails, the target is then created with the `wx` flag,
// and writing into it fails (disk full).
vi.mock('node:fs/promises', async (importActual) => {
  const actual = await importActual<typeof import('node:fs/promises')>()
  const open = async (file: string, flags: string) => {
    const handle = await actual.open(file, flags)
    handle.writeFile = (async () => { throw Object.assign(new Error('no space left'), { code: 'ENOSPC' }) }) as typeof handle.writeFile
    return handle
  }
  const link = async () => { throw Object.assign(new Error('not permitted'), { code: 'EPERM' }) }
  return { ...actual, default: { ...actual, open, link }, open, link }
})

import { writeFileExclusive } from './exclusive-write.js'

describe('writeFileExclusive without hard links', () => {
  it('removes the half-written target when the write fails, so a retry is not blocked', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'excl-fb-'))
    try {
      const target = path.join(dir, 'a.md')
      await expect(writeFileExclusive(target, 'data')).rejects.toThrow('no space left')
      expect((await fs.readdir(dir))).toEqual([])
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
