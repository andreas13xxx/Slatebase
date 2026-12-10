/**
 * SearchExplanation — "explain search terms": renders the query the server parsed
 * (`SearchQueryNode`) as a nested list in plain words. All values come from the user's
 * own query and are rendered as React text.
 */

import type { ReactNode } from 'react'
import { useTranslation } from '../i18n'
import type { TranslationKey } from '../i18n'
import type { SearchQueryNode, SearchScopeOperator } from '../state/searchState'

const SCOPE_KEYS: Record<SearchScopeOperator, TranslationKey> = {
  line: 'search.explain.scope.line',
  section: 'search.explain.scope.section',
  block: 'search.explain.scope.block',
  content: 'search.explain.scope.content',
  task: 'search.explain.scope.task',
  'task-todo': 'search.explain.scope.taskTodo',
  'task-done': 'search.explain.scope.taskDone',
  'match-case': 'search.explain.scope.matchCase',
  'ignore-case': 'search.explain.scope.ignoreCase',
}

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string

/** The one-line description of a node, or its heading when it has children. */
function describe(node: SearchQueryNode, t: Translate): string {
  switch (node.kind) {
    case 'and':
      return node.children.length === 0 ? t('search.explain.empty') : t('search.explain.and')
    case 'or':
      return t('search.explain.or')
    case 'not':
      return t('search.explain.not')
    case 'text':
      return t(node.phrase ? 'search.explain.phrase' : 'search.explain.text', { value: node.value })
    case 'regex':
      return t('search.explain.regex', { value: node.source })
    case 'field':
      return t(node.op === 'path' ? 'search.explain.fieldPath' : 'search.explain.fieldFile')
    case 'scope':
      return t(SCOPE_KEYS[node.op])
    case 'file':
      if (node.op === 'tag') return t('search.explain.tag', { value: node.value })
      if (node.op === 'property') {
        return node.propertyValue !== undefined
          ? t('search.explain.propertyValue', { key: node.propertyKey ?? node.value, value: node.propertyValue })
          : t('search.explain.property', { value: node.propertyKey ?? node.value })
      }
      if (node.op === 'file') return t(node.regex ? 'search.explain.fileRegex' : 'search.explain.file', { value: node.value })
      if (node.regex) return t('search.explain.pathRegex', { value: node.value })
      return t(/[*?]/.test(node.value) ? 'search.explain.pathGlob' : 'search.explain.path', { value: node.value })
  }
}

function children(node: SearchQueryNode): SearchQueryNode[] {
  if (node.kind === 'and' || node.kind === 'or') return node.children
  if (node.kind === 'not' || node.kind === 'field' || node.kind === 'scope') return [node.child]
  return []
}

function ExplainItem({ node, t }: { node: SearchQueryNode; t: Translate }): ReactNode {
  const kids = children(node)
  return (
    <li className="search-explanation__item">
      <span>{describe(node, t)}</span>
      {kids.length > 0 && (
        <ul className="search-explanation__list">
          {kids.map((child, i) => <ExplainItem key={i} node={child} t={t} />)}
        </ul>
      )}
    </li>
  )
}

/** Renders the explanation of a parsed query. */
export function SearchExplanation({ query }: { query: SearchQueryNode }) {
  const { t } = useTranslation()
  return (
    <div className="search-explanation" role="note" aria-label={t('search.explain.title')}>
      <div className="search-explanation__title">{t('search.explain.title')}</div>
      <ul className="search-explanation__list search-explanation__list--root">
        <ExplainItem node={query} t={t} />
      </ul>
    </div>
  )
}
