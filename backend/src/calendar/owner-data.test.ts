import { describe, it, expect, vi } from 'vitest'
import { CalendarOwnerData } from './owner-data.js'

describe('CalendarOwnerData', () => {
  it('removes accounts, sign-ins and OAuth apps of a deleted user', async () => {
    const calls: string[] = []
    const accounts = { deleteAllForOwner: vi.fn(async (o: string) => { calls.push(`accounts:${o}`) }) }
    const oauth = { deleteAllForOwner: vi.fn(async (o: string) => { calls.push(`oauth:${o}`) }) }
    const secrets = { deleteAll: vi.fn(async (o: string, m: string) => { calls.push(`secrets:${o}:${m}`) }) }
    await new CalendarOwnerData(accounts as never, oauth as never, secrets as never).onUserDeleted('u1')
    expect(calls).toEqual(['accounts:u1', 'secrets:u1:calendar', 'oauth:u1'])
  })
})
