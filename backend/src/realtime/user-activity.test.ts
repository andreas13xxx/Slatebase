import { describe, it, expect } from 'vitest'
import { createUserActivityCheck } from './user-activity.js'
import type { UserRecord } from '../user/index.js'

const record = (suspended: boolean): UserRecord => ({ userId: 'u', suspended }) as UserRecord

describe('createUserActivityCheck', () => {
  it('accepts an active user and rejects a suspended one', async () => {
    const missing = async () => true
    expect(await createUserActivityCheck({ findById: async () => record(false) }, missing)('u')).toBe(true)
    expect(await createUserActivityCheck({ findById: async () => record(true) }, missing)('u')).toBe(false)
  })

  it('rejects a user whose file is provably gone', async () => {
    const check = createUserActivityCheck({ findById: async () => null }, async () => true)
    expect(await check('u')).toBe(false)
  })

  it('keeps a user active when the read returned null but the file is still there (read error)', async () => {
    const check = createUserActivityCheck({ findById: async () => null }, async () => false)
    expect(await check('u')).toBe(true)
  })
})
