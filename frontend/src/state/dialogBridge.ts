/**
 * Promise-based bridge to the app's own dialogs, for code that runs outside
 * React (core commands, plugin shims, store helpers) and used to call
 * `window.prompt` / `window.confirm`.
 *
 * `DialogHost` registers itself as the single handler. Requests are queued, so
 * one dialog shows at a time. Without a host (unit tests, or before the app is
 * mounted) the functions fall back to the browser's native dialogs, so a call
 * never hangs and never silently answers "no".
 *
 * @module dialogBridge
 */

/** Options for {@link showPromptDialog}. */
export interface PromptDialogOptions {
  title: string
  /** Text shown above the input. */
  label?: string
  defaultValue?: string
  confirmLabel?: string
}

/** Options for {@link showConfirmDialog}. */
export interface ConfirmDialogOptions {
  title?: string
  message: string
  confirmLabel?: string
  variant?: 'danger' | 'primary'
}

/** One button of {@link showChoiceDialog}. */
export interface ChoiceDialogChoice {
  /** Value the dialog resolves to when this button is pressed. */
  value: string
  label: string
  variant?: 'danger' | 'primary'
}

/** Options for {@link showChoiceDialog}. */
export interface ChoiceDialogOptions {
  title: string
  message: string
  /** Buttons in display order; a Cancel button is always added in front. */
  choices: ChoiceDialogChoice[]
}

/** Options for {@link showFolderPickerDialog} and {@link showNotePickerDialog}. */
export interface PickerDialogOptions {
  vaultId: string
  /** Name of the file being moved or merged. */
  itemName: string
  /** Vault-relative path of that file. */
  itemPath: string
}

/** One queued dialog request; `resolve` receives the answer (`null`/`false` = cancelled). */
export type DialogRequest =
  | { kind: 'prompt'; options: PromptDialogOptions; resolve: (value: string | null) => void }
  | { kind: 'confirm'; options: ConfirmDialogOptions; resolve: (value: boolean) => void }
  | { kind: 'choice'; options: ChoiceDialogOptions; resolve: (value: string | null) => void }
  | { kind: 'folder'; options: PickerDialogOptions; resolve: (value: string | null) => void }
  | { kind: 'note'; options: PickerDialogOptions; resolve: (value: string | null) => void }

type Handler = (request: DialogRequest) => void

let handler: Handler | null = null

/** Registers the dialog host. Returns the unregister function. */
export function registerDialogHost(next: Handler): () => void {
  handler = next
  return () => {
    if (handler === next) handler = null
  }
}

/** True while a host is mounted (the dialogs are the app's own, not the browser's). */
export function hasDialogHost(): boolean {
  return handler !== null
}

/** Asks for a line of text. Resolves to `null` when cancelled. */
export function showPromptDialog(options: PromptDialogOptions): Promise<string | null> {
  const h = handler
  if (!h) return Promise.resolve(window.prompt(options.label ?? options.title, options.defaultValue ?? ''))
  return new Promise((resolve) => h({ kind: 'prompt', options, resolve }))
}

/** Asks a yes/no question. Resolves to `false` when cancelled. */
export function showConfirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  const h = handler
  if (!h) return Promise.resolve(window.confirm(options.message))
  return new Promise((resolve) => h({ kind: 'confirm', options, resolve }))
}

/**
 * Asks the user to pick one of several actions. Resolves to the chosen `value`, or `null` when cancelled.
 * Without a dialog host (tests) it falls back to a native confirm that selects the LAST choice.
 */
export function showChoiceDialog(options: ChoiceDialogOptions): Promise<string | null> {
  const h = handler
  if (!h) {
    const last = options.choices[options.choices.length - 1]
    return Promise.resolve(last && window.confirm(`${options.message}\n\n${last.label}?`) ? last.value : null)
  }
  return new Promise((resolve) => h({ kind: 'choice', options, resolve }))
}

/** Lets the user pick a target folder ('' = vault root). Resolves to `null` when cancelled. */
export function showFolderPickerDialog(options: PickerDialogOptions): Promise<string | null> {
  const h = handler
  if (!h) return Promise.resolve(window.prompt(options.itemName, ''))
  return new Promise((resolve) => h({ kind: 'folder', options, resolve }))
}

/** Lets the user pick a target note. Resolves to `null` when cancelled. */
export function showNotePickerDialog(options: PickerDialogOptions): Promise<string | null> {
  const h = handler
  if (!h) return Promise.resolve(window.prompt(options.itemName, ''))
  return new Promise((resolve) => h({ kind: 'note', options, resolve }))
}
