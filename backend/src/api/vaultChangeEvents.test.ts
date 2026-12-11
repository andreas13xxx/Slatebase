import { describe, it, expect } from 'vitest'
import type { Context } from 'hono'
import { clientOriginOf, publishVaultChange } from './vaultChangeEvents.js'
import type { PublishOptions } from '../realtime/types.js'

function createContext(clientId: string | undefined): Context {
  const values: Record<string, unknown> = { session: { userId: 'u1', username: 'alice' } }
  return {
    req: { header: (name: string) => (name === 'X-Client-Id' ? clientId : undefined) },
    get: (key: string) => values[key],
  } as unknown as Context
}

describe('clientOriginOf', () => {
  it('returns the X-Client-Id header', () => {
    expect(clientOriginOf(createContext('win-1'))).toBe('win-1')
  })

  it('returns null without a header', () => {
    expect(clientOriginOf(createContext(undefined))).toBeNull()
  })

  it('returns null for an empty or oversized header', () => {
    expect(clientOriginOf(createContext(''))).toBeNull()
    expect(clientOriginOf(createContext('x'.repeat(129)))).toBeNull()
  })
})

describe('publishVaultChange', () => {
  it('names the writing window and does not exclude the writing user', async () => {
    const published: PublishOptions[] = []
    await publishVaultChange(
      {
        eventBus: { publish: (options: PublishOptions) => { published.push(options) } },
        accessControl: { getUsersWithAccess: async () => ['u1', 'u2'] },
        logger: { warn: () => undefined },
      } as never,
      createContext('win-1'),
      'v1',
      'a.md',
      'saved',
    )

    expect(published).toHaveLength(1)
    expect(published[0]?.excludeUserId).toBeUndefined()
    expect(published[0]?.payload).toMatchObject({ vaultId: 'v1', path: 'a.md', userId: 'u1', originId: 'win-1' })
  })
})
