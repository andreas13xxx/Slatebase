import { describe, it, expect } from 'vitest'
import {
  createInitialPaneTree,
  findPane,
  paneTreeReducer,
  serializePaneTree,
  rehydratePaneTree,
  parsePersistedPaneTree,
} from './paneTreeState'
import { obsidianToPaneTree, paneTreeToObsidian } from './obsidianLayout'

const toggle = (tree: ReturnType<typeof createInitialPaneTree>) =>
  paneTreeReducer(tree, { type: 'TOGGLE_PANE_STACKED', payload: { paneId: 'p1' } })

describe('stacked tabs', () => {
  it('toggles a pane on and off', () => {
    const on = toggle(createInitialPaneTree('p1'))
    expect(findPane(on, 'p1')?.stacked).toBe(true)
    const off = toggle(on)
    expect(findPane(off, 'p1')?.stacked).toBeUndefined()
  })

  it('ignores an unknown pane', () => {
    const tree = createInitialPaneTree('p1')
    expect(paneTreeReducer(tree, { type: 'TOGGLE_PANE_STACKED', payload: { paneId: 'nope' } })).toBe(tree)
  })

  it('survives a persistence round trip and is omitted when off', () => {
    const on = toggle(createInitialPaneTree('p1'))
    const persisted = serializePaneTree(on)
    expect(persisted.root.kind === 'pane' && persisted.root.stacked).toBe(true)
    expect(findPane(rehydratePaneTree(persisted), 'p1')?.stacked).toBe(true)
    expect(parsePersistedPaneTree(JSON.parse(JSON.stringify(persisted)))).toEqual(persisted)
    const plain = serializePaneTree(createInitialPaneTree('p1'))
    expect('stacked' in plain.root).toBe(false)
  })

  it('maps to and from the Obsidian "stacked" flag', () => {
    const persisted = serializePaneTree(toggle(createInitialPaneTree('p1')))
    const { main } = paneTreeToObsidian(persisted, 'v1')
    const tabs = (main['children'] as Array<Record<string, unknown>>)[0]
    expect(tabs?.['stacked']).toBe(true)
    const back = obsidianToPaneTree(main, 'v1')
    expect(back?.tree.root.kind === 'pane' && back.tree.root.stacked).toBe(true)
  })
})
