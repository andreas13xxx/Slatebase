import { Compartment, EditorState, Transaction, type Extension } from '@codemirror/state'
import { StateField } from '@codemirror/state'
import { type DecorationSet, Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { Range } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import type { DirectoryTree } from '../../types'
import type { PropertyType, PropertyTypeEntry } from '../../state/propertyTypes'
import { buildInlineDecorations, type HideableRange } from './inline-decorations'
import { buildLinkDecorations } from './link-decorations'
import { buildWidgetDecorations, locateFrontmatter, toggleCalloutFoldEffect, codeBlockProcessorsChangedEffect } from './widget-decorations'
import type { ISearchEmbedApiClient } from '../../components/SearchEmbed'
import type { MetadataSuggestApiClient } from '../suggest/metadata-complete'
import type { IBasesEmbedApiClient } from '../../components/bases/BasesEmbed'
import { resolveWikilinkTarget } from '../../plugins/link-resolver'
import { getAliasMapSnapshot } from '../../state/aliasStore'
import { onCodeBlockProcessorsChanged } from '../../plugins/compat/code-block-processor-registry'
import { requestHoverPreview, dismissHoverPreview } from '../../plugins/compat/hover-link-bus'
import { editorInfoField } from '../editor-state-fields'
import { openExternalUrl } from '../../utils/externalUrl'
import { resolveMarkdownLinkTarget } from '../../utils/internalLink'

/** Narrows the host client, which may lack `searchVault`, for ```` ```query ```` blocks. */
function hasSearch<T extends object>(client: T | null | undefined): client is T & ISearchEmbedApiClient {
  return !!client && typeof (client as Partial<ISearchEmbedApiClient>).searchVault === 'function'
}

/**
 * Options for creating the Live Preview extension.
 */
export interface LivePreviewOptions {
  /** Vault ID for resolving embeds and wikilinks. */
  vaultId: string
  /** Directory tree for link resolution. */
  directoryTree: DirectoryTree | null
  /** Auth token for image URLs. */
  token?: string
  /** Callback when an internal link is clicked. */
  onInternalLinkClick?: (target: string) => void
  /** Callback when a checkbox is toggled. */
  onCheckboxToggle?: (line: number, checked: boolean) => void
  /** Per-vault property type registry, for the interactive frontmatter editor. */
  typeRegistry?: PropertyTypeEntry[] | null
  /** Callback to persist an explicit type choice for a property key to the vault's type registry. */
  onPropertyTypeChange?: (key: string, type: PropertyType) => void
  /** How the frontmatter shows (app.json `propertiesInDocument`); default `visible`. */
  propertiesInDocument?: 'visible' | 'hidden' | 'source'
  /** API client, for an embedded Bases view (`![[file.base]]`) to query the vault. */
  apiClient?: (IBasesEmbedApiClient & MetadataSuggestApiClient & Partial<ISearchEmbedApiClient>) | null
  /** Whether the `bases` feature is on; gates rendering of inline ```` ```base ```` blocks. */
  basesEnabled?: boolean
  /**
   * Callback when the user right-clicks a rendered link (`.cm-lp-link` /
   * `.cm-lp-wikilink`) in Live Preview — lets the caller show a link-specific
   * context menu (Obsidian's `url-menu`/`file-menu`) instead of the generic
   * editor one. Unset in raw source mode, where links aren't rendered as
   * distinct DOM elements to target.
   */
  onLinkContextMenu?: (x: number, y: number, link: { kind: 'internal'; target: string } | { kind: 'external'; url: string }) => void
}

/**
 * Represents the live preview state — decorations built from the document
 * with cursor-aware reveal/hide logic.
 */
export interface LivePreviewState {
  /** Set of decoration ranges currently "revealed" (cursor is inside). */
  revealedRanges: DecorationSet
  /** All active decorations (headings, bold, links, etc.). */
  decorations: DecorationSet
}

/**
 * StateField that tracks which callouts are currently folded.
 * Stores a Set of position keys (`${from}:${to}`) for folded callouts.
 * Responds to `toggleCalloutFoldEffect` dispatched by the CalloutIconWidget.
 */
const calloutFoldState = StateField.define<Set<string>>({
  create() {
    return new Set()
  },
  update(value, tr) {
    let changed = false
    let newSet = value

    for (const effect of tr.effects) {
      if (effect.is(toggleCalloutFoldEffect)) {
        if (!changed) {
          newSet = new Set(value)
          changed = true
        }
        const key = `${effect.value.from}:${effect.value.to}`
        // Toggle: if key is in set, remove it (back to default); otherwise add it (invert default)
        if (newSet.has(key)) {
          newSet.delete(key)
        } else {
          newSet.add(key)
        }
      }
    }

    // If doc changed, remap positions (clear stale keys)
    if (tr.docChanged && newSet.size > 0) {
      // Position-based keys become invalid on doc changes — clear them.
      // The fold defaults from the markdown (+/-) will take over.
      return new Set()
    }

    return newSet
  },
})

/**
 * Builds decoration ranges from the Lezer Markdown syntax tree.
 * Uses buildInlineDecorations for headings, bold, italic, strikethrough, inline code.
 * Uses buildLinkDecorations for standard links [text](url) and wikilinks [[target]].
 * Uses buildWidgetDecorations for embeds, checkboxes, callouts, code blocks, blockquotes.
 *
 * @param state - The current editor state
 * @param options - Live preview options (used for link resolution, callbacks, etc.)
 * @returns Object with decoration ranges and hideable marker ranges
 */
function buildDecorations(
  state: import('@codemirror/state').EditorState,
  options: LivePreviewOptions
): { decorations: Range<Decoration>[]; hideableRanges: HideableRange[] } {
  // Phase 1: Inline decorations (headings, bold, italic, strikethrough, inline code)
  const inline = buildInlineDecorations(state)

  // Phase 2: Link decorations (standard links [text](url) + wikilinks [[target]])
  const links = buildLinkDecorations(state, {
    onInternalLinkClick: options.onInternalLinkClick,
    directoryTree: options.directoryTree,
    sourcePath: state.field(editorInfoField, false)?.file?.path ?? '',
  })

  // Read callout fold state
  const foldedCallouts = state.field(calloutFoldState, false) ?? new Set<string>()

  // Phase 3: Widget decorations (embeds, checkboxes, callouts, code blocks, blockquotes)
  const fileInfo = state.field(editorInfoField, false)
  const widgets = buildWidgetDecorations(state, {
    vaultId: options.vaultId,
    token: options.token,
    sourcePath: fileInfo?.file?.path ?? '',
    onCheckboxToggle: options.onCheckboxToggle,
    foldedCallouts,
    directoryTree: options.directoryTree,
    typeRegistry: options.typeRegistry,
    onPropertyTypeChange: options.onPropertyTypeChange,
    propertiesInDocument: options.propertiesInDocument,
    apiClient: options.apiClient,
    basesEnabled: options.basesEnabled,
    searchApiClient: hasSearch(options.apiClient) ? options.apiClient : null,
    onInternalLinkClick: options.onInternalLinkClick,
  })

  // Frontmatter that is not shown as properties (hidden, or raw YAML) is left alone by the other passes:
  // its lines would otherwise be styled like headings, lists or links
  const frontmatterEnd = (options.propertiesInDocument ?? 'visible') === 'visible' ? 0 : widgets.frontmatterEnd
  const outsideFrontmatter = <T extends { from: number }>(item: T): boolean => item.from >= frontmatterEnd

  // Merge all decorations and hideable ranges
  const decorations = [
    ...inline.decorations.filter(outsideFrontmatter),
    ...links.decorations.filter(outsideFrontmatter),
    ...widgets.decorations,
  ]

  const hideableRanges = [
    ...inline.hideableRanges.filter(outsideFrontmatter),
    ...links.hideableRanges.filter(outsideFrontmatter),
    ...widgets.hideableRanges,
  ]

  return { decorations, hideableRanges }
}

/**
 * Filters decorations by removing replace decorations whose hideable range
 * belongs to a group that the cursor is inside. When the cursor is anywhere
 * within a formatting node (between groupFrom and groupTo), ALL markers of
 * that node are revealed so the raw Markdown syntax becomes visible.
 *
 * Non-replace decorations (mark, line) are always kept.
 *
 * @param decorations - All computed decorations
 * @param hideableRanges - Ranges where Decoration.replace() hides markers
 * @param cursorFrom - Cursor selection start position
 * @param cursorTo - Cursor selection end position
 * @returns A DecorationSet with cursor-intersecting replace decorations removed
 */
function filterDecorationsForCursor(
  decorations: Range<Decoration>[],
  hideableRanges: HideableRange[],
  cursorFrom: number,
  cursorTo: number
): DecorationSet {
  // Find which GROUP ranges the cursor is inside.
  // A group is "active" if the cursor is anywhere between groupFrom and groupTo.
  const activeGroups = hideableRanges.filter(
    range => cursorFrom >= range.groupFrom && cursorTo <= range.groupTo
  )

  // If no groups are active, return all decorations as-is
  if (activeGroups.length === 0) {
    return Decoration.set(decorations, true)
  }

  // Collect all individual hideable ranges that belong to active groups
  const revealedSet = new Set<string>()
  for (const range of hideableRanges) {
    // Check if this range belongs to an active group
    const belongsToActiveGroup = activeGroups.some(
      active => range.groupFrom === active.groupFrom && range.groupTo === active.groupTo
    )
    if (belongsToActiveGroup) {
      revealedSet.add(`${range.from}:${range.to}`)
    }
  }

  // Filter out decorations that match revealed ranges
  const filtered: Range<Decoration>[] = []
  for (const deco of decorations) {
    // Only the hiding (replace) decorations go; marks on the same range (`cm-formatting*`) stay, so revealed markers keep their class.
    if (deco.value.point && revealedSet.has(`${deco.from}:${deco.to}`)) {
      continue
    }
    filtered.push(deco)
  }

  return Decoration.set(filtered, true)
}

/**
 * Creates the StateField that manages live preview decorations.
 * The field recalculates decorations when the document changes or cursor moves.
 *
 * @param options - Live preview options
 * @returns A StateField extension that provides decorations
 */
export function createLivePreviewField(options: LivePreviewOptions): Extension {
  // Track whether the user has interacted (clicked/typed) — cursor reveal
  // is deferred until then, so the initial view shows everything rendered.
  let userHasInteracted = false

  const field = StateField.define<DecorationSet>({
    create(state) {
      // Initial render: no cursor filtering — show everything formatted
      const { decorations } = buildDecorations(state, options)
      return Decoration.set(decorations, true)
    },

    update(value, tr) {
      // Detect first user interaction (selection change from user action, not programmatic)
      if (tr.selection && !userHasInteracted) {
        userHasInteracted = true
      }

      // Recalculate if document changed, selection moved, callout fold toggled,
      // or the syntax tree was updated (async Lezer parse completion)
      const hasFoldEffect = tr.effects.some(e => e.is(toggleCalloutFoldEffect) || e.is(codeBlockProcessorsChangedEffect))
      if (tr.docChanged || tr.selection || hasFoldEffect || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
        const { decorations, hideableRanges } = buildDecorations(tr.state, options)

        // Only apply cursor-aware filtering after user has interacted
        if (userHasInteracted) {
          const cursor = tr.state.selection.main
          return filterDecorationsForCursor(decorations, hideableRanges, cursor.from, cursor.to)
        }

        return Decoration.set(decorations, true)
      }

      return value
    },

    provide(field) {
      return EditorView.decorations.from(field)
    }
  })

  return [calloutFoldState, field, processorChangeWatcher, ...(options.propertiesInDocument === 'hidden' ? [hiddenFrontmatterGuard] : [])]
}

/**
 * Tells the field to build again when a plugin registers or removes a code block processor. A plugin
 * that finishes loading after the note was drawn would otherwise leave its blocks as plain code until
 * the next edit.
 */
const processorChangeWatcher = ViewPlugin.fromClass(class {
  private readonly unsubscribe: () => void

  constructor(view: EditorView) {
    this.unsubscribe = onCodeBlockProcessorsChanged(() => {
      view.dispatch({ effects: codeBlockProcessorsChangedEffect.of(null) })
    })
  }

  destroy(): void {
    this.unsubscribe()
  }
})

/**
 * With the properties hidden, the user cannot see the frontmatter, so typing and deleting must not
 * reach it: an edit of the user that starts inside the block (including at the very start of the note,
 * where the cursor sits when a note opens) is dropped. Edits made by code (a reload from disk, a
 * command that adds a property) go through.
 */
const hiddenFrontmatterGuard: Extension = [
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(Transaction.userEvent) === undefined) return tr
    // Undo and redo may take back what a command did to the block
    if (tr.isUserEvent('undo') || tr.isUserEvent('redo')) return tr
    const block = locateFrontmatter(tr.startState.doc)
    if (!block) return tr
    let touches = false
    // An edit that replaces the block as a whole (select all, then delete or paste) is the user's decision
    tr.changes.iterChanges((fromA, toA) => { if (fromA < block.end && !(fromA === 0 && toA >= block.end)) touches = true })
    return touches ? [] : tr
  }),
  // Arrow keys and clicks skip over the hidden block
  EditorView.atomicRanges.of((view) => {
    const block = locateFrontmatter(view.state.doc)
    return block ? Decoration.set([Decoration.replace({}).range(0, block.end)]) : Decoration.none
  }),
]

/**
 * Creates the Live Preview extension set.
 * Returns a Compartment-wrapped extension that can be toggled on/off.
 *
 * The extension uses a CM6 StateField to:
 * 1. Parse the document via the Lezer Markdown syntax tree
 * 2. Create decorations for formatted elements (headings, bold, italic, etc.)
 * 3. Track cursor position — when cursor enters a decorated range, remove
 *    that decoration to reveal raw Markdown syntax
 * 4. Re-apply decorations when cursor leaves the range
 *
 * @param options - Configuration for link resolution, callbacks, etc.
 * @returns A CM6 Extension (Compartment-wrapped for toggle support)
 */
export function createLivePreviewExtension(options: LivePreviewOptions): Extension {
  const compartment = new Compartment()
  return compartment.of(createLivePreviewField(options))
}

/**
 * Creates a live preview extension wrapped in the provided Compartment.
 * This allows external toggle control (enable/disable live preview).
 *
 * @param compartment - The Compartment instance for toggle control
 * @param options - Configuration for the live preview extension
 * @param enabled - Whether live preview is enabled
 * @returns The Compartment configuration (pass to EditorView.dispatch as effect)
 */
export function createLivePreviewCompartmentExtension(
  compartment: Compartment,
  options: LivePreviewOptions,
  enabled: boolean
): Extension {
  if (!enabled) {
    return compartment.of([])
  }
  return compartment.of([
    createLivePreviewField(options),
    createLivePreviewClickHandler(options),
    createLinkContextMenuHandler(options),
    createLinkHoverPreviewHandler(options),
  ])
}

/**
 * Creates a ViewPlugin that shows a link-specific context menu on right-click
 * over a rendered link (`.cm-lp-link` for standard Markdown links, matching
 * Obsidian's `url-menu`; `.cm-lp-wikilink` for internal wikilinks, matching
 * `file-menu`) instead of the editor's generic one. A right-click anywhere
 * else in the document is left alone (`return false`) for the generic
 * `contextmenu` listener on the editor container to handle.
 */
export function createLinkContextMenuHandler(options: LivePreviewOptions): Extension {
  return ViewPlugin.define(
    () => ({ update() { /* DOM-event-only plugin */ } }),
    {
      eventHandlers: {
        contextmenu(event: MouseEvent) {
          if (!options.onLinkContextMenu) return false
          const target = event.target as HTMLElement | null
          if (!target) return false

          const linkElement = target.closest('.cm-lp-link') as HTMLElement | null
          if (linkElement) {
            const url = linkElement.getAttribute('data-url')
            if (url) {
              event.preventDefault()
              options.onLinkContextMenu(event.clientX, event.clientY, { kind: 'external', url })
              return true
            }
          }

          const wikilinkElement = target.closest('.cm-lp-wikilink') as HTMLElement | null
          if (wikilinkElement) {
            const wikilinkTarget = wikilinkElement.getAttribute('data-target')
            if (wikilinkTarget) {
              event.preventDefault()
              options.onLinkContextMenu(event.clientX, event.clientY, { kind: 'internal', target: wikilinkTarget })
              return true
            }
          }

          return false
        },
      },
    },
  )
}

/**
 * Creates a ViewPlugin that asks for a page preview while the pointer rests on a rendered wikilink
 * (hover source `editor`). The popover (`HoverPreview`) decides whether it shows: the vault's
 * page-preview.json can require Ctrl for this source. A `[[Note#Heading]]` previews that section.
 */
export function createLinkHoverPreviewHandler(options: LivePreviewOptions): Extension {
  return ViewPlugin.define((view) => {
    function handleMouseover(event: MouseEvent) {
      const link = (event.target as HTMLElement | null)?.closest('.cm-lp-wikilink') as HTMLElement | null
      const raw = link?.getAttribute('data-target')
      if (!link || !raw) return
      const hash = raw.indexOf('#')
      const note = hash === -1 ? raw : raw.slice(0, hash)
      const heading = hash === -1 ? '' : raw.slice(hash + 1)
      if (!note) return
      const path = resolveWikilinkTarget(note, options.directoryTree, undefined, getAliasMapSnapshot())
      if (!path) return
      requestHoverPreview({
        linkPath: path,
        targetEl: link,
        source: 'editor',
        ...(heading && !heading.startsWith('^') ? { heading } : {}),
      })
    }
    function handleMouseout(event: MouseEvent) {
      if ((event.target as HTMLElement | null)?.closest('.cm-lp-wikilink')) dismissHoverPreview()
    }

    view.dom.addEventListener('mouseover', handleMouseover)
    view.dom.addEventListener('mouseout', handleMouseout)

    return {
      destroy() {
        view.dom.removeEventListener('mouseover', handleMouseover)
        view.dom.removeEventListener('mouseout', handleMouseout)
      }
    }
  })
}

/**
 * Creates a ViewPlugin that intercepts clicks on links in live-preview mode.
 * Uses a capture-phase mousedown listener to fire BEFORE CM6's selection logic.
 * Plain click on a link follows it; click elsewhere lets CM6 handle cursor placement.
 */
export function createLivePreviewClickHandler(options: LivePreviewOptions): Extension {
  return ViewPlugin.define((view) => {
    function handleMousedown(event: MouseEvent) {
      // Don't intercept if modifier keys are held
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return
      }

      // Only handle left-click
      if (event.button !== 0) {
        return
      }

      const target = event.target as HTMLElement | null
      if (!target) {
        return
      }

      // Check if clicked element is a rendered link
      const linkElement = target.closest('.cm-lp-link') as HTMLElement | null
      const wikilinkElement = target.closest('.cm-lp-wikilink') as HTMLElement | null

      if (linkElement) {
        const url = linkElement.getAttribute('data-url')
        if (url) {
          event.preventDefault()
          event.stopPropagation()
          if (!openExternalUrl(url) && options.onInternalLinkClick) {
            const sourcePath = view.state.field(editorInfoField, false)?.file?.path ?? ''
            const resolved = resolveMarkdownLinkTarget(url, sourcePath)
            if (resolved) options.onInternalLinkClick(resolved)
          }
          return
        }
      }

      if (wikilinkElement) {
        const wikilinkTarget = wikilinkElement.getAttribute('data-target')
        if (wikilinkTarget && options.onInternalLinkClick) {
          event.preventDefault()
          event.stopPropagation()
          // Resolve wikilink target against directory tree (adds .md if needed)
          const resolvedPath = resolveWikilinkTarget(wikilinkTarget, options.directoryTree, undefined, getAliasMapSnapshot())
          options.onInternalLinkClick(resolvedPath ?? `${wikilinkTarget}.md`)
          return
        }
      }
    }

    // Register on capture phase to fire before CM6's internal handlers
    view.dom.addEventListener('mousedown', handleMousedown, true)

    return {
      destroy() {
        view.dom.removeEventListener('mousedown', handleMousedown, true)
      }
    }
  })
}
