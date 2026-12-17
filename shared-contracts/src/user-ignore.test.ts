import { describe, expect, it, vi } from 'vitest'
import { createUserIgnoreMatcher } from './user-ignore.js'

describe('createUserIgnoreMatcher', () => {
  it('excludes nothing without filters', () => {
    expect(createUserIgnoreMatcher([])('a.md')).toBe(false)
    expect(createUserIgnoreMatcher(undefined)('a.md')).toBe(false)
    expect(createUserIgnoreMatcher([''])('a.md')).toBe(false)
  })

  it('matches path prefixes from the vault root', () => {
    const ignored = createUserIgnoreMatcher(['Private/', 'drafts/old'])
    expect(ignored('Private/secret.md')).toBe(true)
    expect(ignored('drafts/old/a.md')).toBe(true)
    expect(ignored('notes/Private/secret.md')).toBe(false)
    expect(ignored('public.md')).toBe(false)
  })

  it('matches /regex/ filters anywhere in the path', () => {
    const ignored = createUserIgnoreMatcher(['/\\.draft\\.md$/'])
    expect(ignored('a/b.draft.md')).toBe(true)
    expect(ignored('a/b.md')).toBe(false)
  })

  it('reports an invalid or oversized regex once and ignores nothing for it', () => {
    const onInvalid = vi.fn()
    const ignored = createUserIgnoreMatcher(['/(/', `/${'a'.repeat(600)}/`, 'Keep/'], onInvalid)
    expect(onInvalid).toHaveBeenCalledTimes(2)
    expect(ignored('x.md')).toBe(false)
    expect(ignored('Keep/x.md')).toBe(true)
  })

  it('treats a lone slash as a prefix, not a regex', () => {
    expect(createUserIgnoreMatcher(['/'])('/x')).toBe(true)
  })
})
