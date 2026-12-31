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

  it('stays fast on long hostile input (linear, not quadratic)', () => {
    const inputs = ['a/'.repeat(30_000), 'a b/'.repeat(15_000), 'xxxxxxxxxxxxxxxxxxxx/'.repeat(3_000), 'a.md '.repeat(12_000)]
    const start = Date.now()
    for (const input of inputs) scrubText(input)
    expect(Date.now() - start).toBeLessThan(2000)
  })

  it('hides several paths in one text', () => {
    expect(scrubText('a.md and Dir/b c.canvas')).toBe('<path> and <path>')
  })
})
