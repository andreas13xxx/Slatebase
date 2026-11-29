// The file explorer's sort order. Obsidian keeps it in `<vault>/.obsidian/workspace.json`, inside the
// layout: the leaf whose `state.type` is `file-explorer` carries `state.state.sortOrder`. That file is
// the whole window layout, which Obsidian rewrites often, so this service only ever touches that one
// field: everything else in the file stays as it is, and a file that is not a JSON object is never
// overwritten. Several explorer leaves (rare) are kept in step. If the layout has no explorer leaf
// yet — a vault Obsidian never opened has no workspace.json at all — one is added to the left
// sidebar, since without it the choice could not be stored. The minimal layout written for a missing
// file is not verified against Obsidian opening it; Obsidian is expected to fill in the rest.

import crypto from 'node:crypto'
import { z } from 'zod'
import { EXPLORER_SORT_ORDERS } from '@slatebase/shared-contracts'
import { readObsidianConfig, updateObsidianConfig } from '../shared/obsidian-config-file.js'

const FILE = 'workspace.json'
const EXPLORER_VIEW_TYPE = 'file-explorer'

export const explorerSortConfigRequestSchema = z.object({ sortOrder: z.enum(EXPLORER_SORT_ORDERS) }).strict()

export type ExplorerSortConfigRequest = z.infer<typeof explorerSortConfigRequestSchema>

type Json = Record<string, unknown>

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Every explorer leaf's own `state` object (the one holding `sortOrder`), anywhere in the layout. */
function findExplorerStates(node: unknown, found: Json[] = []): Json[] {
  if (Array.isArray(node)) {
    for (const child of node) findExplorerStates(child, found)
  } else if (isObject(node)) {
    const leafState = node['state']
    if (node['type'] === 'leaf' && isObject(leafState) && leafState['type'] === EXPLORER_VIEW_TYPE) {
      if (!isObject(leafState['state'])) leafState['state'] = {}
      found.push(leafState['state'] as Json)
    } else {
      for (const value of Object.values(node)) findExplorerStates(value, found)
    }
  }
  return found
}

function newId(): string {
  return crypto.randomBytes(8).toString('hex')
}

function newExplorerTabs(sortOrder: string): Json {
  return {
    id: newId(),
    type: 'tabs',
    children: [{
      id: newId(),
      type: 'leaf',
      state: { type: EXPLORER_VIEW_TYPE, state: { sortOrder }, icon: 'lucide-folder-closed', title: 'Dateiexplorer' },
    }],
  }
}

export interface IExplorerSortConfigService {
  /** `{ sortOrder }` of the first explorer leaf; an empty object if the layout has none. */
  get(vaultPath: string): Promise<Record<string, unknown>>
  /** Stores the order in every explorer leaf (adding one if there is none) and returns what is on disk. */
  patch(vaultPath: string, patch: ExplorerSortConfigRequest): Promise<Record<string, unknown>>
}

function sortOrderOf(layout: Json | null): Record<string, unknown> {
  if (layout === null) return {}
  const first = findExplorerStates(layout)[0]
  const value = first?.['sortOrder']
  return typeof value === 'string' ? { sortOrder: value } : {}
}

export class ExplorerSortConfigService implements IExplorerSortConfigService {
  async get(vaultPath: string): Promise<Record<string, unknown>> {
    return sortOrderOf(await readObsidianConfig(vaultPath, FILE))
  }

  async patch(vaultPath: string, patch: ExplorerSortConfigRequest): Promise<Record<string, unknown>> {
    const next = await updateObsidianConfig(vaultPath, FILE, (current) => {
      const states = findExplorerStates(current)
      if (states.length > 0) {
        if (states.every((state) => state['sortOrder'] === patch.sortOrder)) return null
        for (const state of states) state['sortOrder'] = patch.sortOrder
        return current
      }
      const left = current['left']
      if (isObject(left)) {
        if (!Array.isArray(left['children'])) left['children'] = []
        ;(left['children'] as unknown[]).push(newExplorerTabs(patch.sortOrder))
      } else {
        current['left'] = { id: newId(), type: 'split', children: [newExplorerTabs(patch.sortOrder)], direction: 'horizontal', width: 300 }
      }
      return current
    })
    return sortOrderOf(next)
  }
}
