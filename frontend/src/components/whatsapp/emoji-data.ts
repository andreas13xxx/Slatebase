/** The emojis offered in the WhatsApp message box, in groups (a short list, not the whole standard). */
export const WHATSAPP_EMOJIS: ReadonlyArray<{ key: 'smileys' | 'gestures' | 'hearts' | 'things'; items: readonly string[] }> = [
  { key: 'smileys', items: ['😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😋', '😜', '🤪', '🤔', '🤨', '😐', '😴', '😎', '🥳', '😢', '😭', '😤', '😡', '😱', '🥺', '🙄'] },
  { key: 'gestures', items: ['👍', '👎', '👌', '✌️', '🤞', '🤝', '🙏', '👏', '🙌', '💪', '👋', '🤷', '🤦', '🙈', '🙉', '🙊'] },
  { key: 'hearts', items: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '💔', '💕', '💖', '💯', '🔥', '✨', '⭐', '🎉'] },
  { key: 'things', items: ['☀️', '🌧️', '🌈', '🍕', '🍔', '🍻', '☕', '🎂', '🎁', '🎶', '📷', '📎', '📍', '✅', '❌', '❓'] },
]
