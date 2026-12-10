import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { VaultNotFoundError } from '../business/index.js'
import type { ILogger } from '../logger/index.js'
import type { IMarkdownContentService, MarkdownContentsResult } from '../vault-contents/index.js'
import { createMarkdownContentsRoutes } from './markdownContentsRoutes.js'

const silentLogger: ILogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as ILogger

function createApp(service: IMarkdownContentService): Hono {
  const app = new Hono()
  createMarkdownContentsRoutes({ markdownContentService: service, logger: silentLogger }).register(app)
  return app
}

describe('GET /vaults/:vaultId/markdown-contents', () => {
  it('returns the service result as JSON', async () => {
    const result: MarkdownContentsResult = { files: [{ path: 'a.md', content: '- [ ] x' }], truncated: false, skipped: 0 }
    const app = createApp({ getMarkdownContents: async (vaultId) => (vaultId === 'v1' ? result : Promise.reject(new Error('wrong vault'))) })

    const res = await app.request('/vaults/v1/markdown-contents')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(result)
  })

  it('maps an unknown vault to 404', async () => {
    const app = createApp({ getMarkdownContents: async (vaultId) => { throw new VaultNotFoundError(vaultId) } })

    const res = await app.request('/vaults/missing/markdown-contents')

    expect(res.status).toBe(404)
    expect((await res.json() as { code: string }).code).toBe('VAULT_NOT_FOUND')
  })

  it('answers 500 without internal details on other errors', async () => {
    const app = createApp({ getMarkdownContents: async () => { throw new Error('disk exploded at /secret/path') } })

    const res = await app.request('/vaults/v1/markdown-contents')

    expect(res.status).toBe(500)
    const body = await res.json() as { code: string; message: string }
    expect(body.code).toBe('INTERNAL_ERROR')
    expect(body.message).not.toContain('/secret/path')
  })
})
