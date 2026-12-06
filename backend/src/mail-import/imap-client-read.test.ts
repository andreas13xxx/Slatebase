import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ImapClient, structureHasAttachment } from './imap-client.js'
import { ImapConnectionError } from './errors.js'

const connectMock = vi.fn()
const getMailboxLockMock = vi.fn()
const searchMock = vi.fn()
const fetchMock = vi.fn()
const fetchOneMock = vi.fn()
const logoutMock = vi.fn()
const releaseMock = vi.fn()

vi.mock('imapflow', () => ({
  ImapFlow: vi.fn().mockImplementation(function ImapFlowMock() {
    return {
      connect: connectMock,
      getMailboxLock: getMailboxLockMock,
      search: searchMock,
      fetch: fetchMock,
      fetchOne: fetchOneMock,
      logout: logoutMock,
    }
  }),
}))

const ACCOUNT = { host: 'imap.example.invalid', port: 993, secure: true, username: 'user', password: 'pw' }

function rows(items: Array<Record<string, unknown>>) {
  return (async function* () {
    for (const item of items) yield item
  })()
}

describe('ImapClient read access', () => {
  beforeEach(() => {
    connectMock.mockReset().mockResolvedValue(undefined)
    getMailboxLockMock.mockReset().mockResolvedValue({ release: releaseMock })
    searchMock.mockReset().mockResolvedValue([])
    fetchMock.mockReset().mockReturnValue(rows([]))
    fetchOneMock.mockReset()
    logoutMock.mockReset().mockResolvedValue(undefined)
    releaseMock.mockReset()
  })

  it('opens the mailbox read-only and always releases and logs out', async () => {
    await new ImapClient().listMessages(ACCOUNT, 'INBOX', { limit: 10 })
    expect(getMailboxLockMock).toHaveBeenCalledWith('INBOX', { readOnly: true })
    expect(releaseMock).toHaveBeenCalled()
    expect(logoutMock).toHaveBeenCalled()
  })

  it('returns the newest page first and a cursor for the next one', async () => {
    searchMock.mockResolvedValue([1, 2, 3, 4, 5])
    fetchMock.mockReturnValue(rows([
      { uid: 4, envelope: { subject: 'Four', from: [{ name: 'Ann', address: 'ann@example.invalid' }], date: new Date('2026-01-04T10:00:00Z') }, flags: new Set(['\\Seen']), size: 10, bodyStructure: {} },
      { uid: 5, envelope: { subject: 'Five', from: [{ address: 'bob@example.invalid' }] }, flags: new Set(), size: 20, bodyStructure: { childNodes: [{ disposition: 'attachment' }] } },
    ]))

    const page = await new ImapClient().listMessages(ACCOUNT, 'INBOX', { limit: 2 })

    expect(fetchMock.mock.calls[0]?.[0]).toBe('5,4')
    expect(page.messages.map((m) => m.uid)).toEqual([5, 4])
    expect(page.messages[0]).toMatchObject({ subject: 'Five', from: 'bob@example.invalid', seen: false, hasAttachment: true, date: null })
    expect(page.messages[1]).toMatchObject({ from: '"Ann" <ann@example.invalid>', seen: true, hasAttachment: false })
    expect(page.nextBefore).toBe(4)
  })

  it('applies the before cursor and reports the last page', async () => {
    searchMock.mockResolvedValue([1, 2, 3, 4, 5])
    await new ImapClient().listMessages(ACCOUNT, 'INBOX', { limit: 10, before: 3 })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('2,1')
  })

  it('returns an empty page without fetching when nothing matches', async () => {
    const page = await new ImapClient().listMessages(ACCOUNT, 'INBOX', { limit: 10, query: 'zzz' })
    expect(page).toEqual({ messages: [], nextBefore: null })
    expect(searchMock).toHaveBeenCalledWith({ or: [{ subject: 'zzz' }, { from: 'zzz' }] }, { uid: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads a message source without any flag command', async () => {
    fetchOneMock
      .mockResolvedValueOnce({ size: 100 })
      .mockResolvedValueOnce({ source: Buffer.from('raw') })
    const source = await new ImapClient().readMessageSource(ACCOUNT, 'INBOX', 7)
    expect(source.toString()).toBe('raw')
    expect(getMailboxLockMock).toHaveBeenCalledWith('INBOX', { readOnly: true })
  })

  it('refuses an oversized message before pulling its body', async () => {
    fetchOneMock.mockResolvedValueOnce({ size: 26 * 1024 * 1024 })
    await expect(new ImapClient().readMessageSource(ACCOUNT, 'INBOX', 7)).rejects.toThrow(/over the/)
    expect(fetchOneMock).toHaveBeenCalledTimes(1)
  })

  it('maps a failed mailbox open to an ImapConnectionError and still logs out', async () => {
    getMailboxLockMock.mockRejectedValue(Object.assign(new Error('Command failed'), { responseText: 'Mailbox doesn\'t exist' }))
    await expect(new ImapClient().listMessages(ACCOUNT, 'Nope', { limit: 5 })).rejects.toThrow(ImapConnectionError)
    expect(logoutMock).toHaveBeenCalled()
  })
})

describe('structureHasAttachment', () => {
  it('finds a nested attachment and ignores inline parts', () => {
    expect(structureHasAttachment({ childNodes: [{ disposition: 'inline' }, { childNodes: [{ disposition: 'Attachment' }] }] })).toBe(true)
    expect(structureHasAttachment({ childNodes: [{ disposition: 'inline' }] })).toBe(false)
    expect(structureHasAttachment(undefined)).toBe(false)
  })
})

describe('ImapClient sign-in', () => {
  beforeEach(() => {
    connectMock.mockReset().mockResolvedValue(undefined)
    getMailboxLockMock.mockReset().mockResolvedValue({ release: releaseMock })
    searchMock.mockReset().mockResolvedValue([])
    logoutMock.mockReset().mockResolvedValue(undefined)
  })

  it('uses XOAUTH2 with an access token and a password otherwise', async () => {
    const { ImapFlow } = await import('imapflow')
    const ctor = vi.mocked(ImapFlow)
    ctor.mockClear()
    const client = new ImapClient()
    await client.listMessages({ host: 'h', port: 993, secure: true, username: 'me@x.invalid', accessToken: 'AT' }, 'INBOX', { limit: 1 })
    expect(ctor.mock.calls[0]?.[0]).toMatchObject({ auth: { user: 'me@x.invalid', accessToken: 'AT' } })
    expect(JSON.stringify(ctor.mock.calls[0]?.[0])).not.toContain('"pass"')
    await client.listMessages(ACCOUNT, 'INBOX', { limit: 1 })
    expect(ctor.mock.calls[1]?.[0]).toMatchObject({ auth: { user: 'user', pass: 'pw' } })
  })
})
