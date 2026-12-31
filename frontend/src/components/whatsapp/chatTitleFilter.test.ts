import { describe, expect, it } from 'vitest'
import { matchesFilter } from './chatTitle'

const t = (key: string): string => ({ 'whatsapp.unknownContact': 'Unbekannter Kontakt', 'whatsapp.unknownGroup': 'Unbekannte Gruppe' })[key] ?? key
const unnamed = { id: '4915112345678@s.whatsapp.net', name: '', isGroup: false }

describe('matchesFilter', () => {
  it('finds an unnamed chat by the digits of its number', () => {
    expect(matchesFilter(unnamed, '4915', t)).toBe(true)
    expect(matchesFilter(unnamed, '+49 151', t)).toBe(true)
    expect(matchesFilter(unnamed, '9999', t)).toBe(false)
  })
  it('finds a chat by its title text', () => {
    expect(matchesFilter({ id: 'x@s.whatsapp.net', name: 'Anna', isGroup: false }, 'ann', t)).toBe(true)
    expect(matchesFilter({ id: '123-456@g.us', name: '', isGroup: true }, 'unbekannte', t)).toBe(true)
  })
})
