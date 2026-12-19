/**
 * Utility for extracting all tags from a Markdown string.
 *
 * Deliberately a port of the backend's `link-index/tag-extractor.ts` rather
 * than a reuse of this folder's micromark tokenizer: the result is used to
 * predict what the *indexer* will record for the document currently being
 * edited, so it has to match the indexer's rules, not the editor's. The two
 * differ in two places that matter — the tokenizer rejects a `#` at the start
 * of a line (heading syntax) and accepts a leading underscore, the indexer does
 * the opposite. Keep this file in sync with the backend one.
 *
 * Frontmatter `tags:`/`tag:` values are merged in, the way Obsidian and the
 * indexer both treat them: identical to an inline `#tag`.
 */

import { parseFrontmatter } from '../../components/context-panel/utils/parseFrontmatter'

/**
 * Extracts all inline tags from markdown content.
 *
 * Rules:
 * - Tags start with `#` followed by a letter (Unicode-aware)
 * - Tags may contain letters, digits, underscores, hyphens, and slashes
 * - Nested tags like `#rezepte/hauptspeise` are returned as a single tag name
 * - Tags inside fenced, indented, and inline code, HTML tags/comments, `%%`
 *   comments, wikilinks, link targets and inline math are ignored
 * - Duplicates are removed
 *
 * @param content - The markdown content to extract tags from
 * @returns Array of unique tag names (without `#` prefix)
 */
export function extractInlineTags(content: string): string[] {
  const tags = new Set<string>()
  const lines = content.split('\n')

  let inFencedCodeBlock = false
  let fenceChar = ''
  let fenceLength = 0
  let comment: CommentClose = null

  for (const rawLine of lines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine

    if (inFencedCodeBlock) {
      if (isClosingFence(line, fenceChar, fenceLength)) {
        inFencedCodeBlock = false
      }
      continue
    }

    const fenceInfo = getOpeningFence(line)
    if (fenceInfo !== null) {
      inFencedCodeBlock = true
      fenceChar = fenceInfo.char
      fenceLength = fenceInfo.length
      continue
    }

    if (isIndentedCodeLine(line)) continue

    comment = extractTagsFromLine(line, tags, comment)
  }

  return Array.from(tags)
}

/**
 * Extracts the tag names a frontmatter block contributes.
 *
 * Obsidian treats the `tags` property identically to an inline `#tag`. Values
 * may be a list or a single scalar, with or without a leading `#`; a
 * comma-separated scalar (`tags: a, b`) is split the way the inline array form
 * would be. As of Obsidian 1.9.10 the singular `tag` property is no longer
 * recognized — only `tags` — so this does not fall back to it.
 *
 * @param content - The full markdown document content
 * @returns Array of tag names (without `#` prefix)
 */
export function extractFrontmatterTags(content: string): string[] {
  const { data } = parseFrontmatter(content)
  if (data === null) return []

  const raw = data['tags']
  if (raw === null || raw === undefined) return []

  const values = Array.isArray(raw) ? raw : [raw]
  const result: string[] = []

  for (const value of values) {
    if (value === null || value === undefined || typeof value === 'object') continue
    for (const part of String(value).split(',')) {
      const trimmed = part.trim()
      const name = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed
      if (name !== '') result.push(name)
    }
  }

  return result
}

/**
 * All tags a document carries — inline plus frontmatter, deduplicated.
 *
 * @param content - The full markdown document content
 * @returns Array of unique tag names (without `#` prefix)
 */
export function extractTags(content: string): string[] {
  const tags = new Set(extractInlineTags(content))
  for (const tag of extractFrontmatterTags(content)) {
    tags.add(tag)
  }
  return Array.from(tags)
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Matches `#` + a Unicode letter, then tag characters — see the port note above. */
const TAG_REGEX = /(?<![a-zA-Z0-9])#([a-zA-Z\u00C0-\u024F\u1E00-\u1EFF][a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF_\-/]*)/g

/**
 * Spans of a line in which a `#` is never a tag, matching Obsidian: inline code,
 * HTML tags (a `color="#e63946"` attribute),
 * wikilinks (`[[#Heading]]`), Markdown link targets (`](#anchor)`) and inline
 * math. Comments are handled apart (they span lines), see `blankComments`.
 * Applied in this order; the blanked text keeps its length.
 */
const NON_TAG_SPANS: readonly RegExp[] = [
  /`[^`]*`/g,
  /<[A-Za-z/!][^>]*>/g,
  /\[\[[^\]]*\]\]/g,
  /\]\([^)]*\)/g,
  /\$\$.*?\$\$/g,
  /\$(?!\s)[^$]*?(?<!\s)\$(?!\d)/g,
]

/** A comment still open at the end of a line: the text that closes it. */
type CommentClose = '-->' | '%%' | null

/**
 * Blanks HTML (`<!-- -->`) and Obsidian (`%% %%`) comments with spaces of the
 * same length. The comment may span lines, so the open state is carried from
 * one line to the next.
 *
 * @param line - The line to scan
 * @param open - The closing text of a comment left open by an earlier line
 * @returns The blanked line and the comment state at its end
 */
function blankComments(line: string, open: CommentClose): { text: string; open: CommentClose } {
  let text = ''
  let i = 0
  let close = open
  while (i < line.length) {
    if (close !== null) {
      const at = line.indexOf(close, i)
      const end = at < 0 ? line.length : at + close.length
      text += ' '.repeat(end - i)
      i = end
      if (at >= 0) close = null
      continue
    }
    const html = line.indexOf('<!--', i)
    const percent = line.indexOf('%%', i)
    const useHtml = html >= 0 && (percent < 0 || html < percent)
    const start = useHtml ? html : percent
    if (start < 0) {
      text += line.slice(i)
      break
    }
    const opener = useHtml ? '<!--' : '%%'
    text += line.slice(i, start) + ' '.repeat(opener.length)
    i = start + opener.length
    close = useHtml ? '-->' : '%%'
  }
  return { text, open: close }
}

/**
 * Extracts the tags of one line and returns the comment state at its end.
 * Spans in which a `#` is not a tag are blanked first, preserving offsets so
 * the regex sees the same character positions.
 */
function extractTagsFromLine(line: string, tags: Set<string>, comment: CommentClose): CommentClose {
  const code = line.replace(NON_TAG_SPANS[0] as RegExp, (match) => ' '.repeat(match.length))
  const commentFree = blankComments(code, comment)
  let withoutInlineCode = commentFree.text
  for (const pattern of NON_TAG_SPANS.slice(1)) {
    withoutInlineCode = withoutInlineCode.replace(pattern, (match) => ' '.repeat(match.length))
  }

  TAG_REGEX.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TAG_REGEX.exec(withoutInlineCode)) !== null) {
    const tagName = match[1]
    if (tagName !== undefined) tags.add(tagName)
  }
  return commentFree.open
}

function getOpeningFence(line: string): { char: string; length: number } | null {
  let indent = 0
  while (indent < line.length && indent < 3 && line[indent] === ' ') indent++

  const char = line[indent]
  if (char !== '`' && char !== '~') return null

  let length = 0
  let i = indent
  while (i < line.length && line[i] === char) {
    length++
    i++
  }

  if (length < 3) return null

  // A backtick fence's info string cannot itself contain a backtick.
  if (char === '`' && line.slice(i).includes('`')) return null

  return { char, length }
}

function isClosingFence(line: string, fenceChar: string, fenceLength: number): boolean {
  let indent = 0
  while (indent < line.length && indent < 3 && line[indent] === ' ') indent++

  if (line[indent] !== fenceChar) return false

  let length = 0
  let i = indent
  while (i < line.length && line[i] === fenceChar) {
    length++
    i++
  }

  if (length < fenceLength) return false

  return line.slice(i).trim().length === 0
}

function isIndentedCodeLine(line: string): boolean {
  if (line.length === 0) return false
  if (line[0] === '\t') return true
  return line.startsWith('    ')
}
