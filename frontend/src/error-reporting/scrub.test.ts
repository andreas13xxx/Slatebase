import { describe, expect, it } from 'vitest'
import { scrubText, scrubUrl, truncate } from './scrub'

describe('scrubText', () => {
  it('removes bearer tokens and secret pairs', () => {
    expect(scrubText('Authorization: Bearer abc.def-123')).not.toContain('abc.def')
    expect(scrubText('failed password=hunter2 now')).toBe('failed password=<redacted> now')
    expect(scrubText('{"token":"xyz"}')).not.toContain('xyz')
  })

  it('removes e-mail addresses and long hex strings', () => {
    expect(scrubText('mail a.b@example.org failed')).toBe('mail <email> failed')
    expect(scrubText(`id ${'a1'.repeat(40)}`)).toBe('id <hex>')
  })

  it('cuts URL queries and hides note names', () => {
    expect(scrubText('GET https://h.example/api/v1/vaults/x/files?path=Secret%20Plan.md failed')).toBe(
      'GET /api/v1/vaults/x/files failed',
    )
    expect(scrubText('/api/v1/search?q=my+secret fails')).toBe('/api/v1/search fails')
    expect(scrubText('Cannot open Projekte/Geheim.md')).toBe('Cannot open <path>')
  })

  it('keeps ordinary text unchanged', () => {
    expect(scrubText('Cannot read properties of undefined')).toBe('Cannot read properties of undefined')
  })
})

describe('scrubUrl', () => {
  it('drops origin, query and fragment', () => {
    expect(scrubUrl('https://h.example/open?vault=1&file=a.md#h')).toBe('/open')
    expect(scrubUrl('/x/y?z=1')).toBe('/x/y')
  })
})

describe('truncate', () => {
  it('marks a cut', () => {
    expect(truncate('abcdef', 3)).toBe('abc…')
    expect(truncate('abc', 3)).toBe('abc')
  })
})
