/**
 * Bridge exposing the currently-mounted BasesView's actions to
 * `core-commands-app.ts` (the `bases:*` core commands), which has no direct
 * reference into a base tab's own state. Same module-scoped "active instance"
 * pattern as `activeCanvasBridge.ts`.
 */
export interface ActiveBasesController {
  /** Open the view chooser of the base ("Bases: Change view"). @returns false when the base has no view to choose from. */
  pickView(): boolean

  /** Append a new table view and switch to it. @returns false when the base is read-only or unparsable. */
  addView(): boolean

  /**
   * Copy the displayed table as tab-separated text (pastes cleanly into a
   * spreadsheet). @returns false when no table is displayed or the clipboard write failed.
   */
  copyTable(): Promise<boolean>

  /**
   * Download the displayed table as a CSV file (UTF-8 with BOM, so a spreadsheet reads umlauts
   * correctly). @returns false when no table is displayed.
   */
  exportCsv(): boolean

  /**
   * Create a new note in the base's scope (target folder from a `file.inFolder`
   * filter, else vault root; frontmatter keys from the displayed properties,
   * left blank) so it appears as a new row. @returns the new note's path, or
   * null when the base is unparsable or the note could not be created.
   */
  addItem(): Promise<string | null>
}

let activeController: ActiveBasesController | null = null

/** Registers/clears the active base controller. Called by BasesView on mount/unmount. */
export function setActiveBasesController(controller: ActiveBasesController | null): void {
  activeController = controller
}

/**
 * Clears the active controller ONLY if `controller` is still the registered
 * one. With Split Panes two BasesView instances can be mounted at once; the
 * last to mount owns the slot, and an unconditional clear on the other's
 * unmount would null a slot it no longer owns (the `bases:*` commands would
 * then report "no base open" while one is visibly active). An unmounting
 * instance passes its own identity so it clears only its own registration.
 */
export function clearActiveBasesController(controller: ActiveBasesController): void {
  if (activeController === controller) activeController = null
}

/** Gets the currently-mounted base's controller, or null if no base tab is active. */
export function getActiveBasesController(): ActiveBasesController | null {
  return activeController
}

/** Render an HTML table as TSV: one line per row, cells joined by tabs. Sort markers (▲/▼) are dropped. */
/** Text of a cell for an export: whitespace (tabs, line breaks) collapsed to single spaces. */
function cleanCell(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Rows of cells (header first) as tab-separated text, rows separated by newlines — what a spreadsheet pastes. */
export function matrixToTsv(rows: string[][]): string {
  return rows.map((row) => row.map(cleanCell).join('\t')).join('\n')
}

/**
 * Makes a cell safe to open in a spreadsheet: a text starting with `=`, `+`, `@` (or `-` unless the
 * whole text is a plain negative number) would be run as a formula, and a note in a shared vault
 * controls that text. Such cells get a leading apostrophe, which spreadsheets show as plain text.
 */
export function neutralizeSpreadsheetFormula(text: string): string {
  // A leading "-" stays only for a plain negative number ("-5", "-0,5") or a lone dash.
  if (/^[=+@]/.test(text) || /^-(?!\d[\d.,]*$|$)/.test(text)) return `'${text}`
  return text
}

/** One CSV field (RFC 4180): quoted when it holds a comma, quote or line break; quotes are doubled. */
function csvField(text: string): string {
  const safe = neutralizeSpreadsheetFormula(text)
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Rows of cells (header first) as CSV (RFC 4180, CRLF line ends). */
export function matrixToCsv(rows: string[][]): string {
  return rows.map((row) => row.map((cell) => csvField(cleanCell(cell))).join(',')).join('\r\n')
}

/** File name for a base's CSV export: the base's own name with `.csv` (`Tasks.base` becomes `Tasks.csv`). */
export function csvFileName(hostPath: string | undefined): string {
  const name = (hostPath ?? '').split('/').pop() ?? ''
  const base = name.replace(/\.base$/i, '').trim()
  return `${base || 'base'}.csv`
}
