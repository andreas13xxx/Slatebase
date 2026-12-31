/**
 * The entries of the menu of one WhatsApp message. A new entry is one more item here; a row of reaction
 * emojis would go above the first item (not built yet).
 *
 * @module components/whatsapp/message-menu
 */
import type { ContextMenuItem } from '../ContextMenu'

export type MessageMenuAction = 'reply' | 'import' | 'loadMedia'

export interface MessageMenuState {
  /** Sending is possible (the link is open). */
  canSend: boolean
  /** An import is running. */
  importing: boolean
  /** The medium is only on the phone and can be fetched. */
  mediaLoadable: boolean
  /** A medium fetch of this message is running. */
  loadingMedia: boolean
}

export function messageMenuItems(state: MessageMenuState, label: (action: MessageMenuAction) => string): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { id: 'reply', label: label('reply'), disabled: !state.canSend },
    { id: 'import', label: label('import'), disabled: state.importing },
  ]
  if (state.mediaLoadable) items.push({ id: 'loadMedia', label: label('loadMedia'), disabled: !state.canSend || state.loadingMedia })
  return items
}
