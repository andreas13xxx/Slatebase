// Audit 2b regressions: leaving a conversation, notification failures, unread push, unreadable pages.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { ConversationStore } from './conversation-store.js'
import { MessageStore } from './message-store.js'
import { UnreadStore } from './unread-store.js'
import { ChatService } from './chat-service.js'
import type { ILogger } from '../logger/index.js'
import type { IUserRepository, UserRecord } from '../user/index.js'
import type { IEventBus, PublishOptions } from '../realtime/types.js'

const silentLogger: ILogger = { debug() {}, info() {}, warn() {}, error() {} }

function user(userId: string): UserRecord {
  return { userId, username: userId, displayName: userId, suspended: false } as UserRecord
}

const userRepository = {
  async findById(id: string) { return ['alice', 'bob', 'carol'].includes(id) ? user(id) : null },
} as unknown as IUserRepository

describe('chat audit 2b', () => {
  let dir: string
  let conversations: ConversationStore
  let messages: MessageStore
  let unread: UnreadStore
  let service: ChatService
  let published: PublishOptions[]

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-audit-2b-'))
    conversations = new ConversationStore(dir, silentLogger)
    messages = new MessageStore(dir, silentLogger)
    unread = new UnreadStore(dir, silentLogger)
    await conversations.loadIndex()
    await unread.loadIndex()
    service = new ChatService(conversations, messages, unread, userRepository, silentLogger)
    published = []
    service.setEventBus({ publish: (o: PublishOptions) => { published.push(o) } } as unknown as IEventBus)
  })

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('removes a conversation from the list of the user who left it', async () => {
    const conv = await service.createConversation('alice', ['bob', 'carol'])
    await service.leaveConversation('carol', conv.id)

    expect((await service.listConversations('carol')).conversations).toHaveLength(0)
    expect((await service.listConversations('alice')).conversations).toHaveLength(1)
  })

  it('keeps the stored conversation unchanged when the write fails while leaving', async () => {
    const conv = await service.createConversation('alice', ['bob', 'carol'])
    vi.spyOn(conversations, 'update').mockRejectedValueOnce(new Error('disk full'))

    await expect(service.leaveConversation('carol', conv.id)).rejects.toThrow('disk full')

    expect((await conversations.findById(conv.id))?.participants).toContain('carol')
  })

  it('still returns the stored message when the unread counter fails', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    vi.spyOn(unread, 'increment').mockRejectedValue(new Error('locked'))

    const message = await service.sendMessage('alice', conv.id, 'hi')

    expect(message.content).toBe('hi')
    expect((await messages.findByConversation(conv.id, 1, 50)).messages).toHaveLength(1)
  })

  it('still sends chat:message and the other unread counts when one recipient fails', async () => {
    const conv = await service.createConversation('alice', ['bob', 'carol'])
    const real = unread.increment.bind(unread)
    vi.spyOn(unread, 'increment').mockImplementation(async (userId, id) => {
      if (userId === 'bob') throw new Error('locked')
      return real(userId, id)
    })
    published.length = 0

    await service.sendMessage('alice', conv.id, 'hi')

    expect(await unread.getCount('carol', conv.id)).toBe(1)
    expect(published.map((p) => p.type)).toEqual(['chat:unread', 'chat:message'])
  })

  it('pushes the new unread total to the reader when reading clears a badge', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await service.sendMessage('alice', conv.id, 'hi')
    published.length = 0

    await service.getMessages('bob', conv.id)

    expect(published).toEqual([{ type: 'chat:unread', payload: { totalUnread: 0 }, target: { kind: 'user', userId: 'bob' } }])
  })

  it('does not report an unreadable message file as an empty chat', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    // A directory where the file should be: reading it fails with EISDIR, not ENOENT.
    await fs.mkdir(path.join(dir, 'chat', 'messages', `${conv.id}.jsonl`), { recursive: true })

    await expect(messages.findByConversation(conv.id, 1, 50)).rejects.toThrow()
  })
})
