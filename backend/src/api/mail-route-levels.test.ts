import { describe, it, expect } from 'vitest'
import { resolveRequiredLevel } from './vault-authorization-middleware.js'

describe('mail route access levels', () => {
  it.each([
    ['GET', '/mail-import/c1/mailbox-tree'],
    ['GET', '/mail-import/c1/folders/messages'],
    ['GET', '/mail-import/c1/folders/message'],
    ['GET', '/mail-import/c1/folders/message/attachment'],
    ['POST', '/mail-import/c1/import'],
    ['POST', '/mail-oauth/start'],
    ['GET', '/mail-oauth/providers'],
    ['PUT', '/mail-oauth/providers/google'],
  ])('%s %s is owner-only', (method, path) => {
    expect(resolveRequiredLevel(method, path)).toBe('owner')
  })

  it('leaves the older config routes at their method defaults', () => {
    expect(resolveRequiredLevel('GET', '/mail-import')).toBe('read')
    expect(resolveRequiredLevel('POST', '/mail-import/c1/import-now')).toBe('write')
  })
})
