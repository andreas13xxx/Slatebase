import { describe, expect, it } from 'vitest'
import { presenceText } from './presence'

const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? JSON.stringify(params) : ''}`
const NOW = new Date(2027, 0, 1, 14, 0, 0)
const at = (y: number, m: number, d: number, h: number, min: number) => Math.floor(new Date(y, m, d, h, min).getTime() / 1000)

describe('presenceText', () => {
  it('says nothing when nothing is known or the person hides it', () => {
    expect(presenceText(null, t, NOW)).toBe('')
    expect(presenceText({ online: false, lastSeen: null }, t, NOW)).toBe('')
  })

  it('says online', () => {
    expect(presenceText({ online: true, lastSeen: null }, t, NOW)).toBe('whatsapp.presence.online')
  })

  it('names today, yesterday and an older day', () => {
    expect(presenceText({ online: false, lastSeen: at(2027, 0, 1, 12, 48) }, t, NOW)).toMatch(/^whatsapp\.presence\.lastSeenToday\{"time":".*48.*"\}$/)
    expect(presenceText({ online: false, lastSeen: at(2026, 11, 31, 23, 50) }, t, NOW)).toMatch(/^whatsapp\.presence\.lastSeenYesterday/)
    expect(presenceText({ online: false, lastSeen: at(2026, 11, 20, 8, 5) }, t, NOW)).toMatch(/^whatsapp\.presence\.lastSeenOn\{"date":/)
  })
})
