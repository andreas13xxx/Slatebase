/**
 * obsidian-config module barrel export.
 * Typed access to the JSON config files Obsidian keeps in `<vault>/.obsidian/`.
 */

export type { IAppConfigService, AppConfigRequest, AppConfigValue } from './app-config.js'
export { DeviationReporter, noopDeviationReporter } from './deviation-reporter.js'
export type { ConfigDeviation, IDeviationReporter } from './deviation-reporter.js'
export { AppConfigService, appConfigRequestSchema } from './app-config.js'
export type { INoteConfigService, NoteConfig, NoteConfigPatch } from './note-config.js'
export { NoteConfigService, DEFAULT_DAILY_NOTE_FORMAT } from './note-config.js'
export type { UserIgnoreMatcher, UserIgnoreResolver } from './user-ignore.js'
export { createUserIgnoreResolver } from './user-ignore.js'
export type { ICommandPaletteConfigService, CommandPaletteConfigRequest } from './command-palette-config.js'
export { CommandPaletteConfigService, commandPaletteConfigRequestSchema, MAX_PINNED_COMMANDS } from './command-palette-config.js'
