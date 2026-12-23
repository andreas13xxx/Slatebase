/**
 * Draws a property value, turning every `[[target]]` / `[[target|alias]]` into a clickable link
 * (as Obsidian does in the properties box). Text between links stays plain text.
 */

import { Fragment } from 'react'
import { createWikilinkRegex, resolveWikilinkMatchTarget } from '../../../editor/live-preview/link-decorations'
import { requestPropertyLinkOpen } from '../../../state/propertyLinkBridge'

export function PropertyLinkText({ text }: { text: string }) {
  const regex = createWikilinkRegex()
  const parts: React.ReactNode[] = []
  let last = 0
  for (let match = regex.exec(text); match !== null; match = regex.exec(text)) {
    if (match.index > last) parts.push(<Fragment key={`t${last}`}>{text.slice(last, match.index)}</Fragment>)
    const alias = match[2]
    const target = resolveWikilinkMatchTarget(match[1] ?? '', alias !== undefined).trim()
    parts.push(
      <span
        key={`l${match.index}`}
        role="link"
        tabIndex={0}
        className="property-link"
        data-target={target}
        onClick={(e) => {
          e.stopPropagation()
          requestPropertyLinkOpen({ target })
        }}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          e.stopPropagation()
          requestPropertyLinkOpen({ target })
        }}
      >
        {alias?.trim() || target}
      </span>,
    )
    last = match.index + match[0].length
  }
  if (last < text.length) parts.push(<Fragment key={`t${last}`}>{text.slice(last)}</Fragment>)
  return <>{parts}</>
}
