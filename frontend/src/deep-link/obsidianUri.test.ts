import { describe, it, expect } from 'vitest'
import { obsidianUriToAppPath, parseObsidianUri } from './obsidianUri'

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
    expect(obsidianUriToAppPath('obsidian://open?vault=V&path=%2Fetc%2Fx')).toBeNull() // file-system path
    expect(obsidianUriToAppPath('obsidian:///abs/path.md')).toBeNull()
    expect(obsidianUriToAppPath('obsidian://vault')).toBeNull()
    expect(obsidianUriToAppPath('obsidian://vault/V/a%2F..%2Fx.md')).toBeNull()
    expect(obsidianUriToAppPath('not a url')).toBeNull()
  })
})

describe('obsidianUriToAppPath: Obsidian forms', () => {
  it('adds .md to a note name without extension, keeping the anchor', () => {
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=Projects%2FPlan')).toBe('/open?vault=V&file=Projects%2FPlan.md')
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=Plan%23Goals')).toBe('/open?vault=V&file=Plan.md%23Goals')
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=img.png')).toBe('/open?vault=V&file=img.png')
  })

  it('treats a dot inside a note name as part of the name, not as an extension', () => {
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=v1.2%20release')).toBe('/open?vault=V&file=v1.2+release.md')
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=Meeting%201.5%20notes')).toBe('/open?vault=V&file=Meeting+1.5+notes.md')
    expect(obsidianUriToAppPath('obsidian://open?vault=V&file=a.canvas')).toBe('/open?vault=V&file=a.canvas')
  })

  it('keeps the heading anchor and paneType of the shorthand', () => {
    expect(obsidianUriToAppPath('obsidian://vault/V/Note%23Heading')).toBe('/open?vault=V&file=Note.md%23Heading')
    expect(obsidianUriToAppPath('obsidian://vault/V/Note#Heading')).toBe('/open?vault=V&file=Note.md%23Heading')
    const route = parseObsidianUri('obsidian://vault/V/Note?paneType=split')
    expect(route?.kind === 'open' && route.target.pane).toBe('split')
  })

  it('maps the shorthand obsidian://vault/<name>/<file>', () => {
    expect(obsidianUriToAppPath('obsidian://vault/my%20vault/folder/my%20note')).toBe('/open?vault=my+vault&file=folder%2Fmy+note.md')
    expect(obsidianUriToAppPath('obsidian://vault/V')).toBe('/open?vault=V')
  })

  it('carries paneType=split into the target', () => {
    const route = parseObsidianUri('obsidian://open?vault=V&file=a.md&paneType=split')
    expect(route?.kind === 'open' && route.target.pane).toBe('split')
    const tab = parseObsidianUri('obsidian://open?vault=V&file=a.md&paneType=tab')
    expect(tab?.kind === 'open' && tab.target.pane).toBeUndefined()
  })

  it('returns an action route for the built-in actions', () => {
    const route = parseObsidianUri('obsidian://daily?vault=V&content=hi')
    expect(route).toMatchObject({ kind: 'action', request: { action: 'daily', params: { vault: 'V', content: 'hi' } } })
  })
})

