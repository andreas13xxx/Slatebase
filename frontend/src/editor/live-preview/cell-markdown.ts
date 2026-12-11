import type { Paragraph, PhrasingContent } from 'mdast'
import { createSafePipeline } from '../../plugins/markdown-pipeline'
import { matchInlineHtmlPair, inlineHtmlToCssText } from '../../plugins/inline-html'
import { resolveWikilinkTarget } from '../../plugins/link-resolver'
import type { WikilinkNode, TagNode, HighlightNode, EmbedNode } from '../../plugins'
import type { DirectoryTree } from '../../types'
import { applyEmbedImageSize, createInlineMathElement, markdownImageSrc, vaultRawFileUrl } from './inline-media'

/**
 * Inline Markdown for Live Preview table cells.
 *
 * A table is one replaced widget, so the editor's own inline decorations never
 * reach the cell text. Instead of re-implementing each inline syntax with
 * regexes, the cell text is parsed by the same unified pipeline Reading view
 * uses (`createSafePipeline`: GFM, wikilinks, tags, highlights, math, embeds, ...)
 * and the resulting phrasing nodes are turned into DOM here.
 *
 * Links carry the `cm-lp-link` / `cm-lp-wikilink` classes plus `data-url` /
 * `data-target`, which the editor's existing click, context-menu and hover
 * handlers already act on.
 */

/** What a cell needs from its document beyond its own text. */
export interface CellRenderContext {
  /** Vault the note belongs to; images are served from it. */
  vaultId: string
  /** Resolves bare-name image embeds (`![[pic.png]]`) to their path. */
  directoryTree: DirectoryTree | null
  /** Labels of the footnote definitions in the document (`[^label]:`). */
  footnoteLabels: ReadonlySet<string>
}

/**
 * Renders `text` (one cell's Markdown) into `container`.
 *
 * Returns `false` without touching `container` when the text is not a single
 * paragraph of inline content (for example a cell starting with `# ` or `- `,
 * which Markdown would read as a block), so the caller can fall back to its
 * plain renderer. Without a `context`, images and footnotes stay source text.
 */
export function renderCellMarkdown(container: HTMLElement, text: string, context?: CellRenderContext): boolean {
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
  appendPhrasing(fragment, paragraph.children, { source: text, context })
  container.appendChild(fragment)
  return true
}

interface RenderState {
  /** The cell's text; node positions point into it. */
  source: string
  context: CellRenderContext | undefined
}

/** The source text a node was parsed from; used for syntax this renderer does not draw. */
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

const BR_TAG_RE = /^<br\s*\/?>$/i

function appendPhrasing(parent: Node, nodes: PhrasingContent[], state: RenderState): void {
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
      appendPhrasing(span, nodes.slice(i + 1, pair.closeIndex), state)
      i = pair.closeIndex
      continue
    }
    switch (node.type) {
      case 'text':
        appendText(parent, node.value, state)
        break
      case 'strong':
        appendPhrasing(element('strong', parent), node.children, state)
        break
      case 'emphasis':
        appendPhrasing(element('em', parent), node.children, state)
        break
      case 'delete':
        appendPhrasing(element('del', parent), node.children, state)
        break
      case 'inlineCode':
        element('code', parent, 'cm-lp-inline-code').textContent = node.value
        break
      case 'break':
        element('br', parent)
        break
      case 'html':
        // `<br>` is a void tag with nothing to pair; the usual way to break a line in a cell.
        if (BR_TAG_RE.test(node.value.trim())) element('br', parent)
        else parent.appendChild(document.createTextNode(node.value))
        break
      case 'link': {
        const link = element('span', parent, 'cm-lp-link')
        link.setAttribute('data-url', node.url)
        appendPhrasing(link, node.children, state)
        break
      }
      case 'image':
        if (state.context) {
          const img = element('img', parent, 'cm-lp-image') as HTMLImageElement
          img.src = markdownImageSrc(state.context.vaultId, node.url)
          img.alt = node.alt ?? ''
          img.loading = 'lazy'
        } else {
          parent.appendChild(document.createTextNode(sourceOf(node, state.source)))
        }
        break
      default:
        appendObsidianNode(parent, node, state)
    }
  }
}

/**
 * Plain text, with `[^label]` raised as a footnote reference when the document
 * defines that label. A cell is parsed on its own, without the definitions, so
 * GFM leaves such a reference as text; it is found here instead, the same way
 * inline-decorations.ts finds it outside tables.
 */
function appendText(parent: Node, value: string, state: RenderState): void {
  const labels = state.context?.footnoteLabels
  if (!labels || labels.size === 0) {
    parent.appendChild(document.createTextNode(value))
    return
  }
  const refRegex = /\[\^([^\]\s]+)\]/g
  let last = 0
  let match: RegExpExecArray | null
  while ((match = refRegex.exec(value)) !== null) {
    const label = match[1]!
    if (!labels.has(label)) continue
    if (match.index > last) parent.appendChild(document.createTextNode(value.slice(last, match.index)))
    element('span', parent, 'cm-lp-footnote-ref').textContent = label
    last = match.index + match[0].length
  }
  if (last < value.length) parent.appendChild(document.createTextNode(value.slice(last)))
}

/** Nodes added by the Obsidian remark plugins; anything unknown falls back to its source text. */
function appendObsidianNode(parent: Node, node: PhrasingContent, state: RenderState): void {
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
      appendPhrasing(mark, highlight.children, state)
      return
    }
    case 'tag': {
      const tag = node as unknown as TagNode
      element('span', parent, 'cm-lp-tag cm-hashtag').textContent = sourceOf(node, state.source) || `#${tag.tag}`
      return
    }
    case 'mathInline':
      parent.appendChild(createInlineMathElement((node as unknown as { value: string }).value))
      return
    case 'embed': {
      // Only images are drawn in a cell; a note, PDF or media embed is too large
      // for one and keeps its `![[…]]` source text.
      const embed = node as unknown as EmbedNode
      if (embed.embedType === 'image' && state.context) {
        const { vaultId, directoryTree } = state.context
        const img = element('img', parent, 'cm-lp-embed-img') as HTMLImageElement
        img.src = vaultRawFileUrl(vaultId, resolveWikilinkTarget(embed.target, directoryTree) ?? embed.target)
        img.alt = embed.target
        img.loading = 'lazy'
        applyEmbedImageSize(img, embed.display)
        return
      }
      parent.appendChild(document.createTextNode(sourceOf(node, state.source)))
      return
    }
    default:
      parent.appendChild(document.createTextNode(sourceOf(node, state.source)))
  }
}
