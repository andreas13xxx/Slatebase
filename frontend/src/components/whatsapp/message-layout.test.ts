import { describe, expect, it } from 'vitest'
import type { WhatsAppMessageInfo } from '../../api'
import { avatarSlot, senderHue } from './message-layout'
import { messageMenuItems } from './message-menu'

const m = (id: string, sender: string, fromMe = false): WhatsAppMessageInfo => ({ id, ts: 1, fromMe, sender, kind: 'text', text: id })

describe('avatarSlot', () => {
  const run = [m('1', 'a'), m('2', 'a'), m('3', 'b'), m('4', 'me', true), m('5', 'a')]
  it('gives the last message of a sender run the avatar and the earlier ones a spacer', () => {
    expect([0, 1, 2, 3, 4].map((i) => avatarSlot(run, i, true))).toEqual(['spacer', 'avatar', 'avatar', 'none', 'avatar'])
  })
  it('gives no slot in a one-to-one chat', () => {
    expect(avatarSlot(run, 1, false)).toBe('none')
  })
})

describe('senderHue', () => {
  it('is stable and within 0-359', () => {
    expect(senderHue('491511@s.whatsapp.net')).toBe(senderHue('491511@s.whatsapp.net'))
    expect(senderHue('x')).toBeGreaterThanOrEqual(0)
    expect(senderHue('491511@s.whatsapp.net')).toBeLessThan(360)
  })
})

describe('messageMenuItems', () => {
  const label = (a: string) => a
  const base = { canSend: true, importing: false, mediaLoadable: false, loadingMedia: false }
  it('lists reply and import, and the medium fetch only when it is possible', () => {
    expect(messageMenuItems(base, label).map((i) => i.id)).toEqual(['reply', 'import', 'deleteMe'])
    expect(messageMenuItems({ ...base, mediaLoadable: true }, label).map((i) => i.id)).toEqual(['reply', 'import', 'loadMedia', 'deleteMe'])
  })
  it('offers delete for everyone only on an own message that is not deleted yet, and only while connected', () => {
    expect(messageMenuItems({ ...base, mine: true }, label).map((i) => i.id)).toEqual(['reply', 'import', 'deleteMe', 'deleteAll'])
    expect(messageMenuItems({ ...base, mine: true, deleted: true }, label).map((i) => i.id)).toEqual(['reply', 'import', 'deleteMe'])
    expect(messageMenuItems({ ...base, canSend: false, mine: true }, label).at(-1)?.disabled).toBe(true)
    expect(messageMenuItems({ ...base, canSend: false }, label).find((i) => i.id === 'deleteMe')?.disabled).toBeUndefined()
  })
  it('disables reply when not connected and import while importing', () => {
    const items = messageMenuItems({ ...base, canSend: false, importing: true }, label)
    expect(items.map((i) => i.disabled)).toEqual([true, true, undefined])
  })
})
