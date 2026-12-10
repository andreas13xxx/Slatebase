import { describe, expect, it } from 'vitest'
import { applyPersistedLayout } from './panelContext'
import { createInitialState, type PanelViewId } from './panelState'
import type { PersistedPanelLayout } from '../components/side-panel/utils/persistence'

const LEFT_DEFAULTS: PanelViewId[] = ['explorer', 'search', 'favorites', 'recent']

function layout(viewIds: PanelViewId[]): PersistedPanelLayout {
  return { tabOrder: viewIds, sections: [{ viewIds, activeViewId: viewIds[0]!, heightFraction: 1 }] }
}

describe('applyPersistedLayout', () => {
  it('adds a new default view that neither side has yet', () => {
    const state = applyPersistedLayout(createInitialState(LEFT_DEFAULTS), layout(['explorer', 'favorites', 'recent']), LEFT_DEFAULTS)
    expect(state.tabOrder).toContain('search')
    expect(state.sections[0]?.viewIds).toContain('search')
  })

  it('does not add a default view the other panel already holds (no duplicate tab)', () => {
    const state = applyPersistedLayout(
      createInitialState(LEFT_DEFAULTS),
      layout(['explorer', 'favorites', 'recent']),
      LEFT_DEFAULTS,
      new Set(['outline', 'search']),
    )
    expect(state.tabOrder).not.toContain('search')
    expect(state.sections.flatMap((s) => s.viewIds)).not.toContain('search')
  })

  it('keeps a view the user placed on this side even if it is not a default here', () => {
    const state = applyPersistedLayout(createInitialState(LEFT_DEFAULTS), layout(['explorer', 'outline']), LEFT_DEFAULTS, new Set())
    expect(state.tabOrder).toContain('outline')
  })
})
