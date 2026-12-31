import { describe, expect, it } from 'vitest'
import { groupReactions, ownReaction, withOwnReaction } from './reactions'

const r = (sender: string, emoji: string, ts: number) => ({ sender, emoji, ts })

describe('reactions helpers', () => {
  it('groups by emoji, the most used first, and marks the own one', () => {
    const chips = groupReactions([r('a', '👍', 1), r('me', '❤️', 2), r('b', '❤️', 3), r('c', '😂', 4)])
    expect(chips.map((c) => [c.emoji, c.count, c.mine])).toEqual([['❤️', 2, true], ['👍', 1, false], ['😂', 1, false]])
    expect(chips[0]?.senders).toEqual(['me', 'b'])
    expect(groupReactions(undefined)).toEqual([])
  })

  it('finds, sets, replaces and removes the own reaction', () => {
    const start = [r('a', '👍', 1)]
    expect(ownReaction(start)).toBeUndefined()
    const set = withOwnReaction(start, '🙏', 5)
    expect(ownReaction(set)).toBe('🙏')
    expect(ownReaction(withOwnReaction(set, '😮', 6))).toBe('😮')
    expect(withOwnReaction(set, '', 7)).toEqual(start)
    expect(withOwnReaction(undefined, '', 7)).toBeUndefined()
  })
})
