import type { Paragraph, PhrasingContent } from 'mdast'
import { createSafePipeline } from '../../plugins/markdown-pipeline'
import { matchInlineHtmlPair, inlineHtmlToCssText } from '../../plugins/inline-html'
import type { WikilinkNode, TagNode, HighlightNode } from '../../plugins'

/**
 * Inline Markdown for Live Preview table cells.
 *
 * A table is one replaced widget, so the editor's own inline decorations never
 * reach the cell text. Instead of re-implementing each inline syntax with
 * regexes, the cell text is parsed by the same unified pipeline Reading view
 * uses (`createSafePipeline`: GFM, wikilinks, tags, highlights, ...) and the
 * resulting phrasing nodes are turned into DOM here. A new inline syntax added
 * to the pipeline therefore shows up in table cells without touching this file.
 *
 * Links carry the `cm-lp-link` / `cm-lp-wikilink` classes plus `data-url` /
 * `data-target`, which the editor's existing click, context-menu and hover
 * handlers already act on.
 */

/**
 * Renders `text` (one cell's Markdown) into `container`.
 *
 * Returns `false` without touching `container` when the text is not a single
 * paragraph of inline content (for example a cell starting with `# ` or `- `,
 * which Markdown would read as a block), so the caller can fall back to its
 * plain renderer.
 */
export function renderCellMarkdown(container: HTMLElement, text: string): boolean {
  let paragraph: Paragraph | undefined
  try {
    const children = createSafePipeline(text).children
    if (children.length === 0) return text.trim() === ''
    const [first] = children
    if (children.length !== 1 || first?.type !== 'paragraph') return false
    paragraph = first
  } catch {
    return false
  }

  const fragment = document.createDocumentFragment()
  appendPhrasing(fragment, paragraph.children, text)
  container.appendChild(fragment)
  return true
}

/** The source text a node was parsed from; used for syntax this renderer does not draw (embeds, math, footnotes). */
function sourceOf(node: PhrasingContent, source: string): string {
  const { position } = node as { position?: { start: { offset?: number }; end: { offset?: number } } }
  const start = position?.start.offset
  const end = position?.end.offset
  if (start !== undefined && end !== undefined) return source.slice(start, end)
  return (node as { value?: string }).value ?? ''
}

function element(tag: string, parent: Node, className?: string): HTMLElement {
  const el = document.createElement(tag)
  if (className) el.className = className
  parent.appendChild(el)
  return el
}

function appendPhrasing(parent: Node, nodes: PhrasingContent[], source: string): void {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!
    // An allowlisted inline HTML pair (`<font color>…</font>`) becomes a styled
    // span, the same way inline-decorations.ts draws it outside tables. A tag
    // that is not allowlisted or has no closing tag stays literal text.
    const pair = node.type === 'html' ? matchInlineHtmlPair(nodes, i) : null
    if (pair) {
      const span = element('span', parent)
      const css = inlineHtmlToCssText(pair.tagName, pair.attrs)
      if (css) span.style.cssText = css
      if (pair.tagName === 'abbr' && pair.attrs.title) span.title = pair.attrs.title
      appendPhrasing(span, nodes.slice(i + 1, pair.closeIndex), source)
      i = pair.closeIndex
      continue
    }
    switch (node.type) {
      case 'text':
        parent.appendChild(document.createTextNode(node.value))
        break
      case 'strong':
        appendPhrasing(element('strong', parent), node.children, source)
        break
      case 'emphasis':
        appendPhrasing(element('em', parent), node.children, source)
        break
      case 'delete':
        appendPhrasing(element('del', parent), node.children, source)
        break
      case 'inlineCode':
        element('code', parent, 'cm-lp-inline-code').textContent = node.value
        break
      case 'break':
        element('br', parent)
        break
      case 'link': {
        const link = element('span', parent, 'cm-lp-link')
        link.setAttribute('data-url', node.url)
        appendPhrasing(link, node.children, source)
        break
      }
      default:
        appendObsidianNode(parent, node, source)
    }
  }
}

/** Nodes added by the Obsidian remark plugins; anything unknown falls back to its source text. */
function appendObsidianNode(parent: Node, node: PhrasingContent, source: string): void {
  switch (node.type as string) {
    case 'wikilink': {
      const wikilink = node as unknown as WikilinkNode
      const target = wikilink.target
        + (wikilink.heading ? `#${wikilink.heading}` : '')
        + (wikilink.blockRef ? `#^${wikilink.blockRef}` : '')
      const link = element('span', parent, 'cm-lp-wikilink')
      link.setAttribute('data-target', target)
      link.textContent = wikilink.display
      return
    }
    case 'highlight': {
      const highlight = node as unknown as HighlightNode
      const mark = element('mark', parent, `cm-lp-highlight cm-lp-hl-${highlight.color} cm-highlight`)
      appendPhrasing(mark, highlight.children, source)
      return
    }
    case 'tag': {
      const tag = node as unknown as TagNode
      element('span', parent, 'cm-lp-tag cm-hashtag').textContent = sourceOf(node, source) || `#${tag.tag}`
      return
    }
    default:
      parent.appendChild(document.createTextNode(sourceOf(node, source)))
  }
}
