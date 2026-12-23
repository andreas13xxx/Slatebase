import { describe, it, expect } from 'vitest'
import { isValidTagName, renameTagInContent } from './tag-rename.js'
import { extractTags } from './tag-extractor.js'

describe('isValidTagName', () => {
  it('accepts nested names and refuses empty segments, digits first and spaces', () => {
    expect(isValidTagName('projekt/alpha')).toBe(true)
    expect(isValidTagName('a//b')).toBe(false)
    expect(isValidTagName('a/')).toBe(false)
    expect(isValidTagName('1abc')).toBe(false)
    expect(isValidTagName('a b')).toBe(false)
    expect(isValidTagName('')).toBe(false)
  })
})

describe('renameTagInContent', () => {
  it('renames the tag and the tags nested under it, keeping the nested spelling', () => {
    const result = renameTagInContent('#a and #a/Sub and #ab and #b/a', 'a', 'x/y')
    expect(result?.content).toBe('#x/y and #x/y/Sub and #ab and #b/a')
    expect(result?.count).toBe(2)
  })

  it('compares case-insensitively', () => {
    expect(renameTagInContent('#Rezepte', 'rezepte', 'food')?.content).toBe('#food')
  })

  it('leaves tags in code, comments, links and headings alone', () => {
    const text = '# a heading\n`#a`\n```\n#a\n```\n%% #a %%\n[x](#a)\n[[#a]]\n#a'
    const result = renameTagInContent(text, 'a', 'b')
    expect(result?.content).toBe('# a heading\n`#a`\n```\n#a\n```\n%% #a %%\n[x](#a)\n[[#a]]\n#b')
    expect(result?.count).toBe(1)
  })

  it('returns null when the note has no such tag', () => {
    expect(renameTagInContent('#other text', 'a', 'b')).toBeNull()
  })

  it('rewrites every frontmatter spelling', () => {
    const inline = renameTagInContent('---\ntags: [a, "a/x", other]\n---\nbody', 'a', 'b')
    expect(inline?.content).toBe('---\ntags: [b, "b/x", other]\n---\nbody')
    const plain = renameTagInContent('---\ntags: a, c\n---\n', 'a', 'b')
    expect(plain?.content).toBe('---\ntags: b, c\n---\n')
    const block = renameTagInContent('---\ntags:\n  - a\n  - \'a/y\'\n  - keep\ntitle: a\n---\n', 'a', 'b')
    expect(block?.content).toBe('---\ntags:\n  - b\n  - \'b/y\'\n  - keep\ntitle: a\n---\n')
  })

  it('does not touch other frontmatter keys or a body that looks like frontmatter', () => {
    expect(renameTagInContent('---\naliases: [a]\n---\n', 'a', 'b')).toBeNull()
    expect(renameTagInContent('text\n---\ntags: [a]\n---\n', 'a', 'b')).toBeNull()
  })

  it('works with CRLF line endings', () => {
    const result = renameTagInContent('---\r\ntags: [a]\r\n---\r\n#a\r\n', 'a', 'b')
    expect(result?.content).toBe('---\r\ntags: [b]\r\n---\r\n#b\r\n')
  })

  it('leaves the index seeing exactly the new names', () => {
    const result = renameTagInContent('#a #a/b text #c', 'a', 'z')
    expect(new Set(extractTags(result?.content ?? ''))).toEqual(new Set(['z', 'z/b', 'c']))
  })
})
