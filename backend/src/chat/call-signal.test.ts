// Call signal relay — who may signal whom, and what is (not) stored.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

import { ConversationStore } from './conversation-store.js'
import { MessageStore } from './message-store.js'
import { UnreadStore } from './unread-store.js'
import { ChatService } from './chat-service.js'
import {
  ConversationArchivedError,
  ConversationNotFoundError,
  ConversationValidationError,
  NotParticipantError,
} from './errors.js'
import type { ILogger } from '../logger/index.js'
import type { IUserRepository, UserRecord } from '../user/index.js'
import type { IEventBus, PublishOptions } from '../realtime/types.js'
import type { CallSignal } from './types.js'

const silentLogger: ILogger = { debug() {}, info() {}, warn() {}, error() {} }

function makeUser(userId: string, name: string): UserRecord {
  const now = new Date().toISOString()
  return {
    userId,
    username: name,
    passwordHash: 'hash',
    role: 'user',
    displayName: name,
    email: `${name}@example.com`,
    avatarUrl: '',
    avatarType: 'initials',
    avatarColor: '',
    avatarData: '',
    avatarDicebear: '',
    preferredLanguage: 'de',
    colorScheme: 'system',
    suspended: false,
    mustChangePassword: false,
    createdAt: now,
    updatedAt: now,
  }
}

const users = new Map<string, UserRecord>([
  ['alice', makeUser('alice', 'Alice')],
  ['bob', makeUser('bob', 'Bob')],
  ['carol', makeUser('carol', 'Carol')],
])

function createMockUserRepository(): IUserRepository {
  return {
    async findById(userId: string) {
      return users.get(userId) ?? null
    },
    async findByUsername() {
      return null
    },
    async searchByUsernamePrefix() {
      return []
    },
    async findAll() {
      return { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 }
    },
    async save() {},
    async delete() {},
    async count() {
      return users.size
    },
    async countByRole() {
      return 0
    },
  }
}

const CALL_ID = 'a'.repeat(32)

describe('ChatService.sendCallSignal', () => {
  let tempDir: string
  let service: ChatService
  let conversationStore: ConversationStore
  let published: PublishOptions[]

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'slatebase-call-signal-'))
    conversationStore = new ConversationStore(tempDir, silentLogger)
    const messageStore = new MessageStore(tempDir, silentLogger)
    const unreadStore = new UnreadStore(tempDir, silentLogger)
    await conversationStore.loadIndex()
    await unreadStore.loadIndex()
    service = new ChatService(conversationStore, messageStore, unreadStore, createMockUserRepository(), silentLogger)
    published = []
    const bus = { publish: (o: PublishOptions) => { published.push(o) } } as unknown as IEventBus
    service.setEventBus(bus)
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  function signal(overrides: Partial<CallSignal> = {}): CallSignal {
    return { kind: 'invite', callId: CALL_ID, to: 'bob', ...overrides }
  }

  it('relays an invite only to the named participant, naming the sender', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await service.sendCallSignal('alice', conv.id, signal())

    expect(published).toHaveLength(1)
    const event = published[0]
    expect(event?.type).toBe('call:signal')
    expect(event?.target).toEqual({ kind: 'user', userId: 'bob' })
    expect(event?.payload).toMatchObject({
      conversationId: conv.id,
      callId: CALL_ID,
      kind: 'invite',
      from: 'alice',
      fromName: 'Alice',
    })
    expect(event?.payload).not.toHaveProperty('data')
  })

  it('passes the session data of an offer through', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await service.sendCallSignal('alice', conv.id, signal({ kind: 'offer', data: '{"sdp":"x"}' }))
    expect(published[0]?.payload).toMatchObject({ kind: 'offer', data: '{"sdp":"x"}' })
  })

  it('rejects an offer or answer without session data', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await expect(service.sendCallSignal('alice', conv.id, signal({ kind: 'offer' }))).rejects.toBeInstanceOf(ConversationValidationError)
    await expect(service.sendCallSignal('alice', conv.id, signal({ kind: 'answer' }))).rejects.toBeInstanceOf(ConversationValidationError)
    expect(published).toHaveLength(0)
  })

  it('refuses a sender who is not in the conversation', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await expect(service.sendCallSignal('carol', conv.id, signal({ to: 'bob' }))).rejects.toBeInstanceOf(NotParticipantError)
    expect(published).toHaveLength(0)
  })

  it('refuses a recipient outside the conversation and a call to oneself', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await expect(service.sendCallSignal('alice', conv.id, signal({ to: 'carol' }))).rejects.toBeInstanceOf(ConversationValidationError)
    await expect(service.sendCallSignal('alice', conv.id, signal({ to: 'alice' }))).rejects.toBeInstanceOf(ConversationValidationError)
    expect(published).toHaveLength(0)
  })

  it('refuses a group conversation', async () => {
    const conv = await service.createConversation('alice', ['bob', 'carol'])
    await expect(service.sendCallSignal('alice', conv.id, signal())).rejects.toBeInstanceOf(ConversationValidationError)
  })

  it('refuses an unknown conversation', async () => {
    await expect(service.sendCallSignal('alice', 'f'.repeat(24), signal())).rejects.toBeInstanceOf(ConversationNotFoundError)
  })

  it('refuses an archived conversation', async () => {
    const conv = await service.createConversation('alice', ['bob'])
    await service.leaveConversation('bob', conv.id)
    await expect(service.sendCallSignal('alice', conv.id, signal({ to: 'bob' }))).rejects.toBeInstanceOf(ConversationArchivedError)
  })
})
