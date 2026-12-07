import { type ReactNode, type PointerEvent as ReactPointerEvent, Fragment, createContext, createElement, useMemo, useState, useEffect, useContext, useId } from 'react'
import { translateNow } from '../i18n'
import { isPropertiesCollapsed, setPropertiesCollapsed } from '../utils/propertiesCollapse'
import { resolveMarkdownLinkTarget } from '../utils/internalLink'
import { scrollToHeadingAnchor, scrollToBlockAnchor } from '../utils/scrollToAnchor'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkFrontmatter from 'remark-frontmatter'
import { parse as parseYaml } from 'yaml'
import { useHighlighter } from './highlight-loader'
import DOMPurify from 'dompurify'
import {
  Hash, Pencil as PencilIcon, Info, Lightbulb, AlertTriangle, Zap, Bug, List as ListIcon,
  Quote, Check, HelpCircle, X as XIcon, ClipboardList,
  FileText, FolderOpen, Copy, ExternalLink,
} from 'lucide-react'
import type { Plugin } from 'unified'
import type { Root, RootContent, PhrasingContent, AlignType } from 'mdast'
import type { DirectoryTree } from '../types'
import { AppContext } from '../state'
import { FeatureContext } from '../state/featureContext'
import { requestHoverPreview, dismissHoverPreview } from '../plugins/compat/hover-link-bus'
import { resolveWikilinkTargetWithAlternatives } from '../plugins/link-resolver'
import { getAliasMapSnapshot } from '../state/aliasStore'
import { shouldEmbedWebUrl } from '../hooks/useWebEmbed'
import { useLongPress } from '../hooks/useLongPress'
import { EmbeddedWebFrame } from './EmbeddedWebFrame'
import { warnOnce } from '../plugins/compat/log'
import { remarkWikilink, remarkEmbed, remarkCallout, remarkTag, remarkBreaks, remarkBlockRef, remarkPreserveTableCodeEscapes, remarkMath, remarkFootnotes, remarkHighlight, getFootnoteEntries, createAnchorTracker } from '../plugins'
import type { WikilinkNode, EmbedNode, CalloutNode, TagNode, FootnoteEntry, NumberedFootnoteReference, HighlightNode } from '../plugins'
import { INLINE_HTML_OPEN_TAG_RE, INLINE_HTML_CLOSE_TAG_RE, parseInlineHtmlAttrs, parseStyleString } from '../plugins/inline-html'
import { PdfViewer } from './BinaryViewer'
import { MermaidRenderer } from './MermaidRenderer'
import { MathRenderer } from './MathRenderer'
import { BasesEmbed } from './bases/BasesEmbed'
import { SearchEmbed } from './SearchEmbed'
import { usePublicEmbeds } from '../public-share/PublicEmbedContext'
import { embedRef, parsePublicVaultId, publicAssetUrl } from '../public-share/publicVault'
import { findEmbedCreatorForTarget, getLinktextExtension, mountRegisteredEmbed, type EmbedCreator, type EmbedContext } from '../plugins/compat/embed-registry'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { buildTFileFromPath } from '../plugins/compat/plugin-event-bridge'
import { buildPluginMenuItems } from '../plugins/compat/plugin-menu-bridge'
import { revealInExplorer } from '../state/fileNavigation'
import { useAppConfigValue } from '../state/vaultAppConfigStore'
import { applyPropertiesInDocument } from './viewModeProperties'
import { HoverPreviewProperties } from './HoverPreviewProperties'
import type { IApiClient } from '../api'

/**
 * Mapping of callout types to their Lucide icon component and CSS color token.
 * Unknown types fall back to 'note' configuration.
 * Validates: Requirement 7.1, 7.6
 */
const CALLOUT_TYPE_MAP: Record<string, { icon: typeof PencilIcon; colorToken: string }> = {
  note:     { icon: PencilIcon,    colorToken: '--callout-note' },
  info:     { icon: Info,          colorToken: '--callout-info' },
  tip:      { icon: Lightbulb,     colorToken: '--callout-tip' },
  warning:  { icon: AlertTriangle, colorToken: '--callout-warning' },
  danger:   { icon: Zap,           colorToken: '--callout-danger' },
  bug:      { icon: Bug,           colorToken: '--callout-bug' },
  example:  { icon: ListIcon,      colorToken: '--callout-example' },
  quote:    { icon: Quote,         colorToken: '--callout-quote' },
  success:  { icon: Check,         colorToken: '--callout-success' },
  question: { icon: HelpCircle,    colorToken: '--callout-question' },
  failure:  { icon: XIcon,         colorToken: '--callout-failure' },
  abstract: { icon: ClipboardList, colorToken: '--callout-abstract' },
}

/**
 * Props for the ViewMode (Markdown renderer) component.
 */
export interface ViewModeProps {
  content: string
  vaultId: string
  directoryTree: DirectoryTree | null
  onInternalLinkClick?: (targetPath: string) => void
  onTagClick?: (tag: string) => void
  token?: string
  /** Vault-relative path of the note being rendered — what `this` refers to in an embedded base. */
  sourcePath?: string
  /**
   * Lets the reading view show the properties through the same editor as Live Preview
   * (plugin widgets included). Without it the properties are a plain table.
   */
  propertiesEditing?: ReadingPropertiesEditing
}

/** What the reading view's properties block needs to edit and save the note's frontmatter. */
export interface ReadingPropertiesEditing {
  apiClient: IApiClient
  hasWriteAccess: boolean
  /** Receives the full new note text after an edit (and the old one if saving failed). */
  onContentChange: (content: string) => void
}

interface ReadingPropertiesContextValue extends ReadingPropertiesEditing {
  content: string
  vaultId: string
  filePath: string
}

const ReadingPropertiesContext = createContext<ReadingPropertiesContextValue | null>(null)

/** The properties block of the reading view: the shared editor when editing is wired up, else a table. */
function ReadingProperties({ fallback }: { fallback: ReactNode }): ReactNode {
  const ctx = useContext(ReadingPropertiesContext)
  if (!ctx) return fallback
  return createElement(HoverPreviewProperties, {
    content: ctx.content,
    vaultId: ctx.vaultId,
    filePath: ctx.filePath,
    apiClient: ctx.apiClient,
    hasWriteAccess: ctx.hasWriteAccess,
    // The reading view shows the properties, it does not edit them.
    readOnly: true,
    onContentChange: ctx.onContentChange,
  })
}

/** The note a rendered base is embedded in (`this` in its filters); undefined when ViewMode has no `sourcePath`. */
const HostPathContext = createContext<string | undefined>(undefined)

/**
 * Resolves a wikilink target against the DirectoryTree, with deterministic
 * disambiguation when multiple files share the target name (same folder as
 * `sourcePath`, then shortest path, then alphabetical — see `resolveAmbiguousMatch`
 * in `link-resolver.ts`). Returns the file's relative path, or null if not found.
 *
 * Thin wrapper around `resolveWikilinkTargetWithAlternatives` kept for backward
 * compatibility with existing imports of `resolveWikilinkTarget` from this module;
 * rendering call sites that need the alternative-count for tooltips (Requirement 6.6)
 * call `resolveWikilinkTargetWithAlternatives` directly instead.
 *
 * Validates: Requirements 6.1, 6.6
 */
// eslint-disable-next-line react-refresh/only-export-components
export function resolveWikilinkTarget(target: string, tree: DirectoryTree | null, sourcePath?: string): string | null {
  return resolveWikilinkTargetWithAlternatives(target, tree, sourcePath)?.resolved.path ?? null
}

/**
 * Builds the `title` tooltip hint for an ambiguous link resolution (Requirement 6.6).
 * Returns undefined for unresolved or unambiguous links (no tooltip needed).
 */
function ambiguityTitle(
  resolution: { resolved: { path: string }; alternativeCount: number } | null,
): string | undefined {
  if (!resolution || resolution.alternativeCount === 0) return undefined
  const suffix = resolution.alternativeCount === 1 ? translateNow('commonUi.c_vm_oneMore') : translateNow('commonUi.c_vm_manyMore')
  return translateNow('commonUi.c_vm_resolves', { path: resolution.resolved.path, n: resolution.alternativeCount, suffix: suffix })
}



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
function createSafePipeline(content: string, strictLineBreaks = false): Root {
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

/**
 * ViewMode renders Markdown content as formatted React elements.
 *
 * Features:
 * - Headings (H1–H6) as collapsible <details>/<summary> sections (default expanded)
 * - Text formatting (bold, italic, strikethrough, inline code)
 * - Ordered/unordered lists and task lists (non-interactive checkboxes)
 * - Code blocks with highlight.js syntax highlighting
 * - GFM tables, blockquotes, horizontal rules
 * - GFM footnotes as numbered markers linked to a footnote list below the note
 * - Wikilinks [[target]] and [[target|display]] with resolution against DirectoryTree
 * - Obsidian embeds ![[file]], callouts > [!type], and inline tags #tag
 * - Standard Markdown links with external/internal/broken classification
 * - Invalid/unparsable syntax rendered as plain text without crashing
 *
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 11.5, 11.6
 */
export function ViewMode({ content, vaultId, directoryTree, onInternalLinkClick, onTagClick, token, sourcePath, propertiesEditing }: ViewModeProps) {
  const strictLineBreaks = useAppConfigValue('strictLineBreaks')
  const rightToLeft = useAppConfigValue('rightToLeft')
  const propertiesInDocument = useAppConfigValue('propertiesInDocument')
  const rendered = useMemo(() => {
    try {
      const tree = createSafePipeline(content, strictLineBreaks)
      applyPropertiesInDocument(tree, propertiesInDocument)
      const anchorTracker = createAnchorTracker()

      return renderRoot(tree, vaultId, directoryTree, onInternalLinkClick, onTagClick, token, anchorTracker)
    } catch {
      // Req 5.7: Invalid/unparsable syntax rendered as plain text without crashing
      return createElement('pre', { className: 'view-mode-fallback' }, content)
    }
  }, [content, strictLineBreaks, propertiesInDocument, vaultId, directoryTree, onInternalLinkClick, onTagClick, token])

  // After DOM render, run registered code block processors (Dataview, Tasks, etc.)
  // Uses a unique data attribute to find the container after mount.
  const viewModeId = useId()
  useEffect(() => {
    const el = document.querySelector(`[data-viewmode-id="${viewModeId}"]`) as HTMLElement | null
    if (!el) return
    let cancelled = false
    import('../plugins/compat/code-block-processor-registry').then(({ processCodeBlocks, runPostProcessors, cleanupRenderChildren }) => {
      if (cancelled) return
      cleanupRenderChildren()
      // `content` is passed so ctx.getSectionInfo() can map rendered code blocks
      // back to their line range in the source.
      processCodeBlocks(el, '', null, content)
      runPostProcessors(el, '')
    }).catch(() => {
      // Code block processor registry not available — no-op
    })
    return () => {
      cancelled = true
      import('../plugins/compat/code-block-processor-registry').then(({ cleanupRenderChildren }) => {
        cleanupRenderChildren()
      }).catch(() => {})
    }
    // `content` changes in lockstep with `rendered`, so listing it adds no extra
    // runs; `viewModeId` is stable across renders.
  }, [rendered, content, viewModeId])

  // Hover previews for internal links. Delegated on the container rather than
  // bound per link, so the resolved path travels via a data attribute instead of
  // through every render function's signature.
  useEffect(() => {
    const el = document.querySelector(`[data-viewmode-id="${viewModeId}"]`) as HTMLElement | null
    if (!el) return

    const linkUnder = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof Element)) return null
      const link = target.closest('a[data-link-path]')
      return link instanceof HTMLElement ? link : null
    }

    const onOver = (e: MouseEvent): void => {
      const link = linkUnder(e.target)
      const path = link?.dataset['linkPath']
      if (!link || !path) return
      requestHoverPreview({ linkPath: path, targetEl: link, source: 'internal-link' })
    }
    const onOut = (e: MouseEvent): void => {
      if (linkUnder(e.target)) dismissHoverPreview()
    }

    el.addEventListener('mouseover', onOver)
    el.addEventListener('mouseout', onOut)
    return () => {
      el.removeEventListener('mouseover', onOver)
      el.removeEventListener('mouseout', onOut)
    }
  }, [rendered, viewModeId])

  // Link context menu — delegated the same way as the hover preview above.
  // Internal links (carrying `data-link-path`) get Obsidian's `file-menu`
  // (source: 'link-context-menu'); external links get `url-menu`. A link
  // with neither (a same-page `[[#Heading]]`/`[[#^block]]` link, which has
  // no file target) is left to the browser's default handling.
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  // Touch: only links get a long-press menu; a hold on plain text stays with the native text selection.
  const linkLongPress = useLongPress({ dispatchOnTarget: true })
  const onLinkPointerDown = (e: ReactPointerEvent<Element>): void => {
    if (!(e.target instanceof Element) || !e.target.closest('a[data-link-path], a.view-mode-link--external')) return
    // A note embedded in this one renders its own ViewMode, which arms its own timer: leave its links to it.
    if (e.target.closest('[data-viewmode-id]') !== e.currentTarget) return
    linkLongPress.onPointerDown(e)
  }
  useEffect(() => {
    const el = document.querySelector(`[data-viewmode-id="${viewModeId}"]`) as HTMLElement | null
    if (!el) return

    const onContextMenu = (e: MouseEvent): void => {
      if (!(e.target instanceof Element)) return

      const internalLink = e.target.closest('a[data-link-path]')
      if (internalLink instanceof HTMLElement) {
        const path = internalLink.dataset['linkPath']
        if (!path) return
        e.preventDefault()
        const file = buildTFileFromPath(path)
        setContextMenu({
          x: e.clientX, y: e.clientY,
          items: [
            { id: 'open', label: translateNow('commonUi.c_vm_open'), icon: <FileText size={14} />, run: () => onInternalLinkClick?.(path) },
            { id: 'reveal', label: 'Im Explorer zeigen', icon: <FolderOpen size={14} />, run: () => revealInExplorer(path) },
            { id: 'copy', label: 'Link kopieren', icon: <Copy size={14} />, run: () => { void navigator.clipboard.writeText(path).catch(() => {}) } },
            ...buildPluginMenuItems('file-menu', [file, 'link-context-menu'], 'view-mode-link-menu'),
          ],
        })
        return
      }

      const externalLink = e.target.closest('a.view-mode-link--external')
      if (externalLink instanceof HTMLAnchorElement) {
        e.preventDefault()
        const url = externalLink.href
        setContextMenu({
          x: e.clientX, y: e.clientY,
          items: [
            { id: 'open', label: translateNow('commonUi.c_vm_openLink'), icon: <ExternalLink size={14} />, run: () => window.open(url, '_blank', 'noopener,noreferrer') },
            { id: 'copy', label: 'Link kopieren', icon: <Copy size={14} />, run: () => { void navigator.clipboard.writeText(url).catch(() => {}) } },
            ...buildPluginMenuItems('url-menu', [url], 'view-mode-url-menu'),
          ],
        })
      }
    }

    el.addEventListener('contextmenu', onContextMenu)
    return () => el.removeEventListener('contextmenu', onContextMenu)
  }, [rendered, viewModeId, onInternalLinkClick])

  const readingProperties = useMemo<ReadingPropertiesContextValue | null>(
    () => (propertiesEditing && sourcePath !== undefined ? { ...propertiesEditing, content, vaultId, filePath: sourcePath } : null),
    [propertiesEditing, sourcePath, content, vaultId],
  )

  return createElement(Fragment, null,
    createElement(HostPathContext.Provider, { value: sourcePath },
      // Always provided, so a note embedded in this one does not inherit this note's editor.
      createElement(ReadingPropertiesContext.Provider, { value: readingProperties },
        createElement('article', {
          className: 'view-mode',
          'aria-label': 'Markdown-Ansicht',
          'data-viewmode-id': viewModeId,
          ...linkLongPress,
          onPointerDown: onLinkPointerDown,
          // app.json `rightToLeft`
          ...(rightToLeft ? { dir: 'rtl' } : {}),
        }, rendered),
      ),
    ),
    contextMenu && createElement(ContextMenu, {
      x: contextMenu.x,
      y: contextMenu.y,
      items: contextMenu.items,
      onClose: () => setContextMenu(null),
      onSelect: () => setContextMenu(null),
    }),
  )
}

/**
 * Props for the NoteEmbed component.
 */
interface NoteEmbedProps {
  vaultId: string
  filePath: string
  target: string
  heading: string | null
  blockRef: string | null
  directoryTree: DirectoryTree | null
  token?: string
  embedDepth: number
}

/**
 * Component that fetches and renders an embedded note's Markdown content.
 * Supports heading-based section filtering (e.g. ![[note#heading]]).
 * Supports block-ref filtering (e.g. ![[note#^block-id]]).
 * Respects MAX_EMBED_DEPTH to prevent infinite recursion.
 */
function NoteEmbed({ vaultId, filePath, target, heading, blockRef, directoryTree, token, embedDepth: _embedDepth }: NoteEmbedProps) {  
  const [noteContent, setNoteContent] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const appContext = useContext(AppContext)
  const apiClient = appContext?.apiClient ?? null

  // On a public share the server already resolved this embed (including the heading/block excerpt),
  // so nothing is fetched and nothing is excerpted again.
  const publicEmbeds = usePublicEmbeds()
  const isPublic = parsePublicVaultId(vaultId) !== null
  const ref = embedRef(target, heading, blockRef)
  const publicEmbed = isPublic && publicEmbeds !== null && Object.hasOwn(publicEmbeds, ref) ? publicEmbeds[ref] : undefined

  useEffect(() => {
    if (isPublic) return
    if (!apiClient) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setError(translateNow('commonUi.c_vm_noApi'))
      return
    }

    let cancelled = false

    apiClient.fetchFileContent(vaultId, filePath)
      .then(file => {
        if (cancelled) return
        let content = file.content

        // If a blockRef is specified, extract only that block
        if (blockRef && content) {
          const extracted = extractBlockById(content, blockRef)
          if (extracted !== null) {
            content = extracted
          } else {
            setError(`Block nicht gefunden: ^${blockRef}`)
            return
          }
        } else if (heading && content) {
          // If a heading is specified, extract only that section
          content = extractHeadingSection(content, heading)
        }

        setNoteContent(content)
      })
      .catch(() => {
        if (cancelled) return
        setError(`Fehler beim Laden: ${target}`)
      })

    return () => { cancelled = true }
  }, [apiClient, isPublic, vaultId, filePath, heading, blockRef, target])

  const shownError = isPublic ? (publicEmbed?.kind === 'note' ? null : publicEmbedUnavailable()) : error
  const shownContent = isPublic ? (publicEmbed?.kind === 'note' ? publicEmbed.markdown : null) : noteContent

  if (shownError) {
    return createElement('span', { className: 'view-mode-embed view-mode-embed--missing' }, shownError)
  }

  if (shownContent === null) {
    return createElement('span', { className: 'view-mode-embed view-mode-embed--note' },
      createElement('span', { className: 'view-mode-embed-loading' }, 'Laden…')
    )
  }

  // Render the embedded note content using ViewMode (recursive)
  return createElement('div', { className: 'view-mode-embed view-mode-embed--note' },
    createElement('span', { className: 'view-mode-embed-header' },
      createElement('span', { className: 'view-mode-embed-title' }, target)
    ),
    createElement(ViewMode, {
      content: shownContent,
      vaultId,
      directoryTree,
      token,
      // `this` in a base inside the embedded note is that note, not the one embedding it.
      sourcePath: filePath,
    })
  )
}

/**
 * Props for the RegisteredEmbed component.
 */
interface RegisteredEmbedProps {
  filePath: string
  target: string
  heading: string | null
  blockRef: string | null
  creator: EmbedCreator
}

/**
 * Renders an embed by delegating to a plugin-registered creator from
 * app.embedRegistry (see ../plugins/compat/embed-registry.ts) instead of
 * the built-in image/PDF/note pipeline — e.g. Supernote's `.note` embeds or
 * PDF++'s overridden PDF embeds. Mounts the plugin's Component into a plain
 * container div on mount, and unloads it on unmount/target change.
 */
function RegisteredEmbed({ filePath, target, heading, blockRef, creator }: RegisteredEmbedProps) {
  // A state-backed callback ref (not a ref object) — the effect below needs
  // to re-run once the container div actually exists, and a plain ref's
  // `.current` read during render is what react-hooks/refs flags; setState
  // as the ref sidesteps that while still triggering the effect on mount.
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!containerEl) return

    const context: EmbedContext = {
      app: (window as unknown as { app?: unknown }).app,
      containerEl,
      linktext: target,
      sourcePath: '',
      showInline: true,
      displayMode: true,
    }
    // Obsidian's subpath convention: `#heading` or `#^block-id`, including
    // the leading `#` — heading and blockRef are mutually exclusive (see
    // embedFromMarkdown in ../plugins/embed/mdast-util.ts).
    const subpath = blockRef ? `#^${blockRef}` : heading ? `#${heading}` : undefined
    const component = mountRegisteredEmbed(creator, context, filePath, subpath)

    return () => {
      component?.unload?.()
    }
  }, [containerEl, filePath, target, heading, blockRef, creator])

  return createElement('div', {
    ref: setContainerEl,
    className: 'view-mode-embed view-mode-embed--plugin',
  })
}

/**
 * Extracts the content under a specific heading from Markdown text.
 * Returns all content from the heading until the next heading of same or higher level.
 * If the heading is not found, returns the full content.
 */
function extractHeadingSection(content: string, heading: string): string {
  const lines = content.split('\n')
  const headingLower = heading.toLowerCase().trim()

  let startIndex = -1
  let startLevel = 0

  // Find the target heading
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const match = line.match(/^(#{1,6})\s+(.+)$/)
    if (match) {
      const level = match[1]!.length
      const text = match[2]!.trim().toLowerCase()
      if (text === headingLower) {
        startIndex = i
        startLevel = level
        break
      }
    }
  }

  if (startIndex === -1) return content

  // Find the end: next heading of same or higher level
  let endIndex = lines.length
  for (let i = startIndex + 1; i < lines.length; i++) {
    const line = lines[i]!
    const match = line.match(/^(#{1,6})\s+/)
    if (match && match[1]!.length <= startLevel) {
      endIndex = i
      break
    }
  }

  return lines.slice(startIndex, endIndex).join('\n')
}

/**
 * Extracts the block (paragraph, list item, or heading section) identified by a block-id marker.
 * Looks for lines ending with ` ^{blockId}` and returns the block content.
 * Returns null if the block is not found.
 * Validates: Requirements 20.3, 20.4
 */
function extractBlockById(content: string, blockId: string): string | null {
  const marker = ` ^${blockId}`
  const lines = content.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.endsWith(marker)) {
      // Check if this is a heading — return the heading section
      const headingMatch = line.match(/^(#{1,6})\s+/)
      if (headingMatch) {
        const level = headingMatch[1]!.length
        // Find end of heading section
        let endIndex = lines.length
        for (let j = i + 1; j < lines.length; j++) {
          const nextLine = lines[j]!
          const nextMatch = nextLine.match(/^(#{1,6})\s+/)
          if (nextMatch && nextMatch[1]!.length <= level) {
            endIndex = j
            break
          }
        }
        // Return heading line (without marker) + body
        const headingLine = line.slice(0, line.length - marker.length)
        return [headingLine, ...lines.slice(i + 1, endIndex)].join('\n')
      }

      // Check if this is a list item — find the complete list item
      if (line.match(/^\s*[-*+]\s/) || line.match(/^\s*\d+[.)]\s/)) {
        // Return just this line without the marker
        return line.slice(0, line.length - marker.length)
      }

      // Regular paragraph — find the paragraph boundaries
      // Look backwards for the start of the paragraph (first blank line or start of content)
      let startIdx = i
      for (let j = i - 1; j >= 0; j--) {
        const prevLine = lines[j]!
        if (prevLine.trim() === '' || prevLine.match(/^(#{1,6})\s+/) || prevLine.match(/^\s*[-*+]\s/) || prevLine.match(/^\s*\d+[.)]\s/)) {
          break
        }
        startIdx = j
      }

      // Return the paragraph lines, stripping the marker from the last line
      const paragraphLines = lines.slice(startIdx, i + 1)
      const lastLine = paragraphLines[paragraphLines.length - 1]!
      paragraphLines[paragraphLines.length - 1] = lastLine.slice(0, lastLine.length - marker.length)
      return paragraphLines.join('\n')
    }
  }

  return null
}

/**
 * Renders the root MDAST node, grouping content under collapsible heading sections.
 * Req 5.2: Headings as collapsible sections with content until next same-or-higher heading.
 */
function renderRoot(
  root: Root,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick?: (targetPath: string) => void,
  onTagClick?: (tag: string) => void,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>
): ReactNode {
  const children = root.children
  const sections = groupByHeadings(children)

  const elements: ReactNode[] = []
  sections.forEach((section, i) => {
    if (section.type === 'content') {
      elements.push(...renderBlockNodes(section.nodes, vaultId, directoryTree, onInternalLinkClick, `root-${i}`, token, anchorTracker, onTagClick))
    } else {
      elements.push(renderHeadingSection(section, vaultId, directoryTree, onInternalLinkClick, `section-${i}`, token, anchorTracker, onTagClick))
    }
  })

  // Footnote definitions render nowhere in place (see renderBlockNode) — they
  // are collected into one numbered list below the note instead.
  const footnotes = getFootnoteEntries(root)
  if (footnotes.length > 0) {
    elements.push(renderFootnoteSection(footnotes, vaultId, directoryTree, onInternalLinkClick, 'footnotes', token, anchorTracker, onTagClick))
  }

  return elements
}

/** DOM id of the footnote's entry in the list under the note. */
function footnoteAnchorId(identifier: string): string {
  return `fn-${identifier}`
}

/** DOM id of the first `[^label]` marker in the text, the back-link's target. */
function footnoteRefAnchorId(identifier: string): string {
  return `fnref-${identifier}`
}

/**
 * Renders the numbered footnote list that closes a note, one entry per
 * definition in `remarkFootnotes`' order. Entries something references get a
 * `↩` back-link to that marker; an unreferenced definition is still listed
 * (its text would otherwise be invisible) but has nowhere to jump back to.
 */
function renderFootnoteSection(
  entries: FootnoteEntry[],
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  onTagClick?: (tag: string) => void
): ReactNode {
  const items = entries.map((entry) => createElement('li', {
    key: entry.identifier,
    id: footnoteAnchorId(entry.identifier),
    className: 'view-mode-footnote',
  },
    ...renderBlockNodes(entry.definition.children, vaultId, directoryTree, onInternalLinkClick, `fn-${entry.number}`, token, anchorTracker, onTagClick),
    entry.referenced
      ? createElement('a', {
        key: 'backref',
        href: `#${footnoteRefAnchorId(entry.identifier)}`,
        className: 'view-mode-footnote-backref',
        title: translateNow('commonUi.c_vm_backToRef'),
        'aria-label': translateNow('commonUi.c_vm_backToRef'),
        onClick: (e: React.MouseEvent) => {
          e.preventDefault()
          scrollToAnchorId(footnoteRefAnchorId(entry.identifier))
        },
      }, '↩')
      : null,
  ))

  return createElement('section', {
    key,
    className: 'view-mode-footnotes',
    'aria-label': translateNow('commonUi.c_vm_footnotes'),
  },
    createElement('hr', { className: 'view-mode-footnotes-divider' }),
    createElement('ol', { className: 'view-mode-footnotes-list' }, items),
  )
}

interface ContentGroup {
  type: 'content'
  nodes: RootContent[]
}

interface HeadingSection {
  type: 'heading'
  depth: 1 | 2 | 3 | 4 | 5 | 6
  headingChildren: PhrasingContent[]
  body: RootContent[]
  blockId?: string
}

type SectionGroup = ContentGroup | HeadingSection

/**
 * Groups root-level nodes into heading sections.
 * Content before the first heading is a plain content group.
 * Each heading starts a new section that includes all content until the next
 * heading of same or higher (lower depth number) level.
 */
function groupByHeadings(nodes: RootContent[]): SectionGroup[] {
  const groups: SectionGroup[] = []
  let currentSection: HeadingSection | null = null
  let preamble: RootContent[] = []

  for (const node of nodes) {
    if (node.type === 'heading') {
      // If there's a current section and this heading is same-or-higher level, close it
      if (currentSection && node.depth <= currentSection.depth) {
        groups.push(currentSection)
        // eslint-disable-next-line no-useless-assignment
        currentSection = null
      } else if (currentSection) {
        // This heading is deeper — it belongs inside the current section body
        currentSection.body.push(node)
        continue
      }

      // Flush preamble content before first heading
      if (preamble.length > 0) {
        groups.push({ type: 'content', nodes: preamble })
        preamble = []
      }

      currentSection = {
        type: 'heading',
        depth: node.depth,
        headingChildren: node.children,
        body: [],
        blockId: (node as unknown as { blockId?: string }).blockId,
      }
    } else {
      if (currentSection) {
        currentSection.body.push(node)
      } else {
        preamble.push(node)
      }
    }
  }

  // Flush remaining
  if (preamble.length > 0) {
    groups.push({ type: 'content', nodes: preamble })
  }
  if (currentSection) {
    groups.push(currentSection)
  }

  return groups
}

/**
 * Extracts plain text from an array of phrasing content nodes.
 * Used for generating heading anchor IDs from heading children.
 */
function extractPlainText(nodes: PhrasingContent[]): string {
  let text = ''
  for (const node of nodes) {
    if (node.type === 'text') {
      text += node.value
    } else if (node.type === 'inlineCode') {
      text += node.value
    } else if (node.type === 'wikilink') {
      // Extract display text from wikilink nodes
      text += (node as unknown as WikilinkNode).display
    } else if ('children' in node && Array.isArray(node.children)) {
      text += extractPlainText(node.children as PhrasingContent[])
    }
  }
  return text
}

/**
 * Renders a heading section as a collapsible <details>/<summary> element.
 * Default expanded (open attribute).
 * Adds id attribute to heading elements for anchor navigation.
 * Validates: Requirements 3.1, 3.2, 3.3, 3.4
 */
function renderHeadingSection(
  section: HeadingSection,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  onTagClick?: (tag: string) => void
): ReactNode {
  const HeadingTag = `h${section.depth}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
  const headingContent = renderPhrasingNodes(section.headingChildren, vaultId, directoryTree, onInternalLinkClick, `${key}-heading`, token, onTagClick)

  // Extract plain text from heading children for anchor generation
  const headingText = extractPlainText(section.headingChildren)
  const anchorId = anchorTracker ? anchorTracker.getAnchor(headingText) : undefined

  // Check if the heading has a blockId (from block-ref plugin)
  const blockId = (section as unknown as { blockId?: string }).blockId
  // If blockId exists, use it as the element id (format: ^block-id)
  const headingId = blockId ? `^${blockId}` : anchorId

  // Recursively group the body content for nested headings
  const bodyGroups = groupByHeadings(section.body)
  const bodyElements: ReactNode[] = []
  bodyGroups.forEach((group, i) => {
    if (group.type === 'content') {
      bodyElements.push(...renderBlockNodes(group.nodes, vaultId, directoryTree, onInternalLinkClick, `${key}-body-${i}`, token, anchorTracker, onTagClick))
    } else {
      bodyElements.push(renderHeadingSection(group, vaultId, directoryTree, onInternalLinkClick, `${key}-body-${i}`, token, anchorTracker, onTagClick))
    }
  })

  return createElement('details', { key, open: true, className: `view-mode-section view-mode-section--h${section.depth}` },
    createElement('summary', { className: 'view-mode-section-summary' },
      createElement(HeadingTag, { id: headingId }, headingContent)
    ),
    ...bodyElements
  )
}

/**
 * Renders an array of block-level MDAST nodes as a fragment.
 */
function renderBlockNodes(
  nodes: RootContent[],
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  keyPrefix: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  onTagClick?: (tag: string) => void,
  embedDepth: number = 0
): ReactNode[] {
  return nodes.map((node, i) => renderBlockNode(node, vaultId, directoryTree, onInternalLinkClick, `${keyPrefix}-${i}`, token, anchorTracker, onTagClick, embedDepth))
}

/**
 * Renders a single block-level MDAST node.
 */
function renderBlockNode(
  node: RootContent,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  onTagClick?: (tag: string) => void,
  embedDepth: number = 0
): ReactNode {
  switch (node.type) {
    case 'paragraph': {
      // A `![[x.base]]` embed renders a block (div/table), which is invalid inside <p>
      // (React DOM-nesting warning, breaks hydration). Such paragraphs become a <div>
      // that is styled like a paragraph.
      const hasBlockEmbed = node.children.some(
        (child) => (child as { type: string; embedType?: string }).type === 'embed'
          && (child as { embedType?: string }).embedType === 'base',
      )
      return createElement(hasBlockEmbed ? 'div' : 'p', {
        key,
        ...(hasBlockEmbed ? { className: 'view-mode-paragraph' } : {}),
        ...(((node as unknown as { blockId?: string }).blockId) ? { id: `^${(node as unknown as { blockId: string }).blockId}` } : {}),
      },
        renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )
    }

    case 'heading':
      // Standalone heading (shouldn't normally appear here due to grouping, but handle gracefully)
      return renderHeadingSection(
        { type: 'heading', depth: node.depth, headingChildren: node.children, body: [] },
        vaultId, directoryTree, onInternalLinkClick, key, token, anchorTracker, onTagClick
      )

    case 'blockquote':
      return createElement('blockquote', { key },
        renderBlockNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, anchorTracker, onTagClick, embedDepth)
      )

    case 'callout':
      return renderCalloutNode(node as unknown as CalloutNode, vaultId, directoryTree, onInternalLinkClick, key, token, anchorTracker, onTagClick, embedDepth)

    case 'embed':
      return renderEmbedNode(node as unknown as EmbedNode, vaultId, directoryTree, key, token, embedDepth, onInternalLinkClick)

    case 'mathBlock':
      return createElement(MathRenderer, { key, source: (node as unknown as { value: string }).value, displayMode: true })

    case 'code':
      // An inline Base: the server never resolves a Base query on a public share, so it stays plain code there.
      if (node.lang?.toLowerCase() === 'base' && parsePublicVaultId(vaultId) === null) {
        return createElement(InlineBase, {
          key,
          vaultId,
          source: node.value,
          onOpenNote: (path: string) => onInternalLinkClick?.(path),
        })
      }
      // A query block: live search results. Not on a public share (the search endpoint needs a login).
      if (node.lang?.toLowerCase() === 'query' && parsePublicVaultId(vaultId) === null) {
        return createElement(SearchEmbed, { key, vaultId, query: node.value, onOpenNote: (path: string) => onInternalLinkClick?.(path) })
      }
      return renderCodeBlock(node.value, node.lang, key)

    case 'list':
      return renderList(node, vaultId, directoryTree, onInternalLinkClick, key, token, anchorTracker, onTagClick)

    case 'table':
      return renderTable(node, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)

    case 'thematicBreak':
      return createElement('hr', { key })

    case 'html':
      // Raw HTML blocks are sanitized (DOMPurify) before being rendered as real DOM.
      return createElement('div', {
        key,
        className: 'view-mode-html',
        dangerouslySetInnerHTML: { __html: DOMPurify.sanitize(node.value) },
      })

    case 'definition':
      // Link definitions are not rendered visually
      return null

    case 'footnoteDefinition':
      // Not rendered where the author wrote it — renderRoot collects every
      // definition into the numbered footnote list below the note instead.
      return null

    case 'yaml':
      // Frontmatter — render as formatted key-value table
      return renderFrontmatter(node.value, key)

    default:
      // Req 5.7: Unknown node types rendered as plain text
      return createElement('span', { key }, String((node as { value?: string }).value ?? ''))
  }
}

/**
 * An inline ```` ```base ```` block: a read-only Base table while the `bases` feature is on,
 * otherwise (the feature guards the query endpoint off) the YAML as a plain code block.
 */
function InlineBase({ vaultId, source, onOpenNote }: { vaultId: string; source: string; onOpenNote: (path: string) => void }): ReactNode {
  const features = useContext(FeatureContext)
  const hostPath = useContext(HostPathContext)
  if (!features?.isEnabled('bases')) return renderCodeBlock(source, 'base', 'inline-base')
  return createElement(BasesEmbed, { vaultId, source, ...(hostPath !== undefined ? { hostPath } : {}), onOpenNote })
}

/** A `![[file.base]]` embed; reads the note it sits in from `HostPathContext` so `this` resolves to it. */
function BaseFileEmbed({ vaultId, filePath, target, viewName, onOpenNote }: {
  vaultId: string
  filePath: string
  target: string
  viewName: string | null
  onOpenNote: (path: string) => void
}): ReactNode {
  const hostPath = useContext(HostPathContext)
  return createElement(BasesEmbed, {
    vaultId,
    filePath,
    target,
    ...(viewName ? { viewName } : {}),
    ...(hostPath !== undefined ? { hostPath } : {}),
    onOpenNote,
  })
}

/**
 * Renders a code block with highlight.js syntax highlighting.
 * Req 5.5: Syntax highlighting with fallback to monospace for unknown languages.
 */
function renderCodeBlock(code: string, lang: string | null | undefined, key: string): ReactNode {
  // Route mermaid blocks to MermaidRenderer
  if (lang && lang.toLowerCase() === 'mermaid') {
    return createElement(MermaidRenderer, { code, diagramKey: key, key })
  }

  return createElement(HighlightedCodeBlock, { code, lang: lang ?? null, key })
}

/**
 * A code block highlighted by highlight.js. The library loads on the first
 * code block (see `highlight-loader.ts`); until then the block is plain
 * monospace, then it re-renders highlighted.
 */
function HighlightedCodeBlock({ code, lang }: { code: string; lang: string | null }): ReactNode {
  const hljs = useHighlighter()
  let highlighted: string | null = null

  // hljs.getLanguage() gate avoids calling highlight() for a fence tag it
  // doesn't recognize — plugin data blocks routinely use non-language tags
  // (Tasks' `tasks`, LiveSync's `compressed-json`, ...) as their fenced-code
  // marker, and highlight() logs its own console warning before throwing for
  // those, on top of the catch below already handling the fallback.
  if (hljs && lang && hljs.getLanguage(lang)) {
    try {
      const result = hljs.highlight(code, { language: lang, ignoreIllegals: true })
      highlighted = result.value
    } catch {
      // Language not supported — fallback to plain monospace
      highlighted = null
    }
  }

  if (highlighted !== null) {
    return createElement('pre', { className: 'view-mode-code' },
      createElement('code', {
        className: `hljs language-${lang}`,
        dangerouslySetInnerHTML: { __html: highlighted },
      })
    )
  }

  // No language, unsupported language or library not loaded yet — plain monospace
  return createElement('pre', { className: 'view-mode-code' },
    createElement('code', null, code)
  )
}

/**
 * Renders YAML frontmatter as a formatted key-value table.
 * Falls back to a code block if YAML parsing fails.
 */
function renderFrontmatter(yamlContent: string, key: string): ReactNode {
  try {
    const data = parseYaml(yamlContent)
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return renderCodeBlock(yamlContent, 'yaml', key)
    }

    const entries = Object.entries(data as Record<string, unknown>)
    if (entries.length === 0) {
      return null
    }

    const rows = entries.map(([k, v], i) => {
      const valueStr = Array.isArray(v)
        ? v.join(', ')
        : typeof v === 'object' && v !== null
          ? JSON.stringify(v)
          : String(v ?? '')

      return createElement('tr', { key: `${key}-fm-${i}` },
        createElement('th', null, k),
        createElement('td', null, valueStr),
      )
    })

    return createElement('details', {
      key,
      className: 'view-mode-frontmatter',
      open: !isPropertiesCollapsed(),
      onToggle: (e: React.SyntheticEvent<HTMLDetailsElement>) => {
        setPropertiesCollapsed(!e.currentTarget.open)
      },
    },
      createElement('summary', { className: 'view-mode-frontmatter-title' }, translateNow('commonUi.c_properties')),
      createElement(ReadingProperties, {
        fallback: createElement('table', { className: 'view-mode-frontmatter-table' },
          createElement('tbody', null, ...rows),
        ),
      }),
    )
  } catch {
    // YAML parse error — fall back to code block
    return renderCodeBlock(yamlContent, 'yaml', key)
  }
}

/**
 * Renders ordered/unordered lists and task lists.
 * Req 5.4: Task list checkboxes are non-interactive.
 */
function renderList(
  node: { ordered?: boolean | null; start?: number | null; children: Array<{ type: string; checked?: boolean | null; children: RootContent[] }> },
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  onTagClick?: (tag: string) => void
): ReactNode {
  const Tag = node.ordered ? 'ol' : 'ul'
  const hasTaskItems = node.children.some(item => item.checked != null)
  const attrs: Record<string, unknown> = { key }
  if (hasTaskItems) {
    attrs.className = 'view-mode-task-list'
  }
  if (node.ordered && node.start != null && node.start !== 1) {
    attrs.start = node.start
  }

  const items = node.children.map((item, i) => {
    const itemKey = `${key}-li-${i}`
    const blockId = (item as unknown as { blockId?: string }).blockId
    const blockIdAttr = blockId ? { id: `^${blockId}` } : {}

    if (item.checked != null) {
      // Task list item — render with non-interactive checkbox
      const liClassName = item.checked ? 'view-mode-task-item view-mode-task-item--checked' : 'view-mode-task-item'
      return createElement('li', { key: itemKey, className: liClassName, ...blockIdAttr },
        createElement('input', {
          type: 'checkbox',
          checked: item.checked,
          disabled: true,
          readOnly: true,
          'aria-label': item.checked ? 'Erledigt' : 'Offen',
        }),
        createElement('span', { className: 'view-mode-task-item__content' },
          renderBlockNodes(item.children as RootContent[], vaultId, directoryTree, onInternalLinkClick, itemKey, token, anchorTracker, onTagClick)
        )
      )
    }

    return createElement('li', { key: itemKey, ...blockIdAttr },
      renderBlockNodes(item.children as RootContent[], vaultId, directoryTree, onInternalLinkClick, itemKey, token, anchorTracker, onTagClick)
    )
  })

  return createElement(Tag, attrs, ...items)
}

/**
 * Renders a GFM table.
 * Req 5.6: GFM pipe tables rendered as HTML table elements.
 */
function renderTable(
  node: { align?: AlignType[] | null; children: Array<{ type: string; children: Array<{ type: string; children: PhrasingContent[] }> }> },
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  onTagClick?: (tag: string) => void
): ReactNode {
  const align = node.align ?? []
  const rows = node.children

  if (rows.length === 0) {
    return createElement('table', { key })
  }

  // First row is the header
  const headerRow = rows[0]
  const bodyRows = rows.slice(1)

  const thead = createElement('thead', { key: `${key}-thead` },
    createElement('tr', null,
      ...headerRow.children.map((cell, ci) =>
        createElement('th', {
          key: `${key}-th-${ci}`,
          style: align[ci] ? { textAlign: align[ci] as string } : undefined,
        },
          renderPhrasingNodes(cell.children, vaultId, directoryTree, onInternalLinkClick, `${key}-th-${ci}`, token, onTagClick)
        )
      )
    )
  )

  const tbody = bodyRows.length > 0
    ? createElement('tbody', { key: `${key}-tbody` },
        ...bodyRows.map((row, ri) =>
          createElement('tr', { key: `${key}-tr-${ri}` },
            ...row.children.map((cell, ci) =>
              createElement('td', {
                key: `${key}-td-${ri}-${ci}`,
                style: align[ci] ? { textAlign: align[ci] as string } : undefined,
              },
                renderPhrasingNodes(cell.children, vaultId, directoryTree, onInternalLinkClick, `${key}-td-${ri}-${ci}`, token, onTagClick)
              )
            )
          )
        )
      )
    : null

  return createElement('table', { key, className: 'view-mode-table' }, thead, tbody)
}

/**
 * Renders an array of phrasing (inline) MDAST nodes.
 */

/**
 * Looks for a matching closing tag for an inline HTML opening tag at `openIndex`,
 * honoring same-tag nesting depth. Returns null if the tag isn't allowlisted or
 * has no matching close (in which case it falls back to literal text).
 */
function matchInlineHtmlPair(
  nodes: PhrasingContent[],
  openIndex: number
): { tagName: string; attrs: Record<string, string>; closeIndex: number } | null {
  const openNode = nodes[openIndex] as unknown as { type: 'html'; value: string }
  const openMatch = INLINE_HTML_OPEN_TAG_RE.exec(openNode.value.trim())
  if (!openMatch) return null
  const tagName = openMatch[1]!.toLowerCase()
  const attrs = parseInlineHtmlAttrs(tagName, openMatch[2] ?? '')
  if (attrs === null) return null

  let depth = 1
  for (let j = openIndex + 1; j < nodes.length; j++) {
    const n = nodes[j]!
    if (n.type !== 'html') continue
    const value = (n as unknown as { value: string }).value.trim()
    const openInner = INLINE_HTML_OPEN_TAG_RE.exec(value)
    if (openInner && openInner[1]!.toLowerCase() === tagName) {
      depth++
      continue
    }
    const closeInner = INLINE_HTML_CLOSE_TAG_RE.exec(value)
    if (closeInner && closeInner[1]!.toLowerCase() === tagName) {
      depth--
      if (depth === 0) return { tagName, attrs, closeIndex: j }
    }
  }
  return null
}

function renderPhrasingNodes(
  nodes: PhrasingContent[],
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  keyPrefix: string,
  token?: string,
  onTagClick?: (tag: string) => void
): ReactNode[] {
  const result: ReactNode[] = []
  let i = 0
  while (i < nodes.length) {
    const node = nodes[i]!
    const pair = node.type === 'html' ? matchInlineHtmlPair(nodes, i) : null
    if (pair) {
      const { tagName, attrs, closeIndex } = pair
      const key = `${keyPrefix}-${i}`
      const props: Record<string, unknown> = { key }
      for (const [name, value] of Object.entries(attrs)) {
        props[name === 'style' ? 'style' : name] = name === 'style' ? parseStyleString(value) : value
      }
      result.push(createElement(
        tagName,
        props,
        renderPhrasingNodes(nodes.slice(i + 1, closeIndex), vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      ))
      i = closeIndex + 1
      continue
    }
    result.push(renderPhrasingNode(node, vaultId, directoryTree, onInternalLinkClick, `${keyPrefix}-${i}`, token, onTagClick))
    i++
  }
  return result
}

/**
 * Renders a single phrasing (inline) MDAST node.
 * Req 5.3: Text formatting as proper HTML elements.
 */
function renderPhrasingNode(
  node: PhrasingContent,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  onTagClick?: (tag: string) => void
): ReactNode {
  switch (node.type) {
    case 'text':
      return renderTextWithEmbeds(node.value, vaultId, directoryTree, onInternalLinkClick, key)

    case 'strong':
      return createElement('strong', { key },
        renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )

    case 'emphasis':
      return createElement('em', { key },
        renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )

    case 'delete':
      return createElement('del', { key },
        renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )

    case 'highlight' as PhrasingContent['type']: {
      const hl = node as unknown as HighlightNode
      return createElement('mark', { key, className: `hl-${hl.color}` },
        renderPhrasingNodes(hl.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )
    }

    case 'inlineCode':
      return createElement('code', { key, className: 'view-mode-inline-code' }, node.value)

    case 'break':
      return createElement('br', { key })

    case 'link':
      return renderLink(node, vaultId, directoryTree, onInternalLinkClick, key, token)

    case 'wikilink':
      return renderWikilinkNode(node as unknown as WikilinkNode, vaultId, directoryTree, onInternalLinkClick, key)

    case 'tag':
      return renderTagNode(node as unknown as TagNode, key, onTagClick)

    case 'mathInline':
      return createElement(MathRenderer, { key, source: (node as unknown as { value: string }).value, displayMode: false })

    case 'embed' as PhrasingContent['type']:
      // Embeds can appear as phrasing content inside paragraphs
      return renderEmbedNode(node as unknown as EmbedNode, vaultId, directoryTree, key, token, 0, onInternalLinkClick)

    case 'image':
      // Req 7.5: Render inline images with max-width 100%
      // Req 7.6: Show placeholder for images not found
      // R4: an external http(s) URL in `![](url)` auto-embeds the page in a
      // sandboxed iframe, but only when the per-vault opt-in is enabled;
      // otherwise fall through to the normal image handling (which shows a
      // "not found" notice for a non-vault path).
      if (shouldEmbedWebUrl(node.url)) {
        return createElement(EmbeddedWebFrame, { key, url: node.url })
      }
      return renderImage(node.url, node.alt, vaultId, directoryTree, key)

    case 'html': {
      // Paired/allowlisted tags are handled by renderPhrasingNodes' matchInlineHtmlPair
      // before individual nodes reach here. This branch is the fallback for everything
      // else (unmatched, unpaired, or non-allowlisted tags) — rendered as literal text
      // for safety — plus the `<br>` void tag, which has no closing counterpart to pair.
      const trimmed = node.value.trim()
      if (/^<br\s*\/?>$/i.test(trimmed)) return createElement('br', { key })
      return node.value
    }

    case 'footnoteReference': {
      const ref = node as NumberedFootnoteReference
      // No number means no matching definition, so there is nothing to link to;
      // show the raw label rather than a link into an empty list entry.
      if (ref.fnNumber === undefined) {
        return createElement('sup', { key, className: 'view-mode-footnote-ref' }, `[${ref.identifier}]`)
      }
      return createElement('sup', {
        key,
        className: 'view-mode-footnote-ref',
        // Only the first marker of a label carries the id the back-link returns to.
        ...(ref.fnFirstRef ? { id: footnoteRefAnchorId(ref.identifier) } : {}),
      },
        createElement('a', {
          href: `#${footnoteAnchorId(ref.identifier)}`,
          title: translateNow('commonUi.c_vm_footnoteN', { n: ref.fnNumber }),
          onClick: (e: React.MouseEvent) => {
            e.preventDefault()
            scrollToAnchorId(footnoteAnchorId(ref.identifier))
          },
        }, String(ref.fnNumber))
      )
    }

    case 'imageReference':
      return createElement('span', { key }, `![${node.alt ?? ''}]`)

    case 'linkReference':
      // Render link reference as plain text (definitions not resolved here)
      return createElement('span', { key },
        renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token, onTagClick)
      )

    default:
      // Req 5.7: Unknown inline nodes rendered as text
      return String((node as { value?: string }).value ?? '')
  }
}

/** Supported image extensions for embed detection. */
const IMAGE_EXTENSIONS = ['.png', '.jpeg', '.jpg', '.gif', '.avif', '.webp', '.svg']

/**
 * Checks if a filename has a supported image extension.
 */
function isImageFile(filename: string): boolean {
  const lower = filename.toLowerCase()
  return IMAGE_EXTENSIONS.some(ext => lower.endsWith(ext))
}

/**
 * Checks if a filename has a PDF extension.
 */
function isPdfFile(filename: string): boolean {
  return filename.toLowerCase().endsWith('.pdf')
}

/**
 * Recursively searches the DirectoryTree for a file by name (case-insensitive).
 * Returns the full relative path if found, or null otherwise.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function findFileInTree(tree: DirectoryTree | null, filename: string): string | null {
  if (!tree) return null

  const lowerFilename = filename.toLowerCase()

  function search(node: DirectoryTree): string | null {
    if (node.type === 'file' && node.name.toLowerCase() === lowerFilename) {
      return node.path
    }
    if (node.type === 'directory' && node.children) {
      for (const child of node.children) {
        const result = search(child)
        if (result) return result
      }
    }
    return null
  }

  return search(tree)
}

/**
 * Normalizes a file path for comparison and API usage:
 * - URL-decodes percent-encoded characters (e.g. %20 → space)
 * - Replaces backslashes with forward slashes
 * - Strips leading `./` prefix
 * - Collapses duplicate slashes
 */
function normalizeImagePath(filePath: string): string {
  let normalized: string
  try {
    normalized = decodeURIComponent(filePath)
  } catch {
    normalized = filePath
  }
  normalized = normalized.replace(/\\/g, '/')
  // Strip leading ./
  if (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  // Collapse duplicate slashes
  normalized = normalized.replace(/\/+/g, '/')
  return normalized
}

/**
 * Checks if a path exists in the DirectoryTree.
 */
function pathExistsInTree(tree: DirectoryTree | null, filePath: string): boolean {
  if (!tree) return false

  const normalizedPath = normalizeImagePath(filePath)

  function search(node: DirectoryTree): boolean {
    const nodePath = node.path.replace(/\\/g, '/')
    if (nodePath === normalizedPath) return true
    if (node.type === 'directory' && node.children) {
      for (const child of node.children) {
        if (search(child)) return true
      }
    }
    return false
  }

  return search(tree)
}

/**
 * Constructs the image src URL for a vault file. Authenticates via the
 * HttpOnly session cookie, sent automatically by the browser — no token
 * needs to (or safely can) travel in the URL itself.
 */
function buildImageSrc(vaultId: string, resolvedPath: string): string {
  // A public share addresses assets by the embed reference, which is the path in its synthetic tree.
  const shareToken = parsePublicVaultId(vaultId)
  if (shareToken !== null) return publicAssetUrl(shareToken, resolvedPath)
  return `/api/v1/vaults/${vaultId}/files?path=${encodeURIComponent(resolvedPath)}&raw=true`
}

/** Generic notice for an embed a public share cannot show; reveals neither a path nor a reason. */
const publicEmbedUnavailable = (): string => translateNow('commonUi.c_vm_embedUnavailable')

/**
 * Text for an embed that could not be resolved. In the app it names the missing target; on a public
 * share it stays generic, so the page says nothing about what the vault does or does not contain.
 */
function missingEmbedLabel(vaultId: string, label: string): string {
  return parsePublicVaultId(vaultId) === null ? label : publicEmbedUnavailable()
}

/**
 * Renders an inline image from standard Markdown ![alt](path) syntax.
 * Resolves the path against the vault and shows a placeholder if not found.
 * Validates: Requirements 7.5, 7.6
 */
function renderImage(
  url: string,
  alt: string | null | undefined,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  key: string,
): ReactNode {
  // Normalize the path (backslashes → forward slashes, strip ./ prefix)
  const normalizedUrl = normalizeImagePath(url)

  // Check if the image exists in the vault tree
  const exists = pathExistsInTree(directoryTree, normalizedUrl)

  if (!exists) {
    // Req 7.6: Show placeholder notice for images not found
    return createElement('span', { key, className: 'view-mode-image-not-found' },
      missingEmbedLabel(vaultId, `Bild nicht gefunden: ${alt ?? url}`)
    )
  }

  return createElement('img', {
    key,
    src: buildImageSrc(vaultId, normalizedUrl),
    alt: alt ?? '',
    style: { maxWidth: '100%', height: 'auto' },
    className: 'view-mode-image',
  })
}

/**
 * Combined regex to detect both Obsidian embeds ![[...]] and wikilinks [[...]] in text nodes.
 * Embeds: ![[filename]] — rendered as images if supported extension
 * Wikilinks: [[target]] or [[target|display]] — rendered as internal links
 */

/**
 * Renders text that may contain Obsidian embed syntax ![[filename.ext]] and wikilinks [[target]] or [[target|display]].
 * Splits the text into segments: plain text, embedded images, and wikilinks.
 * Only image files (by extension) are rendered as images; other embeds are left as text.
 * Wikilinks are resolved against the DirectoryTree and rendered as internal links.
 * Validates: Requirements 6.1, 6.6, 7.5, 7.6
 */
function renderTextWithEmbeds(
  text: string,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
): ReactNode | ReactNode[] {
  // Quick check: if no embed or wikilink syntax present, return plain text
  if (!text.includes('![[') && !text.includes('[[')) {
    return text
  }

  const parts: ReactNode[] = []
  let lastIndex = 0

  // Combined regex: matches ![[...|...]] or ![[...]] (embeds) and [[...|...]] or [[...]] (wikilinks)
  // The embed regex must come first to avoid matching ![[...]] as a wikilink
  // Embed: ![[target|display]] or ![[target]] — target cannot contain ] but can contain |
  const COMBINED_REGEX = /!\[\[([^\]|]+?)(?:\|([^\]]*?))?\]\]|\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g
  COMBINED_REGEX.lastIndex = 0

  let match: RegExpExecArray | null
  while ((match = COMBINED_REGEX.exec(text)) !== null) {
    const fullMatch = match[0]
    const matchStart = match.index

    // Add text before the match
    if (matchStart > lastIndex) {
      parts.push(text.slice(lastIndex, matchStart))
    }

    if (match[1] !== undefined) {
      // This is an embed: ![[filename]] or ![[filename|size]]
      const filename = match[1]
      const embedDisplay = match[2] ?? null

      if (isImageFile(filename)) {
        const resolvedPath = findFileInTree(directoryTree, filename)

        if (resolvedPath) {
          const imageStyle = parseEmbedImageStyle(embedDisplay)
          const altText = parseEmbedAltText(embedDisplay) ?? filename

          parts.push(createElement('img', {
            key: `${key}-embed-${matchStart}`,
            src: buildImageSrc(vaultId, resolvedPath),
            alt: altText,
            style: imageStyle,
            className: 'view-mode-image',
          }))
        } else {
          // Req 7.6: Image not found in vault
          parts.push(createElement('span', {
            key: `${key}-embed-${matchStart}`,
            className: 'view-mode-image-not-found',
          }, missingEmbedLabel(vaultId, `Bild nicht gefunden: ${filename}`)))
        }
      } else if (isPdfFile(filename)) {
        const resolvedPath = findFileInTree(directoryTree, filename)

        if (resolvedPath) {
          const rawSrc = buildImageSrc(vaultId, resolvedPath)
          parts.push(createElement('div', {
            key: `${key}-embed-${matchStart}`,
            className: 'view-mode-embed view-mode-embed--pdf',
          }, createElement(PdfViewer, { rawSrc, fileName: filename })))
        } else {
          parts.push(createElement('span', {
            key: `${key}-embed-${matchStart}`,
            className: 'view-mode-embed view-mode-embed--missing',
          }, missingEmbedLabel(vaultId, `PDF nicht gefunden: ${filename}`)))
        }
      } else {
        // Not an image or PDF embed — leave as-is
        parts.push(fullMatch)
      }
    } else {
      // This is a wikilink: [[target]] or [[target|display]]
      const target = match[3]
      const displayText = match[4] ?? target

      // Resolve the wikilink target against the directory tree
      const resolution = resolveWikilinkTargetWithAlternatives(target, directoryTree, undefined, getAliasMapSnapshot())
      const isBroken = resolution === null

      const linkPath = resolution?.resolved.path ?? `${target}.md`
      const className = isBroken
        ? 'view-mode-link view-mode-link--internal view-mode-link--broken'
        : 'view-mode-link view-mode-link--internal'

      parts.push(createElement('a', {
        key: `${key}-wikilink-${matchStart}`,
        href: '#',
        className,
        title: ambiguityTitle(resolution),
        // Read by the hover-preview and context-menu delegation on the
        // container — see the two useEffects in ViewMode().
        'data-link-path': isBroken ? undefined : linkPath,
        onClick: (e: React.MouseEvent) => {
          e.preventDefault()
          onInternalLinkClick?.(linkPath)
        },
      }, displayText))
    }

    lastIndex = matchStart + fullMatch.length
  }

  // Add remaining text after last match
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex))
  }

  if (parts.length === 0) return text
  return parts.length === 1 ? parts[0] : parts
}

/**
 * Renders a WikilinkNode as an internal link.
 * Resolves the target against the DirectoryTree and applies broken-link styling if not found.
 * Handles heading-fragment navigation:
 * - [[Page#Heading]]: navigates to page, then scrolls to heading anchor
 * - [[#Heading]]: scrolls to heading anchor on current page
 * Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5
 */
function renderWikilinkNode(
  node: WikilinkNode,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string
): ReactNode {
  const target = node.target
  const displayText = node.display
  const heading = node.heading
  const blockRef = node.blockRef

  // Same-page heading link: [[#Heading]]
  if (!target && heading) {
    return createElement('a', {
      key,
      href: '#',
      className: 'view-mode-link view-mode-link--internal',
      onClick: (e: React.MouseEvent) => {
        e.preventDefault()
        scrollToHeadingAnchor(heading)
      },
    }, displayText)
  }

  // Same-page block reference: [[#^block-id]]
  if (!target && blockRef) {
    return createElement('a', {
      key,
      href: '#',
      className: 'view-mode-link view-mode-link--internal',
      onClick: (e: React.MouseEvent) => {
        e.preventDefault()
        scrollToBlockAnchor(blockRef)
      },
    }, displayText)
  }

  // On a public share a link to another note is plain text: it must not link anywhere nor
  // reveal whether the note exists. (Same-page heading/block links above still work.)
  if (parsePublicVaultId(vaultId) !== null) {
    return createElement('span', { key, className: 'view-mode-link--plain' }, displayText)
  }

  // Resolve the wikilink target against the directory tree
  const resolution = resolveWikilinkTargetWithAlternatives(target, directoryTree, undefined, getAliasMapSnapshot())
  const isBroken = resolution === null

  const linkPath = resolution?.resolved.path ?? `${target}.md`
  const className = isBroken
    ? 'view-mode-link view-mode-link--internal view-mode-link--broken'
    : 'view-mode-link view-mode-link--internal'

  return createElement('a', {
    key,
    href: '#',
    className,
    title: ambiguityTitle(resolution),
    // Read by the hover-preview delegation on the container, so the resolved
    // path does not have to be threaded through every render function.
    'data-link-path': isBroken ? undefined : linkPath,
    onClick: (e: React.MouseEvent) => {
      e.preventDefault()
      onInternalLinkClick?.(linkPath)
      // If there's a blockRef and link is resolved, scroll to it after navigation
      if (blockRef && !isBroken) {
        setTimeout(() => scrollToBlockAnchor(blockRef), 100)
      }
      // If there's a heading fragment and link is resolved, scroll to it after navigation
      else if (heading && !isBroken) {
        // Use setTimeout to allow the target page to render before scrolling
        setTimeout(() => scrollToHeadingAnchor(heading), 100)
      }
    },
  }, displayText)
}

/**
 * Scrolls to an element by its exact DOM id, expanding any collapsed heading
 * sections (`<details>`) on the way — a footnote marker inside a folded section
 * cannot be scrolled to while its section is shut.
 */
function scrollToAnchorId(id: string): void {
  const element = document.getElementById(id)
  if (!element) return
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true
  }
  element.scrollIntoView({ behavior: 'smooth', block: 'center' })

  // The jump lands mid-paragraph with nothing else marking the spot, so flash
  // the target briefly. Self-clearing — no cleanup hook needed for a class the
  // element drops on its own, and a re-render in between simply drops it early.
  element.classList.add('view-mode-anchor-flash')
  window.setTimeout(() => element.classList.remove('view-mode-anchor-flash'), 1200)
}

/**
 * Renders a TagNode as an inline element with tag styling and Hash icon.
 * Validates: Requirements 9.1, 9.2, 9.3
 */
function renderTagNode(
  node: TagNode,
  key: string,
  onTagClick?: (tag: string) => void
): ReactNode {
  return createElement('span', {
    key,
    className: 'view-mode-tag',
    onClick: () => onTagClick?.(node.tag),
  },
    createElement(Hash, { size: 12 }),
    node.tag
  )
}

/**
 * Maximum recursion depth for nested note embeds.
 * Prevents infinite loops from circular references (A embeds B, B embeds A).
 * Validates: Requirement 5.7
 */
const MAX_EMBED_DEPTH = 3

/**
 * Parses the display field of an image embed for sizing information.
 * Supports Obsidian-compatible formats:
 * - `300` → width: 300px (height auto)
 * - `300x200` → width: 300px, height: 200px
 * - `100%` → width: 100% (height auto)
 * - `x200` → height: 200px (width auto)
 * - Non-numeric text → treated as alt text, default sizing (maxWidth: 100%)
 *
 * @returns CSS style object for the image element
 */
function parseEmbedImageStyle(display: string | null): React.CSSProperties {
  if (!display) {
    return { maxWidth: '100%', height: 'auto' }
  }

  const trimmed = display.trim()

  // Format: 300x200 (width x height in pixels)
  const dimensionMatch = trimmed.match(/^(\d+)\s*x\s*(\d+)$/)
  if (dimensionMatch) {
    return {
      width: `${dimensionMatch[1]}px`,
      height: `${dimensionMatch[2]}px`,
    }
  }

  // Format: x200 (height only)
  const heightOnlyMatch = trimmed.match(/^x\s*(\d+)$/)
  if (heightOnlyMatch) {
    return {
      height: `${heightOnlyMatch[1]}px`,
      width: 'auto',
      maxWidth: '100%',
    }
  }

  // Format: 100% (percentage width)
  const percentMatch = trimmed.match(/^(\d+)%$/)
  if (percentMatch) {
    return {
      width: `${percentMatch[1]}%`,
      height: 'auto',
    }
  }

  // Format: 300 (width only in pixels)
  const widthMatch = trimmed.match(/^(\d+)$/)
  if (widthMatch) {
    return {
      width: `${widthMatch[1]}px`,
      height: 'auto',
      maxWidth: '100%',
    }
  }

  // Non-numeric: treat as alt text, use default sizing
  return { maxWidth: '100%', height: 'auto' }
}

/**
 * Extracts alt text from the display field of an image embed.
 * Returns null if the display field is a sizing value (numeric/dimension).
 * Returns the display text if it's non-numeric (used as alt text).
 */
/**
 * Parses a PDF embed's `|display` text into a viewer height in pixels.
 * PDF embeds only support a plain number (e.g. `![[doc.pdf|600]]`), which
 * bounds the viewer's height — unlike image embeds, where a bare number is
 * a width. Returns undefined for missing/non-numeric display text, letting
 * the viewer fall back to its default height.
 */
function parseEmbedPdfHeight(display: string | null): number | undefined {
  if (!display) return undefined
  const trimmed = display.trim()
  const widthMatch = trimmed.match(/^(\d+)$/)
  return widthMatch ? Number(widthMatch[1]) : undefined
}

function parseEmbedAltText(display: string | null): string | null {
  if (!display) return null

  const trimmed = display.trim()

  // If it matches any sizing pattern, it's not alt text
  if (/^(\d+)$/.test(trimmed)) return null
  if (/^(\d+)\s*x\s*(\d+)$/.test(trimmed)) return null
  if (/^x\s*(\d+)$/.test(trimmed)) return null
  if (/^(\d+)%$/.test(trimmed)) return null

  // Non-numeric: it's alt text
  return trimmed
}

/**
 * Renders an EmbedNode as an image or note embed.
 *
 * Image embeds: Resolves target using resolveWikilinkTarget, renders <img> with vault API URL.
 * Shows placeholder if image not found in DirectoryTree.
 *
 * Note embeds: Renders a visually distinct container with target info.
 * If heading fragment exists, shows the section reference.
 * Enforces recursion depth limit (max 3 levels) to prevent circular reference loops.
 *
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7
 */
function renderEmbedNode(
  node: EmbedNode,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  key: string,
  token?: string,
  embedDepth: number = 0,
  onInternalLinkClick?: (targetPath: string) => void
): ReactNode {
  // Requirement 5.7: Recursion depth check — stop at max 3 levels
  if (embedDepth > MAX_EMBED_DEPTH) {
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--depth-limit',
    }, 'Maximale Einbettungstiefe erreicht')
  }

  if (node.embedType === 'image') {
    // Requirement 5.1: Resolve image target using resolveWikilinkTarget
    const resolvedPath = resolveWikilinkTarget(node.target, directoryTree)
    if (resolvedPath) {
      // Parse display field for sizing/formatting
      const imageStyle = parseEmbedImageStyle(node.display)
      const altText = parseEmbedAltText(node.display) ?? node.target

      // Render <img> with vault API URL and optional sizing
      return createElement('img', {
        key,
        src: buildImageSrc(vaultId, resolvedPath),
        alt: altText,
        style: imageStyle,
        className: 'view-mode-image view-mode-embed view-mode-embed--image',
      })
    }
    // Requirement 5.2: Placeholder if image not found
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `Bild nicht gefunden: ${node.target}`))
  }

  if (node.embedType === 'pdf') {
    // Resolve PDF target in the directory tree
    const resolvedPath = resolveWikilinkTarget(node.target, directoryTree)
    if (resolvedPath) {
      const rawSrc = buildImageSrc(vaultId, resolvedPath)
      const heightPx = parseEmbedPdfHeight(node.display)
      return createElement('div', {
        key,
        className: 'view-mode-embed view-mode-embed--pdf',
      }, createElement(PdfViewer, { rawSrc, fileName: node.target, heightPx }))
    }
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `PDF nicht gefunden: ${node.target}`))
  }

  if (node.embedType === 'audio') {
    const resolvedPath = resolveWikilinkTarget(node.target, directoryTree)
    if (resolvedPath) {
      const src = buildImageSrc(vaultId, resolvedPath)
      return createElement('audio', {
        key,
        controls: true,
        preload: 'metadata',
        className: 'view-mode-embed view-mode-embed--audio',
        'aria-label': node.target,
      }, createElement('source', { src }))
    }
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `Audio nicht gefunden: ${node.target}`))
  }

  if (node.embedType === 'video') {
    const resolvedPath = resolveWikilinkTarget(node.target, directoryTree)
    if (resolvedPath) {
      const src = buildImageSrc(vaultId, resolvedPath)
      const videoStyle = parseEmbedImageStyle(node.display)
      return createElement('video', {
        key,
        controls: true,
        preload: 'metadata',
        className: 'view-mode-embed view-mode-embed--video',
        style: videoStyle,
        'aria-label': node.target,
      }, createElement('source', { src }))
    }
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `Video nicht gefunden: ${node.target}`))
  }

  if (node.embedType === 'base') {
    // The server never resolves .base on a public share; its tree has no such file, but be explicit.
    const resolvedBasePath = parsePublicVaultId(vaultId) === null ? resolveWikilinkTarget(node.target, directoryTree) : null
    if (resolvedBasePath) {
      return createElement(BaseFileEmbed, {
        key,
        vaultId,
        filePath: resolvedBasePath,
        target: node.target,
        viewName: node.heading ?? null,
        onOpenNote: (path: string) => onInternalLinkClick?.(path),
      })
    }
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `Base nicht gefunden: ${node.target}`))
  }

  // Note embed — render as styled placeholder container
  // Requirement 5.3: Visually distinct container for note embeds
  const resolvedNotePath = resolveWikilinkTarget(node.target, directoryTree)
  const noteExists = resolvedNotePath !== null

  if (!noteExists) {
    // Requirement 5.5: Placeholder if note not found
    return createElement('span', {
      key,
      className: 'view-mode-embed view-mode-embed--missing',
    }, missingEmbedLabel(vaultId, `Notiz nicht gefunden: ${node.target}`))
  }

  // Before falling into the generic note pipeline: check app.embedRegistry
  // (see ../plugins/compat/embed-registry.ts) for a plugin-registered
  // creator matching this embed's extension — either the apparent one in
  // the link text (e.g. "excalidraw" from "Drawing.excalidraw") or the
  // resolved file's real one (e.g. "md"). A match delegates to that
  // plugin's own embed component instead of rendering the raw note.
  const embedCreator = parsePublicVaultId(vaultId) === null
    ? findEmbedCreatorForTarget(node.target, getLinktextExtension(resolvedNotePath))
    : null
  if (embedCreator) {
    return createElement(RegisteredEmbed, {
      key,
      filePath: resolvedNotePath,
      target: node.target,
      heading: node.heading,
      blockRef: node.blockRef ?? null,
      creator: embedCreator,
    })
  }

  // Render note embed as a component that fetches and displays the content
  return createElement(NoteEmbed, {
    key,
    vaultId,
    filePath: resolvedNotePath,
    target: node.target,
    heading: node.heading,
    blockRef: node.blockRef ?? null,
    directoryTree,
    token,
    embedDepth: embedDepth + 1,
  })
}

/**
 * Renders a CalloutNode as a styled callout box with type-specific icon and color.
 * Uses CALLOUT_TYPE_MAP for icon/color lookup, falls back to 'note' for unknown types.
 * Foldable callouts use <details>/<summary>, non-foldable use plain <div>.
 * Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6
 */
function renderCalloutNode(
  node: CalloutNode,
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string,
  anchorTracker?: ReturnType<typeof createAnchorTracker>,
  _onTagClick?: (tag: string) => void,
  embedDepth: number = 0
): ReactNode {
  // Requirement 7.6: Unknown callout types fall back to 'note' configuration
  const config = CALLOUT_TYPE_MAP[node.calloutType] ?? CALLOUT_TYPE_MAP['note']!
  const Icon = config.icon

  const header = createElement('div', { className: 'view-mode-callout-header' },
    createElement(Icon, { size: 16, className: 'view-mode-callout-icon' }),
    createElement('span', { className: 'view-mode-callout-title' }, node.title)
  )

  const body = createElement('div', { className: 'view-mode-callout-body' },
    // Inline content from the callout's first paragraph (text after the header line)
    node.children.length > 0
      ? createElement('p', { key: `${key}-inline` },
          renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, `${key}-inline`, token, _onTagClick)
        )
      : null,
    renderBlockNodes(node.body, vaultId, directoryTree, onInternalLinkClick, `${key}-body`, token, anchorTracker, _onTagClick, embedDepth)
  )

  // Requirement 7.2: Foldable callouts use <details>/<summary>
  if (node.foldable) {
    return createElement('details', {
      key,
      className: `view-mode-callout view-mode-callout--${node.calloutType} view-mode-callout--foldable`,
      // Requirement 7.3: defaultOpen: true sets the open attribute
      open: node.defaultOpen,
    },
      createElement('summary', null, header),
      body
    )
  }

  // Requirement 7.4: Non-foldable callouts are always visible (no <details>)
  return createElement('div', {
    key,
    className: `view-mode-callout view-mode-callout--${node.calloutType}`,
  }, header, body)
}

/**
 * Renders a Markdown link.
 * External links open in new tab with noopener noreferrer.
 * Internal links: resolve against DirectoryTree, apply broken link styling if not found.
 * Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6
 */
function renderLink(
  node: { url: string; children: PhrasingContent[] },
  vaultId: string,
  directoryTree: DirectoryTree | null,
  onInternalLinkClick: ((targetPath: string) => void) | undefined,
  key: string,
  token?: string
): ReactNode {
  const url = node.url
  const children = renderPhrasingNodes(node.children, vaultId, directoryTree, onInternalLinkClick, key, token)

  // External link (http/https)
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return createElement('a', {
      key,
      href: url,
      target: '_blank',
      rel: 'noopener noreferrer',
      className: 'view-mode-link view-mode-link--external',
    }, ...children)
  }

  // On a public share, only in-page anchors and external links are links (see renderWikilinkNode).
  if (parsePublicVaultId(vaultId) !== null && !url.startsWith('#')) {
    return createElement('span', { key, className: 'view-mode-link--plain' }, ...children)
  }

  return createElement(MarkdownInternalLink, { key, url, directoryTree, onInternalLinkClick }, ...children)
}

/**
 * Internal Markdown link. A component (not inline markup) so it can read the note it sits in
 * from `HostPathContext`: `./` and `../` are relative to that note's folder, and `<…>`, `%20`
 * and `#anchor` are normalised the same way as in Live Preview (`resolveMarkdownLinkTarget`).
 */
function MarkdownInternalLink({ url, directoryTree, onInternalLinkClick, children }: {
  url: string
  directoryTree: DirectoryTree | null
  onInternalLinkClick: ((targetPath: string) => void) | undefined
  children?: ReactNode
}): ReactNode {
  const hostPath = useContext(HostPathContext)
  const target = resolveMarkdownLinkTarget(url, hostPath ?? '')
  const exists = target !== null && pathExistsInTree(directoryTree, target)
  const className = exists
    ? 'view-mode-link view-mode-link--internal'
    : 'view-mode-link view-mode-link--internal view-mode-link--broken'

  return createElement('a', {
    href: '#',
    className,
    'data-link-path': exists ? target : undefined,
    onClick: (e: React.MouseEvent) => {
      e.preventDefault()
      if (target !== null) {
        onInternalLinkClick?.(target)
      } else if (url.startsWith('#')) {
        scrollToHeadingAnchor(decodeURIComponent(url.slice(1)))
      }
    },
  }, children)
}
