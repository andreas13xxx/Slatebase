import { describe, it, expect } from 'vitest'
import { scrubText } from './scrub.js'

describe('scrubText note paths', () => {
  it('hides a note path with spaces in a folder or file name', () => {
    const out = scrubText('ENOENT: Projects/Meeting notes 2024.md missing')
    expect(out).not.toContain('Meeting')
    expect(out).not.toContain('notes')
    expect(out).toContain('<path>')
  })

  it('still hides a simple note name', () => {
    expect(scrubText('open daily.md failed')).toBe('open <path> failed')
  })

  it('leaves text without a note path alone', () => {
    expect(scrubText('Network request failed')).toBe('Network request failed')
  })
})
