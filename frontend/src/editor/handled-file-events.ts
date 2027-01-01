/**
 * Paste and drop events whose files a plugin already stored through `ClipboardManager.handlePaste/handleDrop`.
 * The editor's own paste and drop handling skips them so a file is never inserted twice. A marker set rather than
 * `defaultPrevented`: CodeMirror cancels every file drop itself, so that flag says nothing here.
 */
const handled = new WeakSet<Event>()

/** Records that the files of `evt` were taken care of. */
export function markFileEventHandled(evt: Event): void {
  handled.add(evt)
}

/** Whether a plugin already took care of the files of `evt`. */
export function isFileEventHandled(evt: Event): boolean {
  return handled.has(evt)
}
