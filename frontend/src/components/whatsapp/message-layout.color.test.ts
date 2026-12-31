import { describe, expect, it } from 'vitest'
import { senderColorKey, senderHue } from './message-layout'

describe('senderColorKey', () => {
  it('prefers the display name, so a LID and a number of one person share a colour', () => {
    expect(senderColorKey('1@lid', 'Bob')).toBe('Bob')
    expect(senderHue(senderColorKey('1@lid', 'Bob'))).toBe(senderHue(senderColorKey('49@s.whatsapp.net', 'Bob')))
  })
  it('falls back to the id', () => {
    expect(senderColorKey('1@lid')).toBe('1@lid')
    expect(senderColorKey('1@lid', '')).toBe('1@lid')
  })
})
