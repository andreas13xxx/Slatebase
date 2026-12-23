/**
 * Tag extraction utility for the link-index module.
 *
 * Extracts tags from markdown content, ignoring tags inside fenced code blocks,
 * indented code blocks, and inline code spans.
 *
 * Tag format: `#` followed by a letter (including Unicode), then any combination
 * of letters, digits, underscores, hyphens, and slashes (for nested tags).
 */

/**
 * Extracts all tags from markdown content.
 *
 * Rules:
 * - Tags start with `#` followed by a letter (Unicode-aware)
 * - Tags may contain letters, digits, underscores, hyphens, and slashes
 * - Nested tags like `#projekt/alpha` are returned as a single tag name
 * - Tags inside fenced code blocks (``` or ~~~) are ignored
 * - Tags inside indented code blocks (4 spaces or 1 tab) are ignored
 * - Tags inside inline code, HTML tags/comments, `%%` comments, wikilinks,
 *   link targets and inline math are ignored
 * - Heading `#` characters are not recognized as tags
 * - Duplicates are deduplicated
 * - Returns tag names without the `#` prefix
 *
 * @param content - The markdown content to extract tags from
 * @returns Array of unique tag names (without `#` prefix)
 */
export function extractTags(content: string): string[] {
  return Array.from(new Set(scanTagOccurrences(content).map((occurrence) => occurrence.name)))
}

/** One inline tag in a document: its name and where that name sits (without the `#`). */
export interface TagOccurrence {
  /** Tag name without the `#`. */
  name: string
  /** Offset of the first character of the name (right after the `#`). */
  start: number
  /** Offset just past the last character of the name. */
  end: number
}

/**
 * Finds every inline tag in markdown content, with its position. The same rules as
 * {@link extractTags} (which is built on this), so a rewrite touches exactly the
 * tags the index sees — never one in code, a comment, a link or math.
 *
 * @param content - The markdown content to scan
 * @returns Occurrences in document order, duplicates included
 */
export function scanTagOccurrences(content: string): TagOccurrence[] {
  const occurrences: TagOccurrence[] = []
  const lines = content.split('\n')

  let inFencedCodeBlock = false
  let fenceChar = ''
  let fenceLength = 0
  let comment: CommentClose = null
  let lineStart = 0

  for (const line of lines) {
    const offset = lineStart
    lineStart += line.length + 1

    // ─── Fenced Code Block Detection ─────────────────────────────────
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

    // ─── Indented Code Block Detection ───────────────────────────────
    if (isIndentedCodeLine(line)) {
      continue
    }

    // ─── Extract tags from line (skipping inline code) ───────────────
    comment = scanTagsOfLine(line, offset, occurrences, comment)
  }

  return occurrences
}

/**
 * Scans a single line, skipping content inside inline code spans.
 */
function scanTagsOfLine(line: string, lineOffset: number, occurrences: TagOccurrence[], comment: CommentClose): CommentClose {
  // Blank out spans in which a `#` is not a tag before extracting
  const blanked = blankNonTagSpans(line, comment)
  const withoutInlineCode = blanked.text

  // Match tags: # followed by a letter, then word chars + hyphens + slashes
  // Must not be preceded by a word character (avoids matching "C#", URLs with "#")
  const tagRegex = /(?<![a-zA-Z0-9])#([a-zA-Z\u00C0-\u024F\u1E00-\u1EFF][a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF_\-/]*)/g

  let match: RegExpExecArray | null
  while ((match = tagRegex.exec(withoutInlineCode)) !== null) {
    const tagName = match[1]
    if (tagName !== undefined) {
      const start = lineOffset + match.index + 1
      occurrences.push({ name: tagName, start, end: start + tagName.length })
    }
  }
  return blanked.open
}

/**
 * Spans of a line in which a `#` is never a tag, matching Obsidian: inline code,
 * HTML tags (a `color="#e63946"` attribute),
 * wikilinks (`[[#Heading]]`), Markdown link targets (`](#anchor)`) and inline
 * math. Comments are handled apart (they span lines), see {@link blankComments}.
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
 * Replaces every span of {@link NON_TAG_SPANS} with spaces of the same length
 * (to preserve character positions for the tag regex).
 */
function blankNonTagSpans(line: string, comment: CommentClose): { text: string; open: CommentClose } {
  const code = line.replace(NON_TAG_SPANS[0] as RegExp, (match) => ' '.repeat(match.length))
  const commentFree = blankComments(code, comment)
  let result = commentFree.text
  for (const pattern of NON_TAG_SPANS.slice(1)) {
    result = result.replace(pattern, (match) => ' '.repeat(match.length))
  }
  return { text: result, open: commentFree.open }
}

/**
 * Checks if a line opens a fenced code block.
 */
function getOpeningFence(line: string): { char: string; length: number } | null {
  // Count leading spaces (max 3 allowed)
  let indent = 0
  while (indent < line.length && indent < 3 && line[indent] === ' ') {
    indent++
  }

  const char = line[indent]
  if (char !== '`' && char !== '~') {
    return null
  }

  // Count consecutive fence characters
  let length = 0
  let i = indent
  while (i < line.length && line[i] === char) {
    length++
    i++
  }

  if (length < 3) {
    return null
  }

  // Backtick fences cannot have backticks in the info string
  if (char === '`') {
    const infoString = line.slice(i)
    if (infoString.includes('`')) {
      return null
    }
  }

  return { char, length }
}

/**
 * Checks if a line closes a fenced code block.
 */
function isClosingFence(line: string, fenceChar: string, fenceLength: number): boolean {
  let indent = 0
  while (indent < line.length && indent < 3 && line[indent] === ' ') {
    indent++
  }

  if (line[indent] !== fenceChar) {
    return false
  }

  let length = 0
  let i = indent
  while (i < line.length && line[i] === fenceChar) {
    length++
    i++
  }

  if (length < fenceLength) {
    return false
  }

  const remainder = line.slice(i).trim()
  return remainder.length === 0
}

/**
 * Checks if a line is an indented code block line (4 spaces or 1 tab).
 */
function isIndentedCodeLine(line: string): boolean {
  if (line.length === 0) return false
  if (line[0] === '\t') return true
  if (line.length >= 4 && line[0] === ' ' && line[1] === ' ' && line[2] === ' ' && line[3] === ' ') {
    return true
  }
  return false
}
