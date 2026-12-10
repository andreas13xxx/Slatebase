import { EditorState, type Extension } from '@codemirror/state'
import { translateNow, type TranslationKey } from '../i18n'

/**
 * CodeMirror's own search / go-to-line panel texts (`@codemirror/search` calls `state.phrase(...)`),
 * keyed by CM's English source phrase. Without this the panel shows English labels in the German UI.
 */
const CM_SEARCH_PHRASES: Readonly<Record<string, TranslationKey>> = {
  Find: 'commonUi.c_cm_find',
  Replace: 'commonUi.c_cm_replace',
  next: 'commonUi.c_cm_next',
  previous: 'commonUi.c_cm_previous',
  all: 'commonUi.c_cm_all',
  'match case': 'commonUi.c_cm_matchCase',
  regexp: 'commonUi.c_cm_regexp',
  'by word': 'commonUi.c_cm_byWord',
  replace: 'commonUi.c_cm_replaceOne',
  'replace all': 'commonUi.c_cm_replaceAll',
  close: 'commonUi.c_cm_close',
  'current match': 'commonUi.c_cm_currentMatch',
  'on line': 'commonUi.c_cm_onLine',
  'replaced $ matches': 'commonUi.c_cm_replacedMatches',
  'replaced match on line $': 'commonUi.c_cm_replacedOnLine',
  'Go to line': 'commonUi.c_cm_goToLine',
  go: 'commonUi.c_cm_go',
}

/** The CM source phrases this module translates (for tests). */
export const CM_SEARCH_PHRASE_KEYS = Object.keys(CM_SEARCH_PHRASES)

/**
 * `EditorState.phrases` for CodeMirror's search panel in the current UI language.
 * Read when the editor state is built, so a language switch applies to the next editor mount.
 */
export function cmSearchPhrases(): Extension {
  const phrases: Record<string, string> = {}
  for (const [source, key] of Object.entries(CM_SEARCH_PHRASES)) phrases[source] = translateNow(key)
  return EditorState.phrases.of(phrases)
}
