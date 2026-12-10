/**
 * "Copy as Markdown" (Obsidian 1.16): puts the whole note, including its properties
 * (frontmatter), on the clipboard.
 *
 * @module utils/copyNoteAsMarkdown
 */
import { showToast } from '../components/ToastNotification'
import { translateNow } from '../i18n'
import type { TabEntry } from '../state/tabState'

/** The parts of a tab the copy needs; a full `TabEntry` satisfies it. */
export type CopyableNoteTab = Pick<TabEntry, 'filePath' | 'content' | 'editBuffer' | 'loading' | 'error'>

/** Result of resolving the text to copy: the Markdown, or the concrete reason there is none. */
export type NoteMarkdownResult = { ok: true; markdown: string } | { ok: false; reason: string }

/** Whether a path names a Markdown note (the only thing "Copy as Markdown" applies to). */
export function isMarkdownNotePath(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath)
}

/**
 * Resolves the Markdown of a tab: the unsaved editor buffer when there is one, else the loaded content.
 * The text is taken as is, so the properties block stays in front of the body.
 */
export function resolveNoteMarkdown(tab: CopyableNoteTab | null | undefined): NoteMarkdownResult {
  if (!tab) return { ok: false, reason: translateNow('copyMarkdown.noNote') }
  if (!isMarkdownNotePath(tab.filePath)) return { ok: false, reason: translateNow('copyMarkdown.notMarkdown') }
  if (tab.error) return { ok: false, reason: translateNow('copyMarkdown.loadFailed', { error: tab.error }) }
  if (tab.loading) return { ok: false, reason: translateNow('copyMarkdown.stillLoading') }
  return { ok: true, markdown: tab.editBuffer ?? tab.content }
}

/**
 * Copies the note of the given tab as Markdown and tells the user what happened: a success toast,
 * or an error toast that names the reason (no note, still loading, clipboard missing or refused).
 */
export async function copyNoteAsMarkdown(tab: CopyableNoteTab | null | undefined): Promise<void> {
  const result = resolveNoteMarkdown(tab)
  if (!result.ok) {
    showToast('error', translateNow('copyMarkdown.failed', { reason: result.reason }))
    return
  }
  if (!navigator.clipboard?.writeText) {
    showToast('error', translateNow('copyMarkdown.failed', { reason: translateNow('copyMarkdown.noClipboard') }))
    return
  }
  try {
    await navigator.clipboard.writeText(result.markdown)
    showToast('success', translateNow('copyMarkdown.copied'))
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : translateNow('copyMarkdown.refused')
    showToast('error', translateNow('copyMarkdown.failed', { reason: detail }))
  }
}
