/**
 * The entries of the menu of one WhatsApp message. A new entry is one more item here; a row of reaction
 * emojis would go above the first item (not built yet).
 *
 * @module components/whatsapp/message-menu
 */
import type { ContextMenuItem } from '../ContextMenu'

export type MessageMenuAction = 'reply' | 'import' | 'loadMedia' | 'deleteMe' | 'deleteAll'

export interface MessageMenuState {
  /** Sending is possible (the link is open). */
  canSend: boolean
  /** An import is running. */
  importing: boolean
  /** The medium is only on the phone and can be fetched. */
  mediaLoadable: boolean
  /** A medium fetch of this message is running. */
  loadingMedia: boolean
  /** The message is the user's own (only those can be deleted for everyone). */
  mine?: boolean | undefined
  /** The message was deleted for everyone already. */
  deleted?: boolean | undefined
}

export function messageMenuItems(state: MessageMenuState, label: (action: MessageMenuAction) => string): ContextMenuItem[] {
  const items: ContextMenuItem[] = [
    { id: 'reply', label: label('reply'), disabled: !state.canSend },
    { id: 'import', label: label('import'), disabled: state.importing },
  ]
  if (state.mediaLoadable) items.push({ id: 'loadMedia', label: label('loadMedia'), disabled: !state.canSend || state.loadingMedia })
  items.push({ id: 'deleteMe', label: label('deleteMe'), separator: false })
  if (state.mine === true && state.deleted !== true) items.push({ id: 'deleteAll', label: label('deleteAll'), disabled: !state.canSend })
  return items
}
