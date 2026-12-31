import { describe, it, expect } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { JsonFileStore } from './json-file-store.js'

describe('JsonFileStore read errors', () => {
  it('reports valid JSON that the parser rejects, instead of falling back to the default silently', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jfs-'))
    try {
      const file = path.join(dir, 'x.json')
      await fs.writeFile(file, JSON.stringify({ wrong: 'shape' }), 'utf-8')
      const errors: unknown[] = []
      const store = new JsonFileStore<{ words: string[] }>(
        file,
        { words: [] },
        (raw) => (typeof raw === 'object' && raw !== null && Array.isArray((raw as { words?: unknown }).words) ? (raw as { words: string[] }) : null),
        (error) => errors.push(error),
      )
      expect(await store.read()).toEqual({ words: [] })
      expect(errors).toHaveLength(1)
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
