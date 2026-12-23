import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import type { Extension } from '@codemirror/state'

/**
 * Creates a CM6 theme that references Slatebase CSS Custom Properties.
 * No hardcoded colors — all values come from Design Tokens.
 * Automatically adapts to Dark/Light mode via CSS variable resolution.
 */
export function createSlatebaseTheme(): Extension {
  return EditorView.theme({
    '&': {
      fontFamily: 'var(--font-sans)',
      backgroundColor: 'var(--bg-elevated)',
      color: 'var(--text-primary)',
      height: '100%',
    },
    '.cm-scroller': {
      overflow: 'auto',
    },
    '.cm-content': {
      // Zero basis: a plugin that lets the scroller wrap (Breadcrumbs puts a full-width bar into it) would
      // otherwise push the content below the gutters, because its natural width fills the whole row.
      flexBasis: '0',
      minWidth: '0',
      fontFamily: 'var(--font-mono)',
      caretColor: 'var(--text-primary)',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--text-primary)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
      backgroundColor: 'var(--accent-light)',
    },
    '.cm-activeLine': {
      backgroundColor: 'var(--sidebar-hover)',
    },
    '.cm-gutters': {
      backgroundColor: 'var(--bg-surface)',
      color: 'var(--text-subtle)',
      borderRight: '1px solid var(--border-subtle)',
    },
    // Fold gutter alone (no line numbers): no bar, just the chevrons.
    '.cm-gutters:not(:has(.cm-lineNumbers))': {
      backgroundColor: 'transparent',
      borderRight: 'none',
    },
    '.cm-foldGutter': {
      width: '16px',
    },
    '.cm-foldGutter .cm-gutterElement': {
      cursor: 'pointer',
      textAlign: 'center',
      padding: '0',
    },
    // Open chevrons appear on hover (or on touch devices, where there is no hover); folded ones always show.
    '.cm-fold-marker--open': {
      opacity: '0',
      transition: 'opacity 0.1s',
    },
    '&:hover .cm-fold-marker--open, .cm-gutterElement:hover > .cm-fold-marker--open': {
      opacity: '1',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--sidebar-active)',
      color: 'var(--text-secondary)',
    },
    '.cm-searchMatch': {
      backgroundColor: 'var(--search-match-bg)',
      color: 'var(--search-match-text)',
    },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'var(--search-active-bg)',
    },
    '&.cm-focused .cm-matchingBracket': {
      backgroundColor: 'var(--accent-light)',
      outline: '1px solid var(--accent)',
    },
    '&.cm-focused .cm-nonmatchingBracket': {
      backgroundColor: 'var(--danger-bg)',
      outline: '1px solid var(--danger)',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--bg-surface)',
      border: '1px solid var(--border-subtle)',
      color: 'var(--text-subtle)',
    },
    '.cm-tooltip': {
      backgroundColor: 'var(--bg-elevated)',
      border: '1px solid var(--border-default)',
      color: 'var(--text-primary)',
    },
    '.cm-tooltip-autocomplete': {
      backgroundColor: 'var(--bg-elevated)',
      border: '1px solid var(--border-default)',
    },
    '.cm-completionLabel': {
      color: 'var(--text-primary)',
    },
    '.cm-completionMatchedText': {
      color: 'var(--accent)',
      textDecoration: 'none',
    },
    '.cm-panels': {
      backgroundColor: 'var(--bg-surface)',
      borderBottom: '1px solid var(--border-subtle)',
      color: 'var(--text-primary)',
    },
    // CM's base theme gives `.cm-button` a gradient `background-image` (the light one, as this theme is not
    // flagged dark). An image paints over `background-color`, so it must be switched off explicitly —
    // otherwise dark mode shows light text on a light gradient.
    '.cm-panels button, .cm-panels .cm-button': {
      color: 'var(--text-primary)',
      backgroundColor: 'var(--bg-elevated)',
      backgroundImage: 'none',
      border: '1px solid var(--border-default)',
      borderRadius: '4px',
    },
    '.cm-panels button:hover, .cm-panels .cm-button:hover': {
      backgroundColor: 'var(--sidebar-hover)',
      backgroundImage: 'none',
    },
    '.cm-panels button:active, .cm-panels .cm-button:active': {
      backgroundColor: 'var(--accent-light)',
      backgroundImage: 'none',
    },
    '.cm-panels button:focus-visible, .cm-panels .cm-textfield:focus-visible': {
      outline: '2px solid var(--accent)',
      outlineOffset: '1px',
    },
    '.cm-textfield': {
      backgroundColor: 'var(--bg-elevated)',
      border: '1px solid var(--border-default)',
      borderRadius: '4px',
      color: 'var(--text-primary)',
    },
    '.cm-panels input[type=checkbox]': {
      accentColor: 'var(--accent)',
    },
  })
}

/**
 * Creates a CM6 highlight style using Design Token colors.
 * Maps Lezer syntax tags to CSS custom properties.
 * Returns a syntaxHighlighting extension ready to use.
 */
export function createSlatebaseHighlightStyle(): Extension {
  const highlightStyle = HighlightStyle.define([
    { tag: tags.heading, color: 'var(--accent-text)', fontWeight: 'bold' },
    { tag: tags.emphasis, fontStyle: 'italic' },
    { tag: tags.strong, color: 'var(--text-primary)', fontWeight: 'bold' },
    { tag: tags.keyword, color: 'var(--accent)' },
    { tag: tags.string, color: 'var(--success)' },
    { tag: tags.comment, color: 'var(--text-subtle)', fontStyle: 'italic' },
    { tag: tags.link, color: 'var(--accent-text)', textDecoration: 'underline' },
    { tag: tags.url, color: 'var(--accent-text)' },
    { tag: tags.monospace, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' },
    { tag: tags.processingInstruction, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' },
    { tag: tags.strikethrough, textDecoration: 'line-through', color: 'var(--text-subtle)' },
    { tag: tags.atom, color: 'var(--accent)' },
    { tag: tags.bool, color: 'var(--accent)' },
    { tag: tags.number, color: 'var(--warning)' },
    { tag: tags.operator, color: 'var(--text-secondary)' },
    { tag: tags.punctuation, color: 'var(--text-subtle)' },
    { tag: tags.meta, color: 'var(--text-subtle)' },
    { tag: tags.contentSeparator, color: 'var(--border-strong)' },
    { tag: tags.definition(tags.variableName), color: 'var(--accent-text)' },
    { tag: tags.function(tags.variableName), color: 'var(--accent)' },
    { tag: tags.typeName, color: 'var(--warning)' },
    { tag: tags.className, color: 'var(--warning)' },
    { tag: tags.propertyName, color: 'var(--accent-text)' },
    { tag: tags.labelName, color: 'var(--text-secondary)' },
    { tag: tags.attributeName, color: 'var(--accent-text)' },
    { tag: tags.attributeValue, color: 'var(--success)' },
    { tag: tags.tagName, color: 'var(--danger-text)' },
    { tag: tags.angleBracket, color: 'var(--text-subtle)' },
    { tag: tags.quote, color: 'var(--text-secondary)', fontStyle: 'italic' },
  ])

  return syntaxHighlighting(highlightStyle)
}
