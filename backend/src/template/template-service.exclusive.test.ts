import { describe, it, expect } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { TemplateService } from './template-service.js'
import { TemplateConflictError } from './errors.js'
import type { IVaultManager } from '../vault/index.js'

const logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} }

describe('TemplateService exclusive create', () => {
  it('lets only one of two simultaneous requests create the same note', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tpl-excl-'))
    try {
      await fs.mkdir(path.join(dir, 'Templates'))
      await fs.writeFile(path.join(dir, 'Templates', 't.md'), '# {{title}}', 'utf-8')
      const vault = { info: { id: 'v', name: 'V', path: dir, status: 'loaded' } }
      const manager = { getVault: (id: string) => (id === 'v' ? vault : null) } as unknown as IVaultManager
      const service = new TemplateService('Templates', manager, logger)

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () => service.createFromTemplate('v', 't', '', 'Note')),
      )
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
      for (const r of results) {
        if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(TemplateConflictError)
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  })
})
