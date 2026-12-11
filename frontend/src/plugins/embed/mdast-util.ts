/**
 * mdast-util extension for Obsidian embed syntax.
 *
 * Provides fromMarkdown and toMarkdown handlers that convert between
 * micromark tokens and EmbedNode MDAST nodes.
 *
 * fromMarkdown: Converts embed tokens into EmbedNode with target, heading, blockRef, display, embedType.
 * toMarkdown: Serializes EmbedNode back to `![[target]]`, `![[target#heading]]`, `![[target#^block-id]]`, or `![[target|display]]`.
 *
 * Block references: when the heading text starts with `^`, it's treated
 * as a blockRef (e.g., `![[page#^block-id]]` → blockRef: "block-id").
 * blockRef and heading are mutually exclusive.
 */
import type { Extension as FromMarkdownExtension } from 'mdast-util-from-markdown'
import type { Options as ToMarkdownExtension } from 'mdast-util-to-markdown'
import type { EmbedNode } from '../types'
import { detectEmbedType } from './syntax'

/**
 * Creates a fromMarkdown extension that converts embed tokens to EmbedNode.
 *
 * Handles the following token types from the embed micromark extension:
 * - `embed` (wrapper token)
 * - `embedMarker` (the `![[` and `]]` delimiters)
 * - `embedTarget` (the target text)
 * - `embedHeadingMarker` (the `#` separator)
 * - `embedHeading` (the heading text after `#`)
 * - `embedSeparator` (the `|` separator)
 * - `embedDisplay` (the display/size text after `|`)
 */
export function embedFromMarkdown(): FromMarkdownExtension {
  return {
    enter: {
      embed(token) {
        const node: EmbedNode = {
          type: 'embed',
          target: '',
          heading: null,
          blockRef: null,
          display: null,
          embedType: 'note',
          value: '',
        }
        this.enter(node, token)
      },
    },
    exit: {
      embedTarget(token) {
        const target = this.sliceSerialize(token)
        const current = this.stack[this.stack.length - 1]
        if (current && current.type === 'embed') {
          const node = current as unknown as EmbedNode
          node.target = target
          node.embedType = detectEmbedType(target)
        }
      },
      embedHeading(token) {
        const heading = this.sliceSerialize(token)
        const current = this.stack[this.stack.length - 1]
        if (current && current.type === 'embed') {
          const node = current as unknown as EmbedNode
          // Detect block reference: heading starting with `^`
          if (heading.startsWith('^')) {
            node.blockRef = heading.slice(1)
            node.heading = null
          } else {
            node.heading = heading
            node.blockRef = null
          }
        }
      },
      embedDisplay(token) {
        const display = this.sliceSerialize(token)
        const current = this.stack[this.stack.length - 1]
        if (current && current.type === 'embed') {
          const node = current as unknown as EmbedNode
          node.display = display
          // Inside a GFM table cell the separator is written `\|`, because `|`
          // also ends the cell (Obsidian's convention, as for aliased wikilinks).
          // The tokenizer splits on the `|`, so the backslash ends whatever
          // came before it; it belongs to the separator, not to the name.
          if (node.blockRef?.endsWith('\\')) {
            node.blockRef = node.blockRef.slice(0, -1)
          } else if (node.heading?.endsWith('\\')) {
            node.heading = node.heading.slice(0, -1)
          } else if (node.heading === null && node.blockRef === null && node.target.endsWith('\\')) {
            node.target = node.target.slice(0, -1)
            node.embedType = detectEmbedType(node.target)
          }
        }
      },
      embed(token) {
        const node = this.stack[this.stack.length - 1]
        if (node && node.type === 'embed') {
          const embedNode = node as unknown as EmbedNode
          // Build the value (raw text representation)
          let value = `![[${embedNode.target}`
          if (embedNode.blockRef) {
            value += `#^${embedNode.blockRef}`
          } else if (embedNode.heading) {
            value += `#${embedNode.heading}`
          }
          if (embedNode.display) {
            value += `|${embedNode.display}`
          }
          value += ']]'
          embedNode.value = value
        }
        this.exit(token)
      },
    },
  }
}

/**
 * Creates a toMarkdown extension that serializes EmbedNode back to markdown.
 *
 * Produces:
 * - `![[target]]` when no heading, blockRef, or display is present
 * - `![[target#heading]]` when a heading fragment exists
 * - `![[target#^block-id]]` when a blockRef exists
 * - `![[target|display]]` when a display/size is present
 * - `![[target#heading|display]]` when both heading and display exist
 * - `![[target#^block-id|display]]` when both blockRef and display exist
 */
export function embedToMarkdown(): ToMarkdownExtension {
  return {
    handlers: {
      embed(node: EmbedNode, _parent, state): string {
        let value = `![[${node.target}`
        if (node.blockRef) {
          value += `#^${node.blockRef}`
        } else if (node.heading) {
          value += `#${node.heading}`
        }
        if (node.display) {
          // In a table cell a bare `|` would split the cell when the note is read again.
          value += `${state.stack.includes('tableCell') ? '\\|' : '|'}${node.display}`
        }
        value += ']]'
        return value
      },
    },
  }
}
