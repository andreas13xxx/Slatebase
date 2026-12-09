import { unified } from 'unified'
import type { Plugin } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import type { Root } from 'mdast'
import { warnOnce } from './compat/log'
import { remarkWikilink, remarkEmbed, remarkCallout, remarkTag, remarkBreaks, remarkBlockRef, remarkPreserveTableCodeEscapes, remarkMath, remarkFootnotes, remarkHighlight } from './index'

/**
 * The Markdown → MDAST pipeline of Reading view, shared with the Live Preview
 * table cells (`editor/live-preview/cell-markdown.ts`) so both read the same
 * syntax.
 */

/**
 * Obsidian remark plugins in the required pipeline order.
 * Order: Wikilink → Embed → Callout → Tag → BlockRef → Breaks
 * Validates: Requirement 11.5
 */
const OBSIDIAN_PLUGINS: Array<Plugin<[], Root>> = [
  remarkWikilink,
  remarkEmbed,
  remarkCallout,
  remarkTag,
  remarkBlockRef,
  remarkBreaks,
  remarkMath,
  remarkHighlight,
  // Last: numbers the footnotes remarkGfm parsed, once the tree is otherwise final.
  remarkFootnotes,
]

/**
 * Pre-processes Markdown content to preserve tab indentation that would
 * otherwise be stripped by the Markdown parser. Replaces leading tabs with
 * non-breaking spaces (U+00A0) outside of fenced code blocks.
 * This matches Obsidian's behavior where tabs create visible indentation.
 */
function preserveTabIndentation(content: string): string {
  const lines = content.split('\n')
  const result: string[] = []
  let inFencedBlock = false

  for (const line of lines) {
    // Detect fenced code block boundaries
    if (/^(`{3,}|~{3,})/.test(line.trimStart())) {
      inFencedBlock = !inFencedBlock
      result.push(line)
      continue
    }

    if (inFencedBlock) {
      result.push(line)
      continue
    }

    // Replace leading tabs with 4 non-breaking spaces each (outside code blocks)
    const match = line.match(/^(\t+)/)
    if (match) {
      const tabCount = match[1]!.length
      const indent = '\u00A0\u00A0\u00A0\u00A0'.repeat(tabCount)
      result.push(indent + line.slice(tabCount))
    } else {
      result.push(line)
    }
  }

  return result.join('\n')
}

/**
 * Creates a unified pipeline with graceful degradation.
 * If an individual Obsidian plugin fails to register or causes a parse error,
 * it is skipped and the remaining plugins continue to function.
 *
 * The pipeline uses `.parse()` followed by `.runSync()` to execute both
 * micromark-based plugins (wikilink, embed, tag) and MDAST transformers (callout, breaks).
 *
 * Validates: Requirements 11.5, 11.6
 */
export function createSafePipeline(content: string, strictLineBreaks = false): Root {
  const preprocessed = preserveTabIndentation(content)

  let pipeline = unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ['yaml'])
    .use(remarkGfm)
    // Must come after remarkGfm — see the plugin's own doc comment for why.
    .use(remarkPreserveTableCodeEscapes)

  for (const plugin of OBSIDIAN_PLUGINS) {
    // app.json `strictLineBreaks`: a single newline stays a space, as in CommonMark (Obsidian's default is a line break)
    if (strictLineBreaks && plugin === remarkBreaks) continue
    try {
      pipeline = pipeline.use(plugin) as unknown as typeof pipeline
    } catch (err) {
      warnOnce(`ViewMode.pluginRegister::${plugin.name || 'anonymous'}`, `Obsidian plugin "${plugin.name || 'anonymous'}" failed to register, skipping:`, err)
    }
  }

  try {
    const tree = pipeline.parse(preprocessed)
    // runSync executes transformers (e.g., remarkCallout, remarkBreaks) on the parsed tree
    return pipeline.runSync(tree) as Root
  } catch (err) {
    warnOnce('ViewMode.pipelineParseFailed', 'Pipeline parse/run failed, falling back to base pipeline:', err)
    // Fallback: parse without any Obsidian plugins
    return unified()
      .use(remarkParse)
      .use(remarkFrontmatter, ['yaml'])
      .use(remarkGfm)
      .parse(preprocessed)
  }
}
