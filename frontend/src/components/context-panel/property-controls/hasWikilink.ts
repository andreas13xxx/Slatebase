import { createWikilinkRegex } from '../../../editor/live-preview/link-decorations'

/** Whether the text holds at least one `[[wikilink]]`. */
export function hasWikilink(text: string): boolean {
  return createWikilinkRegex().test(text)
}
