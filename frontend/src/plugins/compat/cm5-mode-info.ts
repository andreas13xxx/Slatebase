import { languages } from '@codemirror/language-data'

/** One entry of CodeMirror 5's `CodeMirror.modeInfo` list, as Obsidian exposes it. */
export interface Cm5ModeInfo {
  name: string
  mime: string
  mode: string
  ext?: string[]
  alias?: string[]
  file?: RegExp
}

/**
 * Builds `window.CodeMirror.modeInfo` from the language registry the editor already uses.
 * Plugins (Code Styler) push and splice entries to register their own highlighting modes,
 * so this must be a plain mutable array. The `mime` is a `text/x-<mode>` placeholder:
 * `@codemirror/language-data` carries no MIME types.
 */
export function buildCm5ModeInfo(): Cm5ModeInfo[] {
  return languages.map((lang) => {
    const mode = lang.name.toLowerCase().replace(/[^a-z0-9]+/g, '')
    const info: Cm5ModeInfo = { name: lang.name, mime: `text/x-${mode}`, mode }
    if (lang.extensions.length > 0) info.ext = [...lang.extensions]
    if (lang.alias.length > 0) info.alias = [...lang.alias]
    if (lang.filename) info.file = lang.filename
    return info
  })
}
