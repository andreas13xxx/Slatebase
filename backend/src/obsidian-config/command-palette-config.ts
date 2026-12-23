// `<vault>/.obsidian/command-palette.json` — settings of Obsidian's core "Command palette" plugin.
// Only `pinned` is known: the IDs of the commands shown at the top of the palette, in their order
// (Obsidian 1.16 pins and unpins them right from the palette). A PATCH replaces the list; every other
// key of the file stays as it is.

import { z } from 'zod'
import { readObsidianConfig, updateObsidianConfig } from '../shared/obsidian-config-file.js'

/** Upper bound of pinned commands a PATCH may carry. */
export const MAX_PINNED_COMMANDS = 200

const COMMAND_ID_PATTERN = /^[^\s\0][^\0]{0,255}$/

export const commandPaletteConfigRequestSchema = z.strictObject({
  pinned: z
    .array(z.string().regex(COMMAND_ID_PATTERN, 'not a usable command ID'))
    .max(MAX_PINNED_COMMANDS)
    .refine((ids) => new Set(ids).size === ids.length, 'duplicate command ID'),
})

export type CommandPaletteConfigRequest = z.infer<typeof commandPaletteConfigRequestSchema>

export interface ICommandPaletteConfigService {
  /** All keys of command-palette.json; an empty object if the file does not exist. */
  get(vaultPath: string, vaultId?: string): Promise<Record<string, unknown>>
  /** Replaces the pinned list and returns the file as it is on disk afterwards. */
  patch(vaultPath: string, patch: CommandPaletteConfigRequest): Promise<Record<string, unknown>>
}

export class CommandPaletteConfigService implements ICommandPaletteConfigService {
  async get(vaultPath: string): Promise<Record<string, unknown>> {
    return (await readObsidianConfig(vaultPath, 'command-palette.json')) ?? {}
  }

  async patch(vaultPath: string, patch: CommandPaletteConfigRequest): Promise<Record<string, unknown>> {
    return updateObsidianConfig(vaultPath, 'command-palette.json', (current) => {
      const before = current['pinned']
      if (Array.isArray(before) && before.length === patch.pinned.length && before.every((id, i) => id === patch.pinned[i])) return null
      current['pinned'] = [...patch.pinned]
      return current
    })
  }
}
