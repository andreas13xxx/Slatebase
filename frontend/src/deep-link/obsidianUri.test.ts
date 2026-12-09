import { describe, it, expect } from 'vitest'
import { obsidianUriToAppPath } from './obsidianUri'

describe('obsidianUriToAppPath', () => {
  it('maps obsidian://open to the deep link route', () => {
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=a.md')).toBe('/open?vault=V&file=a.md')
  })

  it('treats the open action case-insensitively', () => {
    expect(obsidianUriToAppPath('obsidian://Open?vault=V&file=a.md')).toBe('/open?vault=V&file=a.md')
  })

  it('maps other actions to the protocol-action route', () => {
    expect(obsidianUriToAppPath('obsidian://my-plugin?x=1')).toBe('/obsidian?action=my-plugin&x=1')
    expect(obsidianUriToAppPath('obsidian://search')).toBe('/obsidian?action=search')
  })

  it('does not let the query override the action', () => {
    expect(obsidianUriToAppPath('obsidian://a?action=evil&x=1')).toBe('/obsidian?action=a&x=1')
  })

  it('refuses unusable links', () => {
    expect(obsidianUriToAppPath('https://example.com')).toBeNull()
    expect(obsidianUriToAppPath('obsidian://open')).toBeNull() // no vault
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=../x.md')).toBeNull()
    expect(obsidianUriToAppPath('obsidian://vault/V/a.md')).toBeNull()
    expect(obsidianUriToAppPath('not a url')).toBeNull()
  })
})
