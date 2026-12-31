import { describe, expect, it } from 'vitest'
import { chatTitleOf, formatPhone } from './chatTitle'

const t = (key: string): string => ({ 'whatsapp.unknownContact': 'Unbekannter Kontakt', 'whatsapp.unknownGroup': 'Unbekannte Gruppe' })[key] ?? key
const chat = (id: string, name = '', isGroup = false) => ({ id, name, isGroup })

describe('chatTitleOf', () => {
  it('prefers the name', () => {
    expect(chatTitleOf(chat('4915112345678@s.whatsapp.net', 'Anna'), t)).toBe('Anna')
  })
  it('formats a number without a name', () => {
    expect(chatTitleOf(chat('4915112345678@s.whatsapp.net'), t)).toBe('+49 151 12345678')
  })
  it('shows a short placeholder for a bare LID instead of the long number', () => {
    expect(chatTitleOf(chat('99887766554433@lid'), t)).toBe('Unbekannter Kontakt')
  })
  it('shows a placeholder for a group without a subject', () => {
    expect(chatTitleOf(chat('123-456@g.us', '', true), t)).toBe('Unbekannte Gruppe')
  })
  it('formatPhone rejects non-numbers', () => {
    expect(formatPhone('abc')).toBeNull()
  })
})
