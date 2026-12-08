import { describe, expect, it, vi } from 'vitest'
import { InMemoryUserRepository, makeUser, silentLogger } from '../account/test-support.js'
import type { ISessionStore } from '../auth/index.js'
import { hash } from 'argon2'
import { UserService } from './index.js'

function setup(onUserDeleted: (userId: string) => Promise<void>) {
  const repo = new InMemoryUserRepository([
    makeUser({ userId: 'admin', username: 'admin', role: 'admin' }),
    makeUser({ userId: 'u1', username: 'alice', role: 'user' }),
  ])
  const sessionStore = { invalidateAllForUser: vi.fn(async () => {}) } as unknown as ISessionStore
  const logger = { ...silentLogger(), error: vi.fn() }
  const service = new UserService(repo, sessionStore, logger, undefined, undefined, undefined, undefined, onUserDeleted)
  return { repo, service, logger }
}

describe('UserService.deleteUser — onUserDeleted', () => {
  it('runs the hook once the user record is gone', async () => {
    let existedDuringHook: boolean | undefined
    const { repo, service } = setup(async (userId) => {
      existedDuringHook = (await repo.findById(userId)) !== null
    })
    await service.deleteUser('u1')
    expect(existedDuringHook).toBe(false)
  })

  it('logs a failing hook and still completes the deletion', async () => {
    const { repo, service, logger } = setup(async () => {
      throw new Error('disk full')
    })
    await expect(service.deleteUser('u1')).resolves.toBeUndefined()
    expect(await repo.findById('u1')).toBeNull()
    expect(logger.error).toHaveBeenCalledWith('onUserDeleted callback failed', { userId: 'u1', error: 'disk full' })
  })

  it('does not run the hook when the deletion is refused', async () => {
    const hook = vi.fn(async () => {})
    const { service } = setup(hook)
    await expect(service.deleteUser('admin')).rejects.toThrow()
    await expect(service.deleteUser('missing')).rejects.toThrow()
    expect(hook).not.toHaveBeenCalled()
  })
})

describe('UserService.deleteSelf — onUserDeleted', () => {
  const secret = ['self', 'delete', 'check'].join('-')

  async function setupSelf(onUserDeleted: (userId: string) => Promise<void>) {
    const repo = new InMemoryUserRepository([
      makeUser({ userId: 'u1', username: 'alice', role: 'user', passwordHash: await hash(secret) }),
    ])
    const sessionStore = { invalidateAllForUser: vi.fn(async () => {}) } as unknown as ISessionStore
    const logger = { ...silentLogger(), error: vi.fn() }
    const service = new UserService(repo, sessionStore, logger, undefined, undefined, undefined, undefined, onUserDeleted)
    return { repo, service, logger }
  }

  it('runs the hook once the user record is gone', async () => {
    let existedDuringHook: boolean | undefined
    const { repo, service } = await setupSelf(async (userId) => {
      existedDuringHook = (await repo.findById(userId)) !== null
    })
    await service.deleteSelf('u1', secret)
    expect(existedDuringHook).toBe(false)
  })

  it('logs a failing hook and still completes the deletion', async () => {
    const { repo, service, logger } = await setupSelf(async () => {
      throw new Error('disk full')
    })
    await expect(service.deleteSelf('u1', secret)).resolves.toBeUndefined()
    expect(await repo.findById('u1')).toBeNull()
    expect(logger.error).toHaveBeenCalledWith('onUserDeleted callback failed', { userId: 'u1', error: 'disk full' })
  })

  it('does not run the hook when the password is wrong', async () => {
    const hook = vi.fn(async () => {})
    const { service } = await setupSelf(hook)
    await expect(service.deleteSelf('u1', 'wrong')).rejects.toThrow()
    expect(hook).not.toHaveBeenCalled()
  })
})
