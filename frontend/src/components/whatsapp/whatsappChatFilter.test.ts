import { beforeEach, describe, expect, it } from 'vitest'
import type { WhatsAppChatInfo } from '../../api'
import { filterWhatsAppChats, loadWhatsAppChatFilter, saveWhatsAppChatFilter, WHATSAPP_FILTER_STORAGE_KEY } from './whatsappChatFilter'

const chat = (id: string, extra: Partial<WhatsAppChatInfo>): WhatsAppChatInfo => ({
  id, name: id, isGroup: false, lastTs: 1, count: 1, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false, ...extra,
})
const CHATS = [
  chat('Anna', { unread: 2 }),
  chat('Familie', { isGroup: true, pinned: true }),
  chat('Bernd', { pinned: true }),
  chat('Lauf-Gruppe', { isGroup: true, unread: 1 }),
]
const title = (c: WhatsAppChatInfo) => c.name
const names = (f: Parameters<typeof filterWhatsAppChats>[1], s = '') => filterWhatsAppChats(CHATS, f, s, title).map((c) => c.id)

describe('filterWhatsAppChats', () => {
  it('filters by chip', () => {
    expect(names('all')).toHaveLength(4)
    expect(names('unread')).toEqual(['Anna', 'Lauf-Gruppe'])
    expect(names('favorites')).toEqual(['Familie', 'Bernd'])
    expect(names('groups')).toEqual(['Familie', 'Lauf-Gruppe'])
    expect(names('direct')).toEqual(['Anna', 'Bernd'])
  })
  it('combines the chip with the search text, ignoring case and spaces around it', () => {
    expect(names('unread', ' LAUF ')).toEqual(['Lauf-Gruppe'])
    expect(names('favorites', 'anna')).toEqual([])
  })
})

describe('remembered filter', () => {
  beforeEach(() => { localStorage.clear() })
  it('defaults to all and ignores junk', () => {
    expect(loadWhatsAppChatFilter()).toBe('all')
    localStorage.setItem(WHATSAPP_FILTER_STORAGE_KEY, 'nonsense')
    expect(loadWhatsAppChatFilter()).toBe('all')
  })
  it('stores the choice', () => {
    saveWhatsAppChatFilter('groups')
    expect(loadWhatsAppChatFilter()).toBe('groups')
  })
})
