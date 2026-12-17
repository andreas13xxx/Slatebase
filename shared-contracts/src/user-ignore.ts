/**
 * "Excluded files" (`userIgnoreFilters` in `.obsidian/app.json`): the paths a vault asks Obsidian to
 * keep out of search, the graph and similar views. Pure logic shared by the backend (search, graph) and
 * the frontend (plugin API `metadataCache.isUserIgnored`).
 *
 * As in Obsidian a filter is either a path prefix (`Private/`, `drafts/old`) or a regular expression
 * written between slashes (`/\.draft\.md$/`). An invalid regular expression ignores nothing.
 *
 * @module user-ignore
 */

/** Longest regular expression accepted; longer ones are treated as invalid (guards against absurd patterns). */
const MAX_FILTER_REGEX_LENGTH = 500

/** A filter that cannot be used (invalid regex), reported to `onInvalid` once per matcher. */
export type InvalidFilterReporter = (filter: string, error: unknown) => void

/**
 * Builds a function answering "is this vault path excluded?" for a list of filters.
 * The list is compiled once, so build the matcher once per request, not once per file.
 *
 * @param filters - The `userIgnoreFilters` value (empty or missing: nothing is excluded)
 * @param onInvalid - Called once for each regular expression that does not compile
 * @param compile - Builds the regular expressions. The server passes a linear-time engine (RE2), because
 *   the filters are vault content and a backtracking pattern would block the event loop. Defaults to `RegExp`.
 */
export function createUserIgnoreMatcher(
  filters: readonly string[] | null | undefined,
  onInvalid?: InvalidFilterReporter,
  compile: (source: string) => RegExp = (source) => new RegExp(source),
): (path: string) => boolean {
  const prefixes: string[] = []
  const patterns: RegExp[] = []
  for (const filter of filters ?? []) {
    if (typeof filter !== 'string' || filter === '') continue
    if (filter.length > 2 && filter.startsWith('/') && filter.endsWith('/')) {
      const source = filter.slice(1, -1)
      try {
        if (source.length > MAX_FILTER_REGEX_LENGTH) throw new Error(`regex longer than ${MAX_FILTER_REGEX_LENGTH} characters`)
        patterns.push(compile(source))
      } catch (error) {
        onInvalid?.(filter, error)
      }
    } else {
      prefixes.push(filter)
    }
  }
  if (prefixes.length === 0 && patterns.length === 0) return () => false
  return (path) => prefixes.some((p) => path.startsWith(p)) || patterns.some((re) => re.test(path))
}
