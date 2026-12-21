/**
 * Creating a new `.base` file: the starter content and a free file name. Shared by the
 * "Bases: Neue Base erstellen" command (App) and the File Explorer's folder menu.
 */

import type { DirectoryTree } from '../../types'

/** A minimal, valid starter base: whole vault, one table view (named "View", as Obsidian writes it) of file names. */
export const STARTER_BASE_SOURCE = [
  'properties:',
  '  file.name:',
  '    displayName: Name',
  'views:',
  '  - type: table',
  '    name: View',
  '    order:',
  '      - file.name',
  '',
].join('\n')

/** The folder node at `folderPath` ('' = vault root), or undefined when the tree has no such folder. */
export function findFolder(tree: DirectoryTree | null | undefined, folderPath: string): DirectoryTree | undefined {
  let folder: DirectoryTree | undefined = tree ?? undefined
  for (const segment of folderPath.split('/').filter(Boolean)) {
    folder = folder?.children?.find((c) => c.type === 'directory' && c.name === segment)
  }
  return folder
}

/** `Neue Base.base`, else `Neue Base 2.base`, `Neue Base 3.base`, … — the first name `folder` does not hold. */
export function freeBaseName(folder: DirectoryTree | undefined, baseName: string): string {
  const existing = new Set((folder?.children ?? []).map((c) => c.name))
  let name = `${baseName}.base`
  for (let i = 2; existing.has(name); i++) name = `${baseName} ${i}.base`
  return name
}
