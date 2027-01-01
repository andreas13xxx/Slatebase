/**
 * LinkIndexService — In-memory link index with JSON persistence.
 *
 * Maintains forward links (file → targets), tags (file → tags),
 * properties (file → key → values), and derived reverse maps.
 * Persists as JSON v2 schema; supports migration from v1.
 * Implements the ILinkIndex interface for abstraction.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import type { ILogger } from '../logger/index.js'
import type { ParsedWikilink, ILinkIndex, GraphData, GraphNode, GraphEdge, GraphQueryOptions, GraphMeta, BaseQuerySpec, BaseQueryNode, BaseQueryCondition, BaseQueryRow, BaseQueryResult, BaseQueryOperator } from './types.js'
import { extractWikilinks } from './wikilink-parser.js'
import { extractTags } from './tag-extractor.js'
import { extractPropertiesDetailed } from './property-extractor.js'
import { extractCanvasFileRefs } from './canvas-parser.js'
import { globMatch } from '../search/glob-match.js'
import { AsyncMutex } from '../shared/async-mutex.js'

/** Most properties one Bases row carries when a base asks for all of them (`file.properties`). */
const MAX_PROPERTIES_PER_ROW = 200

/** JSON schema v2 — includes tags and properties. */
interface LinkIndexJsonV2 {
  version: 2
  updatedAt: string
  forwardLinks: Record<string, string[]>
  tags: Record<string, string[]>
  properties: Record<string, Record<string, string[]>>
  /** Embed targets per file (`file.embeds`). Absent in indexes written before it existed → rebuild on load. */
  embeds?: Record<string, string[]>
  /** Keys written as a YAML list per file (even with one element). Absent in older indexes → rebuild on load. */
  listProperties?: Record<string, string[]>
  /** Version of the tag extraction rules the `tags` were built with. Older or absent → rebuild on load. */
  tagRules?: number
}

/** Bump when `tag-extractor.ts` changes what it extracts, so persisted indexes are rebuilt once. */
const TAG_RULES_VERSION = 2

/** The persisted schema. Files with any other version are rebuilt. */
type LinkIndexJson = LinkIndexJsonV2

/**
 * Comparison key of a link target or file name: last path segment, lower case, trailing `.md` dropped.
 * `normalizeLinkPath` adds `.md` only to names without a dot, so `[[v1.2]]` is stored as `v1.2`
 * while the file is `v1.2.md`; both map to `v1.2`. Other extensions (`.canvas`, `.png`) are kept.
 */
export function linkNameStem(pathOrName: string): string {
  const last = pathOrName.replace(/\\/g, '/').split('/').pop() ?? ''
  return last.replace(/\.md$/i, '').toLowerCase()
}

/**
 * Normalizes a file path for index storage.
 * - Uses forward slashes as separator
 * - Removes leading `./`
 * - Keeps path relative to vault root
 * - Appends `.md` extension if missing (unless another known extension is present)
 */
export function normalizeLinkPath(rawPath: string): string {
  // Replace backslashes with forward slashes
  let normalized = rawPath.replace(/\\/g, '/')

  // Remove leading `./`
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }

  // Remove leading `/`
  while (normalized.startsWith('/')) {
    normalized = normalized.slice(1)
  }

  // Append .md if no recognized extension present
  if (!normalized.includes('.') || (!normalized.endsWith('.md') && !normalized.endsWith('.canvas'))) {
    // Only append .md if the file has no extension at all
    const lastSegment = normalized.split('/').pop() ?? normalized
    if (!lastSegment.includes('.')) {
      normalized = normalized + '.md'
    }
  }

  return normalized
}

/**
 * Extracts tags from frontmatter properties (Obsidian-compatible).
 *
 * Obsidian treats the `tags` (and `tag`) frontmatter property identically
 * to inline `#tag` occurrences. This function normalizes frontmatter tag values:
 * - Strips leading `#` prefix if present
 * - Handles nested tags (`projekt/alpha`)
 * - Deduplicates against the provided inline tags set
 *
 * @param properties - Parsed frontmatter properties from extractProperties()
 * @returns Array of normalized tag names (without `#` prefix)
 */
export function extractFrontmatterTags(properties: Record<string, string[]>): string[] {
  // Obsidian 1.9.10 removed support for the singular `tag` property: only the
  // list-valued `tags` is recognized now. Matching that keeps Slatebase's index
  // in step with how current Obsidian reads the same vault.
  const fmTags = properties['tags'] ?? []
  const result: string[] = []

  for (const raw of fmTags) {
    // Strip leading # if present (some users write `tags: [#foo, #bar]`)
    const normalized = raw.startsWith('#') ? raw.slice(1) : raw
    if (normalized.length > 0) {
      result.push(normalized)
    }
  }

  return result
}

/** Times and size of a file, as a Bases query reads them (`file.ctime`, `file.mtime`, `file.size`). */
interface FileStat { ctime: number; mtime: number; size: number }

/** Candidate files a Bases query checks between two yields to the event loop. */
const QUERY_YIELD_EVERY = 500

export class LinkIndexService implements ILinkIndex {
  private readonly forwardLinks: Map<string, Set<string>> = new Map()
  /** Lazy cache for `getFilesLinkingByName`; null = rebuild on next use. */
  private nameIndex: Map<string, Set<string>> | null = null
  /** Embed targets (`![[x]]`) per file — a subset of what `forwardLinks` holds. */
  private readonly fileEmbeds: Map<string, Set<string>> = new Map()
  private readonly backlinks: Map<string, Set<string>> = new Map()
  private readonly fileTags: Map<string, Set<string>> = new Map()
  private readonly fileProperties: Map<string, Map<string, string[]>> = new Map()
  /**
   * Property keys each file WROTE in YAML list syntax (even a single element). The `string[]`
   * values of `fileProperties` cannot tell `tags: [a]` from `tags: a`. Entries for files that
   * left `fileProperties` are ignored on read, so deletion sites need not clear this map.
   */
  private readonly fileListKeys: Map<string, Set<string>> = new Map()
  /** Inverse property index: key (lowercase) → value (lowercase) → Set<filePath> */
  private readonly propertyValueIndex: Map<string, Map<string, Set<string>>> = new Map()
  /**
   * Memoized result of `collectObservedListKeys()`. The observed list-key set
   * changes only when `fileProperties` changes, not per query, so it is cached
   * and invalidated (set to null) at each public mutation entry point rather
   * than recomputed on every `queryForBase` call. `null` = stale/not computed.
   */
  private observedListKeysCache: readonly string[] | null = null
  private ready = false
  /** Serializes `persist()` so an older snapshot never overtakes a newer one. */
  private readonly persistMutex = new AsyncMutex()
  private readonly persistPath: string

  constructor(
    private readonly vaultPath: string,
    private readonly vaultId: string,
    private readonly vaultName: string,
    private readonly logger: ILogger,
  ) {
    // Persistence file lives inside the vault storage directory:
    // <vaultPath>/.slatebase/link-index.json (e.g. data/vaults/<vaultId>/.slatebase/link-index.json)
    this.persistPath = path.join(vaultPath, '.slatebase', 'link-index.json')
  }

  /**
   * Rebuilds the entire index by recursively finding all .md files,
   * parsing each for wikilinks, tags, and properties.
   * Skips unreadable files (logs warning, continues).
   */
  async rebuild(): Promise<void> {
    this.invalidateObservedListKeys()
    this.forwardLinks.clear()
    this.fileEmbeds.clear()
    this.backlinks.clear()
    this.fileTags.clear()
    this.fileProperties.clear()
    this.fileListKeys.clear()
    this.propertyValueIndex.clear()

    const mdFiles = await this.findMarkdownFiles(this.vaultPath)

    for (const absoluteFilePath of mdFiles) {
      const relativePath = this.toRelativePath(absoluteFilePath)
      const normalizedPath = normalizeLinkPath(relativePath)

      try {
        const content = await fs.readFile(absoluteFilePath, 'utf-8')
        this.indexFileContent(normalizedPath, content, absoluteFilePath.endsWith('.canvas'))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn('Skipping unreadable file during rebuild', {
          file: normalizedPath,
          error: message,
        })
      }
    }

    // Build reverse map from forward links
    this.rebuildReverseMap()

    // Build inverse property index from fileProperties
    this.rebuildPropertyValueIndex()

    this.ready = true

    // Persist to disk
    await this.persist()
  }

  /**
   * Updates the index for a single file (added or modified).
   * Parses the content and updates forward links, tags, properties, and reverse map.
   */
  async updateFile(filePath: string, content: string): Promise<void> {
    this.invalidateObservedListKeys()
    const normalizedPath = normalizeLinkPath(filePath)

    // Remove old forward links for this file from reverse map
    this.removeFromReverseMap(normalizedPath)

    if (filePath.endsWith('.canvas')) {
      // Canvas files: extract file references only
      const fileRefs = extractCanvasFileRefs(content)
      const targets = new Set<string>()
      for (const ref of fileRefs) {
        const normalizedTarget = normalizeLinkPath(ref)
        targets.add(normalizedTarget)
      }
      this.forwardLinks.set(normalizedPath, targets)
      this.fileEmbeds.delete(normalizedPath)

      // Add new entries to reverse map
      for (const target of targets) {
        const sources = this.backlinks.get(target)
        if (sources) {
          sources.add(normalizedPath)
        } else {
          this.backlinks.set(target, new Set([normalizedPath]))
        }
      }

      // Canvas files don't have tags or properties
      this.fileTags.delete(normalizedPath)
      this.removeFromPropertyValueIndex(normalizedPath)
      this.fileProperties.delete(normalizedPath)
    } else {
      // Parse new content — wikilinks
      const links = extractWikilinks(content)
      const targets = new Set<string>()
      for (const link of links) {
        if (link.target === '') continue
        const normalizedTarget = normalizeLinkPath(link.target)
        targets.add(normalizedTarget)
      }
      this.forwardLinks.set(normalizedPath, targets)
      this.setEmbeds(normalizedPath, links)

      // Add new entries to reverse map
      for (const target of targets) {
        const sources = this.backlinks.get(target)
        if (sources) {
          sources.add(normalizedPath)
        } else {
          this.backlinks.set(target, new Set([normalizedPath]))
        }
      }

      // Update properties
      this.removeFromPropertyValueIndex(normalizedPath)
      const { properties, listKeys } = extractPropertiesDetailed(content)
      this.setListKeys(normalizedPath, listKeys)
      if (Object.keys(properties).length > 0) {
        this.fileProperties.set(normalizedPath, new Map(Object.entries(properties)))
        this.addToPropertyValueIndex(normalizedPath, properties)
      } else {
        this.fileProperties.delete(normalizedPath)
      }

      // Update tags (inline + frontmatter, Obsidian-compatible)
      const inlineTags = extractTags(content)
      const frontmatterTags = extractFrontmatterTags(properties)
      const allTags = new Set(inlineTags)
      for (const fmTag of frontmatterTags) {
        allTags.add(fmTag)
      }
      if (allTags.size > 0) {
        this.fileTags.set(normalizedPath, allTags)
      } else {
        this.fileTags.delete(normalizedPath)
      }
    }

    await this.persist()
  }

  /**
   * Removes all index entries for a deleted file or folder.
   * Cleans up forward links, tags, properties, and backlink references.
   *
   * Folder deletes arrive here as the folder path: every indexed file beneath
   * it went with it, so the whole subtree is pruned. For a plain file path the
   * subtree prefix can never match another entry, so this stays a single-entry
   * removal. Paths that aren't indexed at all (attachments, images, empty
   * folders) are a no-op and skip the disk write.
   */
  async removeFile(filePath: string): Promise<void> {
    if (this.removeSubtree(filePath).size === 0) return
    this.invalidateObservedListKeys()
    await this.persist()
  }

  /**
   * Handles a folder rename or move by re-homing every indexed file under it.
   *
   * The notes themselves are untouched by the move, so their tags, properties
   * and outgoing links stay the same — only the paths they are filed under
   * change. Everything below the old path is dropped and the folder is re-read
   * at its new location, in one pass with a single persist: notifying per
   * descendant would rewrite the whole index file once per note.
   */
  async renameDirectory(oldPath: string, newPath: string): Promise<void> {
    this.invalidateObservedListKeys()
    const removed = this.removeSubtree(oldPath)

    const files = await this.findMarkdownFiles(path.join(this.vaultPath, newPath))
    for (const absoluteFilePath of files) {
      const normalizedPath = normalizeLinkPath(this.toRelativePath(absoluteFilePath))
      try {
        const content = await fs.readFile(absoluteFilePath, 'utf-8')
        this.indexFileContent(normalizedPath, content, absoluteFilePath.endsWith('.canvas'))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        this.logger.warn('Skipping unreadable file during folder rename', {
          file: normalizedPath,
          error: message,
        })
      }
    }

    if (removed.size === 0 && files.length === 0) return

    // Both derived maps are rebuilt wholesale rather than patched per file:
    // the moved notes appear on both sides of the index (as link sources and
    // as link targets), and a full pass over in-memory data costs no I/O.
    this.rebuildReverseMap()
    this.rebuildPropertyValueIndex()

    await this.persist()
  }

  /**
   * Handles a file rename by removing the old path and adding the new path.
   */
  async renameFile(oldPath: string, newPath: string, content: string): Promise<void> {
    this.invalidateObservedListKeys()
    const normalizedOld = normalizeLinkPath(oldPath)
    const normalizedNew = normalizeLinkPath(newPath)

    // Remove old path from reverse map
    this.removeFromReverseMap(normalizedOld)

    // Remove old entries
    this.forwardLinks.delete(normalizedOld)
    this.fileEmbeds.delete(normalizedOld)
    const oldTags = this.fileTags.get(normalizedOld)
    const oldProps = this.fileProperties.get(normalizedOld)
    this.fileTags.delete(normalizedOld)
    this.removeFromPropertyValueIndex(normalizedOld)
    this.fileProperties.delete(normalizedOld)

    // Parse content for new path — wikilinks
    const links = extractWikilinks(content)
    const targets = new Set<string>()
    for (const link of links) {
      if (link.target === '') continue
      const normalizedTarget = normalizeLinkPath(link.target)
      targets.add(normalizedTarget)
    }
    this.forwardLinks.set(normalizedNew, targets)
    this.setEmbeds(normalizedNew, links)

    // Add new entries to reverse map
    for (const target of targets) {
      const sources = this.backlinks.get(target)
      if (sources) {
        sources.add(normalizedNew)
      } else {
        this.backlinks.set(target, new Set([normalizedNew]))
      }
    }

    // Transfer properties (re-extract from content for correctness)
    const { properties, listKeys } = extractPropertiesDetailed(content)
    this.setListKeys(normalizedNew, listKeys)
    if (Object.keys(properties).length > 0) {
      this.fileProperties.set(normalizedNew, new Map(Object.entries(properties)))
      this.addToPropertyValueIndex(normalizedNew, properties)
    } else if (oldProps && oldProps.size > 0) {
      this.fileProperties.set(normalizedNew, oldProps)
      // Reconstruct properties record from old Map for addToPropertyValueIndex
      const oldPropsRecord: Record<string, string[]> = {}
      for (const [k, v] of oldProps) {
        oldPropsRecord[k] = v
      }
      this.addToPropertyValueIndex(normalizedNew, oldPropsRecord)
    }

    // Transfer tags (re-extract from content, inline + frontmatter, Obsidian-compatible)
    const inlineTags = extractTags(content)
    const frontmatterTags = extractFrontmatterTags(properties)
    const allTags = new Set(inlineTags)
    for (const fmTag of frontmatterTags) {
      allTags.add(fmTag)
    }
    if (allTags.size > 0) {
      this.fileTags.set(normalizedNew, allTags)
    } else if (oldTags && oldTags.size > 0) {
      this.fileTags.set(normalizedNew, oldTags)
    }

    await this.persist()
  }

  /**
   * Returns forward links for a specific file.
   */
  getForwardLinks(filePath: string): string[] {
    const normalizedPath = normalizeLinkPath(filePath)
    const targets = this.forwardLinks.get(normalizedPath)
    return targets ? Array.from(targets) : []
  }

  /**
   * Returns backlinks for a specific file.
   */
  getBacklinks(filePath: string): string[] {
    const normalizedPath = normalizeLinkPath(filePath)
    const sources = this.backlinks.get(normalizedPath)
    return sources ? Array.from(sources) : []
  }

  /** @inheritdoc */
  getFilesLinkingByName(fileName: string): string[] {
    const sources = this.getNameIndex().get(linkNameStem(fileName))
    return sources ? Array.from(sources) : []
  }

  /**
   * Last-segment stem (lower case, trailing `.md` dropped) -> files linking to such a target.
   * Built once and dropped on every change, so a folder move does not scan all links per file.
   */
  private getNameIndex(): Map<string, Set<string>> {
    if (this.nameIndex) return this.nameIndex
    const map = new Map<string, Set<string>>()
    for (const [source, targets] of this.forwardLinks) {
      for (const target of targets) {
        const stem = linkNameStem(target)
        const set = map.get(stem)
        if (set) set.add(source)
        else map.set(stem, new Set([source]))
      }
    }
    this.nameIndex = map
    return map
  }

  /**
   * Returns the full graph structure for visualization.
   * Optionally includes tag nodes and property nodes based on query options.
   */
  getGraph(options?: GraphQueryOptions): GraphData {
    const nodeMap = new Map<string, GraphNode>()
    const edges: GraphEdge[] = []

    // Collect all file nodes from forward links (sources and targets)
    for (const [source, targets] of this.forwardLinks) {
      if (!nodeMap.has(source)) {
        nodeMap.set(source, {
          id: source,
          type: 'file',
          path: source,
          label: this.extractLabel(source),
          exists: true,
        })
      }
      for (const target of targets) {
        if (!nodeMap.has(target)) {
          nodeMap.set(target, {
            id: target,
            type: 'file',
            path: target,
            label: this.extractLabel(target),
            exists: this.forwardLinks.has(target),
          })
        }
        edges.push({ source, target, type: 'link' })
      }
    }

    // Include tag nodes if requested
    if (options?.includeTags) {
      const spellings = this.canonicalTagSpellings()
      for (const [filePath, tags] of this.fileTags) {
        // Ensure the file node exists
        if (!nodeMap.has(filePath)) {
          nodeMap.set(filePath, {
            id: filePath,
            type: 'file',
            path: filePath,
            label: this.extractLabel(filePath),
            exists: this.forwardLinks.has(filePath),
          })
        }

        for (const tag of new Set(Array.from(tags, (raw) => spellings.get(raw.toLowerCase()) ?? raw))) {
          const tagId = `tag:${tag}`
          if (!nodeMap.has(tagId)) {
            nodeMap.set(tagId, {
              id: tagId,
              type: 'tag',
              label: `#${tag}`,
              exists: true,
            })
          }
          edges.push({ source: filePath, target: tagId, type: 'tag' })
        }
      }
    }

    // Include property nodes if requested
    if (options?.includePropertyKeys && options.includePropertyKeys.length > 0) {
      const requestedKeys = new Set(options.includePropertyKeys)

      for (const [filePath, propsMap] of this.fileProperties) {
        // Ensure the file node exists
        if (!nodeMap.has(filePath)) {
          nodeMap.set(filePath, {
            id: filePath,
            type: 'file',
            path: filePath,
            label: this.extractLabel(filePath),
            exists: this.forwardLinks.has(filePath),
          })
        }

        for (const [key, values] of propsMap) {
          if (!requestedKeys.has(key)) continue

          for (const value of values) {
            const propId = `prop:${key}:${value}`
            if (!nodeMap.has(propId)) {
              nodeMap.set(propId, {
                id: propId,
                type: 'property',
                label: `${key}:${value}`,
                exists: true,
              })
            }
            edges.push({ source: filePath, target: propId, type: 'property' })
          }
        }
      }
    }

    return { nodes: Array.from(nodeMap.values()), edges }
  }

  /**
   * Maps each tag's lower-case form to the one spelling shown for it.
   *
   * Tags are case-insensitive like in Obsidian: `#Projekt` and `#projekt` are
   * one tag. The notes keep what was typed; only the aggregated views fold
   * them. The spelling used by most notes wins, a tie goes to the one that
   * sorts first, so the result does not depend on indexing order.
   */
  private canonicalTagSpellings(): Map<string, string> {
    const usage = new Map<string, Map<string, number>>()
    for (const tags of this.fileTags.values()) {
      for (const tag of tags) {
        const key = tag.toLowerCase()
        let spellings = usage.get(key)
        if (!spellings) {
          spellings = new Map()
          usage.set(key, spellings)
        }
        spellings.set(tag, (spellings.get(tag) ?? 0) + 1)
      }
    }
    const result = new Map<string, string>()
    for (const [key, spellings] of usage) {
      const best = Array.from(spellings.entries()).sort(
        (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0),
      )[0]
      if (best) result.set(key, best[0])
    }
    return result
  }

  /**
   * Returns aggregated metadata about tags and property keys in the index.
   */
  getGraphMeta(): GraphMeta {
    // Aggregate tags
    const tagCounts = new Map<string, number>()
    const spellings = this.canonicalTagSpellings()
    for (const tags of this.fileTags.values()) {
      // `#Foo` and `#foo` in one note are one tag, counted once for that note.
      for (const tag of new Set(Array.from(tags, (raw) => spellings.get(raw.toLowerCase()) ?? raw))) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1)
      }
    }

    // Aggregate property keys
    const propertyCounts = new Map<string, number>()
    for (const propsMap of this.fileProperties.values()) {
      for (const key of propsMap.keys()) {
        propertyCounts.set(key, (propertyCounts.get(key) ?? 0) + 1)
      }
    }

    // Sort descending by count
    const tags = Array.from(tagCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)

    const propertyKeys = Array.from(propertyCounts.entries())
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count)

    return { tags, propertyKeys }
  }

  /**
   * Whether the index has been initialized (loaded or rebuilt).
   */
  isReady(): boolean {
    return this.ready
  }

  /**
   * Returns file paths having the given property key (and optionally value).
   * Case-insensitive comparison.
   */
  getFilesByProperty(key: string, value?: string): string[] {
    const keyLower = key.toLowerCase()
    const valueMap = this.propertyValueIndex.get(keyLower)
    if (!valueMap) return []

    if (value !== undefined) {
      const valueLower = value.toLowerCase()
      const filePaths = valueMap.get(valueLower)
      return filePaths ? Array.from(filePaths) : []
    }

    // No value specified — union all files across all values for this key
    const allFiles = new Set<string>()
    for (const filePaths of valueMap.values()) {
      for (const fp of filePaths) {
        allFiles.add(fp)
      }
    }
    return Array.from(allFiles)
  }

  /**
   * Returns all observed property keys with their occurrence count.
   * Sorted by count descending.
   */
  getPropertyKeys(): Array<{ key: string; count: number }> {
    const result: Array<{ key: string; count: number }> = []

    for (const [key, valueMap] of this.propertyValueIndex) {
      // Count unique files across all values for this key
      const allFiles = new Set<string>()
      for (const filePaths of valueMap.values()) {
        for (const fp of filePaths) {
          allFiles.add(fp)
        }
      }
      result.push({ key, count: allFiles.size })
    }

    result.sort((a, b) => b.count - a.count)
    return result
  }

  /**
   * Returns observed values for a property key with their occurrence count.
   * Sorted by count descending, capped at `limit`.
   */
  getPropertyValues(key: string, limit = 100): Array<{ value: string; count: number }> {
    const keyLower = key.toLowerCase()
    const valueMap = this.propertyValueIndex.get(keyLower)
    if (!valueMap) return []

    const result: Array<{ value: string; count: number }> = []
    for (const [value, filePaths] of valueMap) {
      result.push({ value, count: filePaths.size })
    }

    result.sort((a, b) => b.count - a.count)
    return result.slice(0, limit)
  }

  /**
   * Returns file paths matching ALL given property filters (AND combination).
   * Maximum 500 results.
   */
  queryByProperties(filters: import('./types.js').PropertyFilter[]): string[] {
    const MAX_RESULTS = 500

    if (filters.length === 0) return []

    let candidateSet: Set<string> | null = null

    for (const filter of filters) {
      const filterResult = this.applyPropertyFilter(filter)

      if (candidateSet === null) {
        candidateSet = filterResult
      } else {
        // AND: intersect with current candidates
        for (const fp of candidateSet) {
          if (!filterResult.has(fp)) {
            candidateSet.delete(fp)
          }
        }
      }

      // Early termination if no candidates remain
      if (candidateSet.size === 0) return []
    }

    if (!candidateSet) return []

    const result = Array.from(candidateSet)
    return result.length > MAX_RESULTS ? result.slice(0, MAX_RESULTS) : result
  }

  /**
   * Runs a Bases query: evaluates a nested AND/OR filter tree over properties,
   * tags, path globs and file metadata; sorts; and returns matching notes with
   * the raw values of the requested columns. File-metadata (ctime/mtime) is
   * read from disk only for the notes that reach the sort/return stage.
   */
  async queryForBase(spec: BaseQuerySpec): Promise<BaseQueryResult> {
    // Candidate rows are capped so a pathological vault cannot allocate without
    // bound. The caller (web UI or MCP `query_base`) re-applies the full expression filter on what it gets;
    // a conservative structured prefilter (spec.filters) narrows candidates
    // BEFORE this cap, so the cap bites prefiltered rows, not arbitrary ones.
    // When the cap is still hit, the result is flagged `truncated` so the view
    // can warn — never a silent cut.
    const MAX_ROWS = 5000
    const limit = spec.limit !== undefined ? Math.min(Math.max(1, spec.limit), MAX_ROWS) : MAX_ROWS

    // Candidate universe: every real note the index has parsed (link sources,
    // tagged files, files with properties). Backlink *targets* are excluded —
    // they can be broken wikilinks that point at nonexistent files.
    const candidates = new Set<string>([
      ...this.forwardLinks.keys(),
      ...this.fileTags.keys(),
      ...this.fileProperties.keys(),
    ])

    // Whether any sort/column/filter needs file stats — avoids a stat() per
    // note otherwise. ctime/mtime and file.size all come from the same stat().
    const needsStat =
      (spec.sort ?? []).some((s) => s.column === 'file.ctime' || s.column === 'file.mtime' || s.column === 'file.size') ||
      spec.columns.includes('file.size') ||
      (spec.fileColumns ?? []).includes('file.size') ||
      this.baseFilterTouchesFileTime(spec.filters)

    // One stat() per file and query, however many conditions and the row builder ask for it.
    const stats = new Map<string, Promise<FileStat | undefined>>()
    const statOf = (filePath: string): Promise<FileStat | undefined> => {
      let pending = stats.get(filePath)
      if (!pending) { pending = this.statFile(filePath); stats.set(filePath, pending) }
      return pending
    }

    const matched: string[] = []
    // Every property key seen across the matched notes — the toolbar offers
    // these so a user can pick any property of the base's own files, not only
    // the columns the query requested (Obsidian's behaviour).
    const propertyKeys = new Set<string>()
    let seen = 0
    for (const filePath of candidates) {
      // A large vault is scanned in slices so other requests are served in between.
      if (++seen % QUERY_YIELD_EVERY === 0) await new Promise<void>((resolve) => setImmediate(resolve))
      if (spec.filters && !(await this.evaluateBaseNode(spec.filters, filePath, statOf))) continue
      const props = this.fileProperties.get(filePath)
      if (props) for (const key of props.keys()) propertyKeys.add(key)
      matched.push(filePath)
    }

    const total = matched.length
    let kept = matched
    if (total > limit) {
      // Only the rows that are returned are built in full (links, backlinks, all columns): sort by
      // light rows that carry just what the sort reads, then build the first `limit`.
      const sortColumns = (spec.sort ?? []).map((c) => (c.column.startsWith('note.') ? c.column.slice('note.'.length) : c.column))
      // One after the other: a sort by `file.mtime` over a large vault must not start thousands of stat() calls at once.
      const light: BaseQueryRow[] = []
      for (const filePath of matched) light.push(await this.buildSortRow(filePath, sortColumns, needsStat, statOf))
      this.sortBaseRows(light, spec.sort ?? [])
      kept = light.slice(0, limit).map((r) => r.path)
    }
    const rows = await Promise.all(kept.map((filePath) => this.buildBaseRow(filePath, this.rowColumns(spec, filePath), needsStat, statOf, spec.linkFields)))
    this.sortBaseRows(rows, spec.sort ?? [])
    return { rows, total, truncated: total > limit, listKeys: this.collectObservedListKeys(), propertyKeys: [...propertyKeys] }
  }

  /** The fields `sortBaseRows` reads for one note, and nothing else (no links, backlinks or other columns). */
  private async buildSortRow(filePath: string, columns: string[], needsStat: boolean, statOf: (p: string) => Promise<FileStat | undefined>): Promise<BaseQueryRow> {
    const propsMap = this.fileProperties.get(filePath)
    const values: Record<string, string[]> = {}
    for (const col of columns) {
      if (col.startsWith('file.')) continue
      const v = propsMap?.get(col) ?? propsMap?.get(col.toLowerCase())
      if (v) values[col] = v
    }
    const slash = filePath.lastIndexOf('/')
    const basename = slash === -1 ? filePath : filePath.slice(slash + 1)
    const dot = basename.lastIndexOf('.')
    const row: BaseQueryRow = { path: filePath, fileName: this.extractLabel(filePath), values, folder: slash === -1 ? '' : filePath.slice(0, slash), ext: dot > 0 ? basename.slice(dot + 1) : '' }
    if (needsStat) {
      const stat = await statOf(filePath)
      if (stat) { row.ctime = stat.ctime; row.mtime = stat.mtime; row.size = stat.size }
    }
    return row
  }

  /**
   * The property columns to fill for one note. Normally exactly the requested ones; with
   * `allProperties` (a base that reads the `file.properties` object) every property of the note,
   * requested columns first, capped at `MAX_PROPERTIES_PER_ROW` so one note with a huge frontmatter
   * cannot blow up the answer.
   */
  private rowColumns(spec: BaseQuerySpec, filePath: string): string[] {
    if (!spec.allProperties) return spec.columns
    const own = this.fileProperties.get(filePath)
    if (!own) return spec.columns
    const columns = new Set<string>(spec.columns)
    for (const key of own.keys()) {
      if (columns.size >= MAX_PROPERTIES_PER_ROW) break
      columns.add(key)
    }
    return [...columns]
  }

  /**
   * Property keys the index has seen as a LIST (two or more values) in at least
   * one file. A one-element value for such a key is then treated as a list by
   * the expression engine instead of being unwrapped to a scalar — the vault's
   * own data is the evidence, so no per-property type declaration is required.
   * The property-type registry contributes additional declared list keys at the
   * route layer; this is the index-observed half.
   */
  private collectObservedListKeys(): string[] {
    if (this.observedListKeysCache === null) {
      const keys = new Set<string>()
      for (const propsMap of this.fileProperties.values()) {
        for (const [key, values] of propsMap) {
          if (values.length >= 2) keys.add(key)
        }
      }
      // Keys written as a list anywhere count even with one element (`tags: [a]`).
      for (const [filePath, listKeys] of this.fileListKeys) {
        if (!this.fileProperties.has(filePath)) continue
        for (const key of listKeys) keys.add(key)
      }
      this.observedListKeysCache = [...keys]
    }
    // Return a fresh copy: the route layer unions declared registry keys into
    // this array, so handing out the cached reference would corrupt the cache.
    return [...this.observedListKeysCache]
  }

  /** Records (or clears) which keys `normalizedPath` wrote in YAML list syntax. */
  private setListKeys(normalizedPath: string, listKeys: readonly string[]): void {
    if (listKeys.length > 0) this.fileListKeys.set(normalizedPath, new Set(listKeys))
    else this.fileListKeys.delete(normalizedPath)
  }

  /**
   * Drops the memoized observed-list-key set so the next `collectObservedListKeys()`
   * recomputes it. Called from every public entry point that mutates
   * `fileProperties` (rebuild / load / updateFile / removeFile / renameFile /
   * renameDirectory), so the cache can never serve a stale set.
   */
  private invalidateObservedListKeys(): void {
    this.nameIndex = null
    this.observedListKeysCache = null
  }

  /** Whether a filter tree contains any file ctime/mtime condition. */
  private baseFilterTouchesFileTime(node: BaseQueryNode | undefined): boolean {
    if (!node) return false
    if ('and' in node) return node.and.some((n) => this.baseFilterTouchesFileTime(n))
    if ('or' in node) return node.or.some((n) => this.baseFilterTouchesFileTime(n))
    return node.file === 'ctime' || node.file === 'mtime'
  }

  /** Recursively evaluates a Bases filter node against one file. */
  private async evaluateBaseNode(node: BaseQueryNode, filePath: string, statOf: (p: string) => Promise<FileStat | undefined>): Promise<boolean> {
    if ('and' in node) {
      for (const child of node.and) {
        if (!(await this.evaluateBaseNode(child, filePath, statOf))) return false
      }
      return true
    }
    if ('or' in node) {
      for (const child of node.or) {
        if (await this.evaluateBaseNode(child, filePath, statOf)) return true
      }
      return false
    }
    const matched = await this.evaluateBaseCondition(node, filePath, statOf)
    return node.not ? !matched : matched
  }

  /** Evaluates a single leaf condition against one file. */
  private async evaluateBaseCondition(cond: BaseQueryCondition, filePath: string, statOf: (p: string) => Promise<FileStat | undefined>): Promise<boolean> {
    if (cond.tag !== undefined) {
      const tags = this.fileTags.get(filePath)
      // Case-insensitive, matching the client's `file.hasTag` (which lowercases
      // both sides). A case-sensitive `tags.has(cond.tag)` here would silently
      // under-exclude rows whose tag differs only in case from the pushed
      // prefilter value — a match the client would have kept.
      // Nested tags count too (`a` matches `a/b`), like Obsidian's `file.hasTag`.
      const needle = cond.tag.toLowerCase()
      const has = tags ? [...tags].some((t) => {
        const own = t.toLowerCase()
        return own === needle || own.startsWith(needle + '/')
      }) : false
      // Default operator for a tag is presence; `op: 'empty'` means "not present".
      return cond.op === 'empty' ? !has : has
    }

    if (cond.path !== undefined) {
      return globMatch(filePath, cond.path)
    }

    if (cond.file !== undefined) {
      let fieldValue: string | number
      if (cond.file === 'name') {
        fieldValue = this.extractLabel(filePath)
      } else {
        const stat = await statOf(filePath)
        if (!stat) return cond.op === 'empty'
        fieldValue = cond.file === 'ctime' ? stat.ctime : stat.mtime
      }
      return this.compareScalar(fieldValue, cond.op ?? 'eq', cond.value)
    }

    if (cond.property !== undefined) {
      const propsMap = this.fileProperties.get(filePath)
      const values = propsMap?.get(cond.property) ?? propsMap?.get(cond.property.toLowerCase()) ?? []
      return this.compareProperty(values, cond.op ?? 'eq', cond.value)
    }

    return false
  }

  /** Compares a property's value list against an operator + comparison value. */
  private compareProperty(values: string[], op: BaseQueryOperator, value: string | number | boolean | undefined): boolean {
    switch (op) {
      case 'exists':
        return values.length > 0
      case 'empty':
        return values.length === 0
      case 'contains':
        if (value === undefined) return false
        return values.some((v) => v.toLowerCase().includes(String(value).toLowerCase()))
      case 'eq':
        if (value === undefined) return false
        return values.some((v) => v.toLowerCase() === String(value).toLowerCase())
      case 'neq':
        if (value === undefined) return values.length > 0
        return !values.some((v) => v.toLowerCase() === String(value).toLowerCase())
      case 'lt':
      case 'lte':
      case 'gt':
      case 'gte':
        return values.some((v) => this.compareScalar(v, op, value))
      default:
        return false
    }
  }

  /** Compares a scalar (string/number) against an operator + comparison value. */
  private compareScalar(field: string | number, op: BaseQueryOperator, value: string | number | boolean | undefined): boolean {
    if (op === 'exists') return true
    if (op === 'empty') return field === '' || field === undefined
    if (value === undefined) return false

    // Numeric comparison when both sides parse as numbers; otherwise string/date compare.
    const fieldNum = typeof field === 'number' ? field : Number(field)
    const valueNum = typeof value === 'number' ? value : Number(value)
    const bothNumeric = !Number.isNaN(fieldNum) && !Number.isNaN(valueNum)

    let cmp: number
    if (bothNumeric) {
      cmp = fieldNum - valueNum
    } else {
      cmp = String(field).toLowerCase().localeCompare(String(value).toLowerCase())
    }

    switch (op) {
      case 'eq':
        return cmp === 0
      case 'neq':
        return cmp !== 0
      case 'contains':
        return String(field).toLowerCase().includes(String(value).toLowerCase())
      case 'lt':
        return cmp < 0
      case 'lte':
        return cmp <= 0
      case 'gt':
        return cmp > 0
      case 'gte':
        return cmp >= 0
      default:
        return false
    }
  }

  /** Builds a result row with the requested column values and (optionally) file times. */
  private async buildBaseRow(
    filePath: string,
    columns: string[],
    needsStat: boolean,
    statOf: (p: string) => Promise<FileStat | undefined>,
    linkFields?: readonly string[],
  ): Promise<BaseQueryRow> {
    const propsMap = this.fileProperties.get(filePath)
    const values: Record<string, string[]> = {}
    for (const col of columns) {
      if (col.startsWith('file.')) continue
      const v = propsMap?.get(col) ?? propsMap?.get(col.toLowerCase())
      if (v) values[col] = v
    }

    const row: BaseQueryRow = {
      path: filePath,
      fileName: this.extractLabel(filePath),
      values,
    }

    // File-metadata fields that are cheap (already in the index or derivable
    // from the path) are always populated — the client's expression engine
    // reads `file.ext`/`file.folder`/`file.tags`/`file.links` from them.
    const slash = filePath.lastIndexOf('/')
    row.folder = slash === -1 ? '' : filePath.slice(0, slash)
    const basename = slash === -1 ? filePath : filePath.slice(slash + 1)
    const dot = basename.lastIndexOf('.')
    row.ext = dot > 0 ? basename.slice(dot + 1) : ''
    const tags = this.fileTags.get(filePath)
    if (tags && tags.size > 0) row.tags = Array.from(tags)
    // The link lists go out only when the base reads them (`linkFields`; undefined = an older
    // client, all three): in a well-linked vault they are most of a row's size.
    const wants = (field: string) => linkFields === undefined || linkFields.includes(field)
    if (wants('file.links')) {
      const links = this.forwardLinks.get(filePath)
      if (links && links.size > 0) row.links = Array.from(links)
    }
    if (wants('file.embeds')) {
      const embeds = this.fileEmbeds.get(filePath)
      if (embeds && embeds.size > 0) row.embeds = Array.from(embeds)
    }
    if (wants('file.backlinks')) {
      const backlinks = this.getBacklinks(filePath)
      if (backlinks.length > 0) row.backlinks = backlinks
    }

    if (needsStat) {
      const stat = await statOf(filePath)
      if (stat) {
        row.ctime = stat.ctime
        row.mtime = stat.mtime
        row.size = stat.size
      }
    }

    return row
  }

  /** Reads a file's ctime/mtime/size from disk; returns undefined when unreadable. */
  private async statFile(filePath: string): Promise<FileStat | undefined> {
    try {
      const abs = path.join(this.vaultPath, filePath)
      const stat = await fs.stat(abs)
      const birth = stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs
      return { ctime: birth, mtime: stat.mtimeMs, size: stat.size }
    } catch {
      return undefined
    }
  }

  /** Sorts rows in place by the given clauses, stable on ties (path tiebreak). */
  private sortBaseRows(rows: BaseQueryRow[], sort: BaseQuerySpec['sort']): void {
    const clauses = sort ?? []
    rows.sort((a, b) => {
      for (const clause of clauses) {
        const dir = clause.direction === 'desc' ? -1 : 1
        const cmp = this.compareRowColumn(a, b, clause.column)
        if (cmp !== 0) return cmp * dir
      }
      // Deterministic tiebreak so equal rows keep a stable order.
      return a.path.localeCompare(b.path)
    })
  }

  /** Compares two rows by one column (property or file.* field). */
  private compareRowColumn(a: BaseQueryRow, b: BaseQueryRow, column: string): number {
    const av = this.rowColumnValue(a, column)
    const bv = this.rowColumnValue(b, column)
    if (av === undefined && bv === undefined) return 0
    if (av === undefined) return 1
    if (bv === undefined) return -1

    const an = typeof av === 'number' ? av : Number(av)
    const bn = typeof bv === 'number' ? bv : Number(bv)
    if (!Number.isNaN(an) && !Number.isNaN(bn)) return an - bn
    return String(av).toLowerCase().localeCompare(String(bv).toLowerCase())
  }

  /** Resolves a column id to a comparable scalar for one row. */
  private rowColumnValue(row: BaseQueryRow, column: string): string | number | undefined {
    if (column === 'file.name' || column === 'file.basename') return row.fileName
    if (column === 'file.path') return row.path
    if (column === 'file.ctime') return row.ctime
    if (column === 'file.mtime') return row.mtime
    if (column === 'file.size') return row.size
    if (column === 'file.folder') return row.folder
    if (column === 'file.ext') return row.ext
    // Rows hold frontmatter without the optional `note.` prefix.
    const values = row.values[column.startsWith('note.') ? column.slice('note.'.length) : column]
    return values && values.length > 0 ? values[0] : undefined
  }

  /**
   * Applies a single property filter and returns the set of matching file paths.
   */
  private applyPropertyFilter(filter: import('./types.js').PropertyFilter): Set<string> {
    const keyLower = filter.key.toLowerCase()
    const valueMap = this.propertyValueIndex.get(keyLower)

    switch (filter.operator) {
      case 'exists': {
        if (!valueMap) return new Set()
        const allFiles = new Set<string>()
        for (const filePaths of valueMap.values()) {
          for (const fp of filePaths) allFiles.add(fp)
        }
        return allFiles
      }

      case 'not_exists': {
        // All indexed files MINUS those that have this property
        const allFiles = new Set<string>(this.fileProperties.keys())
        if (!valueMap) return allFiles
        for (const filePaths of valueMap.values()) {
          for (const fp of filePaths) allFiles.delete(fp)
        }
        return allFiles
      }

      case 'eq': {
        if (!valueMap || filter.value === undefined) return new Set()
        const valueLower = filter.value.toLowerCase()
        const filePaths = valueMap.get(valueLower)
        return filePaths ? new Set(filePaths) : new Set()
      }

      case 'neq': {
        if (!valueMap) {
          // Key doesn't exist for any file → all indexed files match "not equal"
          return new Set(this.fileProperties.keys())
        }
        // All files that have this key, minus those that have the specific value
        const allFilesWithKey = new Set<string>()
        for (const filePaths of valueMap.values()) {
          for (const fp of filePaths) allFilesWithKey.add(fp)
        }
        if (filter.value === undefined) return allFilesWithKey
        const valueLower = filter.value.toLowerCase()
        const matchingFiles = valueMap.get(valueLower)
        if (matchingFiles) {
          for (const fp of matchingFiles) allFilesWithKey.delete(fp)
        }
        return allFilesWithKey
      }

      case 'contains': {
        if (!valueMap || filter.value === undefined) return new Set()
        const searchLower = filter.value.toLowerCase()
        const result = new Set<string>()
        for (const [value, filePaths] of valueMap) {
          if (value.includes(searchLower)) {
            for (const fp of filePaths) result.add(fp)
          }
        }
        return result
      }

      default:
        return new Set()
    }
  }

  /**
   * Attempts to load the index from disk.
   * On success, rebuilds the reverse map from persisted forward links.
   * On failure (missing file, invalid JSON, schema mismatch), triggers a full rebuild.
   */
  async loadFromDisk(): Promise<void> {
    this.invalidateObservedListKeys()
    try {
      const raw = await fs.readFile(this.persistPath, 'utf-8')
      const parsed: unknown = JSON.parse(raw)

      if (!this.validateSchema(parsed)) {
        this.logger.warn('Link index file has invalid schema, triggering rebuild', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
        })
        await this.rebuild()
        return
      }

      const data = parsed as LinkIndexJson

      // Clear all maps
      this.forwardLinks.clear()
      this.fileEmbeds.clear()
    this.fileEmbeds.clear()
      this.backlinks.clear()
      this.fileTags.clear()
      this.fileProperties.clear()
      this.fileListKeys.clear()
      this.propertyValueIndex.clear()

      if (data.embeds === undefined) {
        // Written before `file.embeds` existed: one rebuild fills it.
        this.logger.info('Link index without embeds detected, triggering rebuild', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
        })
        await this.rebuild()
        return
      }
      if (data.tagRules !== TAG_RULES_VERSION) {
        // Built with older tag rules (hex colors in HTML attributes, link anchors): one rebuild corrects them.
        this.logger.info('Link index built with outdated tag rules, triggering rebuild', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
        })
        await this.rebuild()
        return
      }
      if (data.listProperties === undefined) {
        // Written before list syntax was tracked: one rebuild fills it.
        this.logger.info('Link index without list properties detected, triggering rebuild', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
        })
        await this.rebuild()
        return
      }
      for (const [filePath, keys] of Object.entries(data.listProperties)) {
        if (Array.isArray(keys) && keys.length > 0) this.fileListKeys.set(filePath, new Set(keys))
      }
      for (const [filePath, targets] of Object.entries(data.embeds)) {
        if (targets.length > 0) this.fileEmbeds.set(filePath, new Set(targets))
      }

      // v2: Load forward links, tags, and properties
      for (const [filePath, targets] of Object.entries(data.forwardLinks)) {
        this.forwardLinks.set(filePath, new Set(targets))
      }

      for (const [filePath, tags] of Object.entries(data.tags)) {
        if (tags.length > 0) {
          this.fileTags.set(filePath, new Set(tags))
        }
      }

      for (const [filePath, properties] of Object.entries(data.properties)) {
        const propsMap = new Map<string, string[]>()
        for (const [key, values] of Object.entries(properties)) {
          propsMap.set(key, values)
        }
        if (propsMap.size > 0) {
          this.fileProperties.set(filePath, propsMap)
        }
      }

      // Drop entries for files that no longer exist on disk before the derived
      // maps are built. The index is only kept in sync through the API hooks,
      // so anything that removed a file behind their back (a deleted folder
      // before the hook covered it, an external editor, a restored backup)
      // would otherwise keep its tags and properties in the vault metadata
      // forever — the persisted index is loaded verbatim, so a restart doesn't
      // clear it either.
      const { pruned, added } = await this.reconcileWithDisk()

      // Rebuild reverse map from forward links
      this.rebuildReverseMap()

      // Rebuild inverse property index from loaded properties
      this.rebuildPropertyValueIndex()

      this.ready = true

      if (pruned > 0) {
        this.logger.info('Pruned link index entries for files that no longer exist', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
          prunedCount: pruned,
        })
      }
      if (added > 0) {
        this.logger.info('Indexed files that appeared on disk behind the index', {
          vaultId: this.vaultId,
          vaultName: this.vaultName,
          addedCount: added,
        })
      }
      if (pruned > 0 || added > 0) {
        await this.persist()
      }

      this.logger.info('Link index loaded from disk', {
        vaultId: this.vaultId,
        vaultName: this.vaultName,
        fileCount: this.forwardLinks.size,
        version: 2,
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warn('Failed to load link index from disk, triggering rebuild', {
        vaultId: this.vaultId,
        vaultName: this.vaultName,
        error: message,
      })
      await this.rebuild()
    }
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  /**
   * Removes a path and everything indexed below it from the source-side maps
   * and the reverse map, without persisting.
   *
   * Folder paths must NOT go through normalizeLinkPath for the subtree prefix:
   * it appends `.md` to any last segment without an extension, which would turn
   * the folder `Projekte/Alpha` into `Projekte/Alpha.md` and never match. For a
   * plain file path the prefix can't match another entry, leaving a
   * single-entry removal.
   *
   * @returns The paths that were actually removed
   */
  private removeSubtree(filePath: string): Set<string> {
    const normalizedPath = normalizeLinkPath(filePath)
    const rawPath = filePath
      .replace(/\\/g, '/')
      .replace(/^(?:\.\/)+/, '')
      .replace(/^\/+/, '')
      .replace(/\/+$/, '')
    const subtreePrefix = rawPath === '' ? null : `${rawPath}/`

    const targets = new Set<string>()
    for (const indexedPath of [
      ...this.forwardLinks.keys(),
      ...this.fileTags.keys(),
      ...this.fileProperties.keys(),
    ]) {
      if (indexedPath === normalizedPath) {
        targets.add(indexedPath)
      } else if (subtreePrefix !== null && indexedPath.startsWith(subtreePrefix)) {
        targets.add(indexedPath)
      }
    }

    for (const target of targets) {
      // Reverse map first — it reads the forward links that follow it.
      this.removeFromReverseMap(target)
      this.forwardLinks.delete(target)
      this.fileEmbeds.delete(target)
      this.fileTags.delete(target)
      this.removeFromPropertyValueIndex(target)
      this.fileProperties.delete(target)
    }

    return targets
  }

  /** Records the `![[...]]` targets of one file (clears the entry when it has none). */
  private setEmbeds(normalizedPath: string, links: ParsedWikilink[]): void {
    const embeds = new Set<string>()
    for (const link of links) {
      if (link.embed && link.target !== '') embeds.add(normalizeLinkPath(link.target))
    }
    if (embeds.size > 0) this.fileEmbeds.set(normalizedPath, embeds)
    else this.fileEmbeds.delete(normalizedPath)
  }

  /**
   * Parses one file's content into the source-side maps (forward links, tags,
   * properties). The derived maps (`backlinks`, `propertyValueIndex`) are left
   * alone — callers that run this over many files rebuild those once at the
   * end instead of patching them per file.
   */
  private indexFileContent(normalizedPath: string, content: string, isCanvas: boolean): void {
    if (isCanvas) {
      // Canvas files: file references only, no tags or properties.
      const targets = new Set<string>()
      for (const ref of extractCanvasFileRefs(content)) {
        targets.add(normalizeLinkPath(ref))
      }
      this.forwardLinks.set(normalizedPath, targets)
      this.fileEmbeds.delete(normalizedPath)
      this.fileTags.delete(normalizedPath)
      this.fileProperties.delete(normalizedPath)
      return
    }

    const targets = new Set<string>()
    const parsedLinks = extractWikilinks(content)
    for (const link of parsedLinks) {
      if (link.target === '') continue
      targets.add(normalizeLinkPath(link.target))
    }
    this.forwardLinks.set(normalizedPath, targets)
    this.setEmbeds(normalizedPath, parsedLinks)

    const { properties, listKeys } = extractPropertiesDetailed(content)
    this.setListKeys(normalizedPath, listKeys)
    if (Object.keys(properties).length > 0) {
      this.fileProperties.set(normalizedPath, new Map(Object.entries(properties)))
    } else {
      this.fileProperties.delete(normalizedPath)
    }

    // Tags: inline + frontmatter, Obsidian-compatible
    const allTags = new Set(extractTags(content))
    for (const fmTag of extractFrontmatterTags(properties)) {
      allTags.add(fmTag)
    }
    if (allTags.size > 0) {
      this.fileTags.set(normalizedPath, allTags)
    } else {
      this.fileTags.delete(normalizedPath)
    }
  }

  /**
   * Brings the loaded index in line with the vault directory: removes entries
   * whose file is gone and indexes files that are not in the index yet (copied
   * in or restored from a backup while the index was not looking).
   * Only source-side maps are pruned — `backlinks` keys are link *targets*,
   * which legitimately point at files that don't exist (broken wikilinks).
   *
   * @returns Number of pruned and of newly indexed file entries
   */
  private async reconcileWithDisk(): Promise<{ pruned: number; added: number }> {
    const existing = new Map<string, string>()
    const unreadableDirs: string[] = []
    for (const absoluteFilePath of await this.findMarkdownFiles(this.vaultPath, unreadableDirs)) {
      existing.set(normalizeLinkPath(this.toRelativePath(absoluteFilePath)), absoluteFilePath)
    }

    // An empty walk of a non-empty index means the vault directory was
    // unreadable or temporarily unmounted, not that every note was deleted —
    // keep the index rather than wiping it.
    if (existing.size === 0) return { pruned: 0, added: 0 }

    const stale = new Set<string>()
    for (const indexedPath of [
      ...this.forwardLinks.keys(),
      ...this.fileTags.keys(),
      ...this.fileProperties.keys(),
    ]) {
      // A folder that could not be listed (EPERM/EBUSY from a virus scanner or sync client) says
      // nothing about its files: only a readable folder proves a note is gone.
      if (!existing.has(indexedPath) && !unreadableDirs.some((dir) => dir === '' || indexedPath.startsWith(`${dir}/`))) {
        stale.add(indexedPath)
      }
    }

    for (const indexedPath of stale) {
      this.forwardLinks.delete(indexedPath)
      this.fileEmbeds.delete(indexedPath)
      this.fileTags.delete(indexedPath)
      this.fileProperties.delete(indexedPath)
    }

    let added = 0
    for (const [normalizedPath, absoluteFilePath] of existing) {
      // forwardLinks holds an entry for every indexed file, even one without links.
      if (this.forwardLinks.has(normalizedPath)) continue
      try {
        const content = await fs.readFile(absoluteFilePath, 'utf-8')
        this.indexFileContent(normalizedPath, content, absoluteFilePath.endsWith('.canvas'))
        added++
      } catch (error) {
        this.logger.warn('Skipping unreadable file while indexing new files', {
          file: normalizedPath,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    return { pruned: stale.size, added }
  }

  /**
   * Recursively finds all .md and .canvas files in the given directory.
   * Skips unreadable directories (logs warning, continues).
   */
  private async findMarkdownFiles(dirPath: string, unreadableDirs?: string[]): Promise<string[]> {
    const results: string[] = []

    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true })

      for (const entry of entries) {
        const fullPath = path.join(dirPath, entry.name)

        if (entry.isDirectory()) {
          // Skip hidden directories (.obsidian, .slatebase, etc.) — like Obsidian
          if (entry.name.startsWith('.')) continue
          const subFiles = await this.findMarkdownFiles(fullPath, unreadableDirs)
          results.push(...subFiles)
        } else if (entry.isFile() && (entry.name.endsWith('.md') || entry.name.endsWith('.canvas'))) {
          // Skip hidden files (dot-prefixed)
          if (entry.name.startsWith('.')) continue
          results.push(fullPath)
        }
      }
    } catch (error) {
      unreadableDirs?.push(this.toRelativePath(dirPath))
      const message = error instanceof Error ? error.message : String(error)
      this.logger.warn('Failed to read directory during rebuild', {
        directory: dirPath,
        error: message,
      })
    }

    return results
  }

  /**
   * Converts an absolute file path to a vault-relative path with forward slashes.
   */
  private toRelativePath(absoluteFilePath: string): string {
    return path.relative(this.vaultPath, absoluteFilePath).replace(/\\/g, '/')
  }

  /**
   * Rebuilds the reverse map (backlinks) from the forward links map.
   */
  private rebuildReverseMap(): void {
    this.nameIndex = null
    this.backlinks.clear()

    for (const [source, targets] of this.forwardLinks) {
      for (const target of targets) {
        const sources = this.backlinks.get(target)
        if (sources) {
          sources.add(source)
        } else {
          this.backlinks.set(target, new Set([source]))
        }
      }
    }
  }

  /**
   * Removes a file's entries from the reverse map.
   * Called before updating or removing a file's forward links.
   */
  private removeFromReverseMap(filePath: string): void {
    const oldTargets = this.forwardLinks.get(filePath)
    if (!oldTargets) return

    for (const target of oldTargets) {
      const sources = this.backlinks.get(target)
      if (sources) {
        sources.delete(filePath)
        if (sources.size === 0) {
          this.backlinks.delete(target)
        }
      }
    }
  }

  /**
   * Rebuilds the inverse property index from fileProperties.
   * Called after rebuild() and loadFromDisk() populate fileProperties.
   */
  private rebuildPropertyValueIndex(): void {
    this.propertyValueIndex.clear()

    for (const [filePath, propsMap] of this.fileProperties) {
      for (const [key, values] of propsMap) {
        const keyLower = key.toLowerCase()
        let valueMap = this.propertyValueIndex.get(keyLower)
        if (!valueMap) {
          valueMap = new Map()
          this.propertyValueIndex.set(keyLower, valueMap)
        }
        for (const value of values) {
          const valueLower = value.toLowerCase()
          const filePaths = valueMap.get(valueLower)
          if (filePaths) {
            filePaths.add(filePath)
          } else {
            valueMap.set(valueLower, new Set([filePath]))
          }
        }
      }
    }
  }

  /**
   * Adds a file's properties to the inverse property index.
   */
  private addToPropertyValueIndex(filePath: string, properties: Record<string, string[]>): void {
    for (const [key, values] of Object.entries(properties)) {
      const keyLower = key.toLowerCase()
      let valueMap = this.propertyValueIndex.get(keyLower)
      if (!valueMap) {
        valueMap = new Map()
        this.propertyValueIndex.set(keyLower, valueMap)
      }
      for (const value of values) {
        const valueLower = value.toLowerCase()
        const filePaths = valueMap.get(valueLower)
        if (filePaths) {
          filePaths.add(filePath)
        } else {
          valueMap.set(valueLower, new Set([filePath]))
        }
      }
    }
  }

  /**
   * Removes a file's entries from the inverse property index.
   * Called before updating or removing a file's properties.
   */
  private removeFromPropertyValueIndex(filePath: string): void {
    const propsMap = this.fileProperties.get(filePath)
    if (!propsMap) return

    for (const [key, values] of propsMap) {
      const keyLower = key.toLowerCase()
      const valueMap = this.propertyValueIndex.get(keyLower)
      if (!valueMap) continue

      for (const value of values) {
        const valueLower = value.toLowerCase()
        const filePaths = valueMap.get(valueLower)
        if (filePaths) {
          filePaths.delete(filePath)
          if (filePaths.size === 0) {
            valueMap.delete(valueLower)
          }
        }
      }

      if (valueMap.size === 0) {
        this.propertyValueIndex.delete(keyLower)
      }
    }
  }

  /**
   * Persists the index to disk as JSON v2 using atomic write (temp → rename).
   * On failure, logs error and keeps in-memory index intact.
   */
  private async persist(): Promise<void> {
    // One write at a time, snapshot taken inside the lock: two overlapping saves could otherwise
    // rename an older snapshot over a newer one and lose the newer state on disk.
    await this.persistMutex.runExclusive(() => this.persistNow())
  }

  private async persistNow(): Promise<void> {
    let tempPath: string | undefined
    try {
      const data: LinkIndexJsonV2 = {
        version: 2,
        updatedAt: new Date().toISOString(),
        forwardLinks: this.serializeForwardLinks(),
        tags: this.serializeTags(),
        properties: this.serializeProperties(),
        embeds: Object.fromEntries(Array.from(this.fileEmbeds, ([k, v]) => [k, Array.from(v)])),
        tagRules: TAG_RULES_VERSION,
        listProperties: Object.fromEntries(
          Array.from(this.fileListKeys)
            .filter(([k]) => this.fileProperties.has(k))
            .map(([k, v]) => [k, Array.from(v)]),
        ),
      }

      const json = JSON.stringify(data, null, 2)

      // Ensure directory exists
      const dir = path.dirname(this.persistPath)
      await fs.mkdir(dir, { recursive: true })

      // Atomic write: temp file → rename
      tempPath = `${this.persistPath}.${crypto.randomBytes(8).toString('hex')}.tmp`
      await fs.writeFile(tempPath, json, 'utf-8')
      await fs.rename(tempPath, this.persistPath)
    } catch (error) {
      if (tempPath !== undefined) await fs.rm(tempPath, { force: true }).catch(() => undefined)
      const message = error instanceof Error ? error.message : String(error)
      this.logger.error('Failed to persist link index', {
        vaultId: this.vaultId,
        vaultName: this.vaultName,
        error: message,
      })
    }
  }

  /**
   * Serializes the forward links map to a plain object for JSON persistence.
   */
  private serializeForwardLinks(): Record<string, string[]> {
    const result: Record<string, string[]> = {}
    for (const [filePath, targets] of this.forwardLinks) {
      result[filePath] = Array.from(targets)
    }
    return result
  }

  /**
   * Serializes the file tags map to a plain object for JSON persistence.
   */
  private serializeTags(): Record<string, string[]> {
    const result: Record<string, string[]> = {}
    for (const [filePath, tags] of this.fileTags) {
      result[filePath] = Array.from(tags)
    }
    return result
  }

  /**
   * Serializes the file properties map to a plain object for JSON persistence.
   */
  private serializeProperties(): Record<string, Record<string, string[]>> {
    const result: Record<string, Record<string, string[]>> = {}
    for (const [filePath, propsMap] of this.fileProperties) {
      const props: Record<string, string[]> = {}
      for (const [key, values] of propsMap) {
        props[key] = values
      }
      result[filePath] = props
    }
    return result
  }

  /**
   * Validates that a parsed JSON value conforms to a supported schema (v1 or v2).
   */
  private validateSchema(data: unknown): data is LinkIndexJson {
    if (data === null || typeof data !== 'object') return false

    const obj = data as Record<string, unknown>

    // Check version field
    if (typeof obj['version'] !== 'number') return false
    if (obj['version'] !== 2) return false

    // Check updatedAt field
    if (typeof obj['updatedAt'] !== 'string') return false

    // Check forwardLinks field
    if (obj['forwardLinks'] === null || typeof obj['forwardLinks'] !== 'object') return false

    const forwardLinks = obj['forwardLinks'] as Record<string, unknown>

    // Validate each entry: key is string, value is string[]
    for (const [key, value] of Object.entries(forwardLinks)) {
      if (typeof key !== 'string') return false
      if (!Array.isArray(value)) return false
      for (const item of value) {
        if (typeof item !== 'string') return false
      }
    }

    if (obj['tags'] === null || typeof obj['tags'] !== 'object') return false
    if (obj['properties'] === null || typeof obj['properties'] !== 'object') return false

    return true
  }

  /**
   * Extracts a display label from a file path.
   * Returns the filename without path and without .md extension.
   */
  private extractLabel(filePath: string): string {
    const basename = filePath.split('/').pop() ?? filePath
    return basename.endsWith('.md') ? basename.slice(0, -3) : basename
  }
}
