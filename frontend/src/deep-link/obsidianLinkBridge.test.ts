import { describe, it, expect, vi, afterEach } from 'vitest'
import { followObsidianUri, isObsidianUri, onFollowedDeepLink, onFollowedProtocolAction } from './obsidianLinkBridge'
import * as Toast from '../components/ToastNotification'

describe('obsidianLinkBridge', () => {
  const unsubscribe: Array<() => void> = []
  afterEach(() => {
    unsubscribe.splice(0).forEach((u) => u())
    vi.restoreAllMocks()
  })

  it('recognises obsidian:// links only', () => {
    expect(isObsidianUri(' obsidian://open?vault=V ')).toBe(true)
    expect(isObsidianUri('OBSIDIAN://open')).toBe(true)
    expect(isObsidianUri('https://example.com')).toBe(false)
    expect(isObsidianUri('notes/a.md')).toBe(false)
  })

  it('leaves other strings to the caller', () => {
    expect(followObsidianUri('https://example.com')).toBe(false)
  })

  it('hands an open link to the deep-link listener', () => {
    const listener = vi.fn()
    unsubscribe.push(onFollowedDeepLink(listener))
    expect(followObsidianUri('obsidian://open?vault=V&file=a.md')).toBe(true)
    expect(listener).toHaveBeenCalledWith({ vault: 'V', path: 'a.md', anchor: null })
  })

  it('hands another action to the protocol listener', () => {
    const listener = vi.fn()
    unsubscribe.push(onFollowedProtocolAction(listener))
    expect(followObsidianUri('obsidian://adv-uri?vault=V&commandid=graph%3Aopen')).toBe(true)
    expect(listener).toHaveBeenCalledWith({ action: 'adv-uri', params: { vault: 'V', commandid: 'graph:open' } })
  })

  it('tells the user about an unusable link instead of failing silently', () => {
    const toast = vi.spyOn(Toast, 'showToast').mockReturnValue('t')
    expect(followObsidianUri('obsidian://open?vault=V&file=../x.md')).toBe(true)
    expect(toast).toHaveBeenCalledWith('error', expect.any(String))
  })

  it('tells the user when nobody can act on the link', () => {
    const toast = vi.spyOn(Toast, 'showToast').mockReturnValue('t')
    expect(followObsidianUri('obsidian://open?vault=V&file=a.md')).toBe(true)
    expect(toast).toHaveBeenCalledWith('error', expect.any(String))
  })
})
