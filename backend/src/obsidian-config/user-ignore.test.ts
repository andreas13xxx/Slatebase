import { describe, expect, it, vi } from 'vitest'
import { createUserIgnoreResolver } from './user-ignore.js'
import type { IAppConfigService } from './app-config.js'
import type { ILogger } from '../logger/index.js'

function logger(): ILogger & { warn: ReturnType<typeof vi.fn<(message: string, meta?: object) => void>> } {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn<(message: string, meta?: object) => void>(), error: vi.fn() }
}

function appConfig(get: IAppConfigService['get']): IAppConfigService {
  return { get, patch: async () => ({}) }
}

describe('createUserIgnoreResolver', () => {
  it('builds the matcher from the vault\'s app.json', async () => {
    const resolve = createUserIgnoreResolver(() => '/vault', appConfig(async () => ({ userIgnoreFilters: ['Private/', '/\\.tmp$/'] })), logger())
    const ignored = await resolve('v1')
    expect(ignored('Private/a.md')).toBe(true)
    expect(ignored('x.tmp')).toBe(true)
    expect(ignored('notes/a.md')).toBe(false)
  })

  it('excludes nothing for an unknown vault or a value of the wrong type', async () => {
    const log = logger()
    expect((await createUserIgnoreResolver(() => undefined, appConfig(async () => ({})), log)('v1'))('a.md')).toBe(false)
    const odd = createUserIgnoreResolver(() => '/v', appConfig(async () => ({ userIgnoreFilters: 'Private/' })), log)
    expect((await odd('v1'))('Private/a.md')).toBe(false)
  })

  it('excludes nothing, and says why, when app.json cannot be read', async () => {
    const log = logger()
    const resolve = createUserIgnoreResolver(() => '/v', appConfig(async () => { throw new Error('EPERM') }), log)
    expect((await resolve('v1'))('Private/a.md')).toBe(false)
    expect(log.warn).toHaveBeenCalledOnce()
  })

  it('reports an invalid regular expression', async () => {
    const log = logger()
    const resolve = createUserIgnoreResolver(() => '/v', appConfig(async () => ({ userIgnoreFilters: ['/(/'] })), log)
    await resolve('v1')
    expect(log.warn).toHaveBeenCalledOnce()
  })

  it('matches a catastrophic pattern in linear time (RE2) instead of blocking the event loop', async () => {
    const log = logger()
    const resolve = createUserIgnoreResolver(() => '/v', appConfig(async () => ({ userIgnoreFilters: ['/(a+)+$/'] })), log)
    const ignored = await resolve('v1')
    const started = Date.now()
    expect(ignored(`${'a'.repeat(40)}!`)).toBe(false)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('reports a pattern RE2 cannot run (lookahead) and excludes nothing for it', async () => {
    const log = logger()
    const resolve = createUserIgnoreResolver(() => '/v', appConfig(async () => ({ userIgnoreFilters: ['/a(?=b)/'] })), log)
    expect((await resolve('v1'))('ab.md')).toBe(false)
    expect(log.warn).toHaveBeenCalledOnce()
  })
})
