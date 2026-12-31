/**
 * Helpers for the emoji reactions of WhatsApp messages: the quick emojis, the chips (reactions grouped by
 * emoji) and the names behind them.
 *
 * @module components/whatsapp/reactions
 */
import type { WhatsAppReactionInfo } from '../../api'

/** The emojis of the quick bar in the message menu. */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const

/** An emoji without its variation selector (U+FE0F): the phone sends ❤ with and without it, and both are one reaction. */
export const baseEmoji = (emoji: string): string => emoji.replace(/\uFE0F/g, '')

/** The sender id of the user's own reaction. */
export const OWN_SENDER = 'me'

export interface ReactionChip {
  emoji: string
  count: number
  /** The user's own reaction is among them. */
  mine: boolean
  senders: string[]
}

/** The reactions grouped by emoji, the most used first (ties: the one that came first). */
export function groupReactions(reactions: readonly WhatsAppReactionInfo[] | undefined): ReactionChip[] {
  const chips = new Map<string, ReactionChip>()
  for (const r of [...(reactions ?? [])].sort((a, b) => a.ts - b.ts)) {
    const key = baseEmoji(r.emoji)
    const chip = chips.get(key) ?? { emoji: r.emoji, count: 0, mine: false, senders: [] }
    chip.count++
    chip.mine ||= r.sender === OWN_SENDER
    chip.senders.push(r.sender)
    chips.set(key, chip)
  }
  return [...chips.values()].sort((a, b) => b.count - a.count)
}

/** The emoji the user reacted with, or `undefined`. */
export function ownReaction(reactions: readonly WhatsAppReactionInfo[] | undefined): string | undefined {
  return reactions?.find((r) => r.sender === OWN_SENDER)?.emoji
}

/** The reactions after the user's own was set (empty `emoji` removes it). */
export function withOwnReaction(reactions: readonly WhatsAppReactionInfo[] | undefined, emoji: string, ts: number): WhatsAppReactionInfo[] | undefined {
  const rest = (reactions ?? []).filter((r) => r.sender !== OWN_SENDER)
  const next = emoji === '' ? rest : [...rest, { sender: OWN_SENDER, emoji, ts }]
  return next.length > 0 ? next : undefined
}
