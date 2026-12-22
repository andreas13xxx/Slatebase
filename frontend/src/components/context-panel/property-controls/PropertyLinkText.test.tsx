import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { PropertyLinkText } from './PropertyLinkText'
import { hasWikilink } from './hasWikilink'
import { TextPropertyControl } from './TextPropertyControl'
import { ListPropertyControl } from './ListPropertyControl'
import { onPropertyLinkOpen } from '../../../state/propertyLinkBridge'

describe('hasWikilink', () => {
  it('detects links and ignores plain text', () => {
    expect(hasWikilink('[[HOME|home]]')).toBe(true)
    expect(hasWikilink('no link [here]')).toBe(false)
  })
})

describe('PropertyLinkText', () => {
  let off: (() => void) | undefined
  afterEach(() => off?.())

  it('shows the alias, keeps surrounding text and announces the target on click', () => {
    const seen = vi.fn()
    off = onPropertyLinkOpen(seen)
    render(<PropertyLinkText text="see [[HOME|home]] now" />)
    fireEvent.click(screen.getByRole('link', { name: 'home' }))
    expect(seen).toHaveBeenCalledWith({ target: 'HOME' })
    expect(document.body.textContent).toBe('see home now')
  })

  it('shows the target when there is no alias', () => {
    render(<PropertyLinkText text="[[Project Alpha]]" />)
    expect(screen.getByRole('link', { name: 'Project Alpha' })).toBeTruthy()
  })
})

describe('controls with links', () => {
  it('text control draws a link instead of a button', () => {
    render(<TextPropertyControl value="[[HOME|home]]" onChange={() => {}} />)
    expect(screen.getByRole('link', { name: 'home' })).toBeTruthy()
  })

  it('list chips draw links', () => {
    render(<ListPropertyControl value={['[[A]]', '[[B|bee]]']} onChange={() => {}} />)
    expect(screen.getByRole('link', { name: 'A' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'bee' })).toBeTruthy()
  })
})
