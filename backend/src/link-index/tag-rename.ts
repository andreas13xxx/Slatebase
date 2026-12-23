/**
 * Tag renaming for the link-index module: rewrites one tag (and the tags nested
 * under it) in a note's text, in the inline `#tag` form and in the frontmatter
 * `tags` property.
 *
 * Inline tags are found with the extractor's own scanner, so a rewrite touches
 * exactly the tags the index sees: never one in code, a comment, a link or math.
 * Tag names compare case-insensitively (as in Obsidian); the part after the
 * renamed prefix keeps the spelling the note used.
 */
import { scanTagOccurrences } from './tag-extractor.js'

/** A tag name as the editor and the index see it: a letter first, then letters, digits, `_`, `-`, `/`. */
const TAG_NAME_PATTERN = /^[a-zA-Z\u00C0-\u024F\u1E00-\u1EFF][a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF_\-/]*$/

/**
 * Whether `name` can be a tag (without the `#`). A nested tag may not have an
 * empty segment: `a//b` and `a/` are refused.
 *
 * @param name - Candidate tag name without the `#`
 */
export function isValidTagName(name: string): boolean {
  return TAG_NAME_PATTERN.test(name) && !name.includes('//') && !name.endsWith('/')
}

/** What a rewrite did to one note. */
export interface TagRewriteResult {
  /** The rewritten note text. */
  content: string
  /** How many tag occurrences changed. */
  count: number
}

interface Replacement {
  start: number
  end: number
  text: string
}

/** The new name for `name` when it is `from` or nested under it, else `null`. */
function renamedTag(name: string, from: string, to: string): string | null {
  const lower = name.toLowerCase()
  const prefix = from.toLowerCase()
  let result: string | null = null
  if (lower === prefix) result = to
  else if (lower.startsWith(`${prefix}/`)) result = to + name.slice(from.length)
  return result === null || result === name ? null : result
}

/**
 * Rewrites `from` (and every tag nested under it) to `to` in one note.
 *
 * @param content - The note text
 * @param from - Tag to rename, without `#`
 * @param to - New name, without `#`
 * @returns The new text and the number of changes, or `null` when the note holds no such tag
 */
export function renameTagInContent(content: string, from: string, to: string): TagRewriteResult | null {
  const replacements: Replacement[] = []

  for (const occurrence of scanTagOccurrences(content)) {
    const next = renamedTag(occurrence.name, from, to)
    if (next !== null) replacements.push({ start: occurrence.start, end: occurrence.end, text: next })
  }
  collectFrontmatterReplacements(content, from, to, replacements)

  if (replacements.length === 0) return null
  replacements.sort((a, b) => b.start - a.start)
  let result = content
  for (const replacement of replacements) {
    result = result.slice(0, replacement.start) + replacement.text + result.slice(replacement.end)
  }
  return { content: result, count: replacements.length }
}

/** The lines between the frontmatter `---` fences with their offsets, or `null` without a closed block. */
function frontmatterLines(content: string): Array<{ text: string; offset: number }> | null {
  const lines = content.split('\n')
  if ((lines[0] ?? '').replace(/\r$/, '') !== '---') return null
  const result: Array<{ text: string; offset: number }> = []
  let offset = (lines[0] ?? '').length + 1
  for (const line of lines.slice(1)) {
    if (line.replace(/\r$/, '').trimEnd() === '---') return result
    result.push({ text: line, offset })
    offset += line.length + 1
  }
  return null
}

const VALUE_TOKEN = /[^\s,[\]]+/g

/** Renames the tokens of one frontmatter value region (`[a, b]`, `a, b` or a list item). */
function collectValueReplacements(text: string, base: number, from: string, to: string, out: Replacement[]): void {
  // A YAML comment ends the value.
  const comment = text.search(/\s#/)
  const region = comment >= 0 ? text.slice(0, comment) : text
  for (const match of region.matchAll(VALUE_TOKEN)) {
    const raw = match[0]
    // `#tag` written inside the frontmatter is an inline tag, the scanner has it already.
    if (raw.startsWith('#')) continue
    const quote = raw[0] === '"' || raw[0] === "'" ? raw[0] : ''
    const bare = quote !== '' && raw.length > 1 && raw.endsWith(quote) ? raw.slice(1, -1) : raw
    const next = renamedTag(bare, from, to)
    if (next === null) continue
    const start = base + match.index
    out.push({ start, end: start + raw.length, text: quote + next + quote })
  }
}

/** Collects the changes to the `tags` property of the frontmatter, in all three YAML spellings. */
function collectFrontmatterReplacements(content: string, from: string, to: string, out: Replacement[]): void {
  const lines = frontmatterLines(content)
  if (lines === null) return
  let inList = false
  for (const line of lines) {
    const key = /^tags\s*:([^\r]*)\r?$/.exec(line.text)
    if (key !== null) {
      const value = key[1] ?? ''
      inList = value.trim() === ''
      collectValueReplacements(value, line.offset + line.text.indexOf(':') + 1, from, to, out)
      continue
    }
    if (inList) {
      const item = /^(\s*-\s+)([^\r]*)\r?$/.exec(line.text)
      if (item !== null) {
        const prefix = item[1] ?? ''
        collectValueReplacements(item[2] ?? '', line.offset + prefix.length, from, to, out)
        continue
      }
      // Blank lines and comments keep the list open; any other line ends it.
      if (line.text.trim() !== '' && !line.text.trim().startsWith('#')) inList = false
    }
  }
}
