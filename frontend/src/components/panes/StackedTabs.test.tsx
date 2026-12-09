import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'
import { axe } from 'vitest-axe'
import { PaneTreeProvider, usePaneTree } from '../../state/paneTreeContext'
import { PaneTabProvider } from '../../state/paneTabContext'
import { useTabContext } from '../../state/tabContext'
import { StackedTabs } from './StackedTabs'
import { findPane, type PaneTree } from '../../state/paneTreeState'
import { initialTabState, type TabEntry } from '../../state/tabState'

function tab(name: string, pinned = false): TabEntry {
  return {
    id: `v::${name}`, vaultId: 'v', filePath: name, fileName: name, mode: 'reading',
    lastEditMode: 'live-preview', isBinary: false, content: '', editBuffer: null,
    loading: false, error: null, pinned,
  }
}

const tree: PaneTree = {
  activePaneId: 'p1',
  root: {
    kind: 'pane', id: 'p1', stacked: true,
    tabState: { ...initialTabState, tabs: [tab('a.md'), tab('b.md'), tab('c.md', true)], activeTabId: 'v::b.md' },
  },
}

/** The title button of a tab's strip. */
const title = (name: string) => screen.getByRole('button', { name, exact: true })

/** Stand-in for TabContent: shows which tab its context presents as active. */
function Probe() {
  const { tabState } = useTabContext()
  return <span data-testid="probe">{tabState.activeTabId}</span>
}

function ActiveId() {
  const { paneTree } = usePaneTree()
  return <output data-testid="active">{findPane(paneTree, 'p1')?.tabState.activeTabId}</output>
}

function setup() {
  return render(
    <PaneTreeProvider initialTree={tree}>
      <PaneTabProvider paneId="p1">
        <StackedTabs renderContent={() => <Probe />} />
        <ActiveId />
      </PaneTabProvider>
    </PaneTreeProvider>,
  )
}

describe('StackedTabs', () => {
  it('expands only the active tab; the others show just their title strip', () => {
    setup()
    const panels = screen.getAllByRole('region')
    expect(panels).toHaveLength(1)
    expect(within(panels[0]!).getByTestId('probe').textContent).toBe('v::b.md')
    expect(title('b.md').getAttribute('aria-current')).toBe('true')
    // The other tabs still have a strip to click.
    expect(title('a.md')).toBeInTheDocument()
    expect(title('c.md')).toBeInTheDocument()
  })

  it('expands a tab when its strip is clicked and collapses the previous one', () => {
    setup()
    fireEvent.click(title('c.md'))
    expect(screen.getByTestId('active').textContent).toBe('v::c.md')
    const panels = screen.getAllByRole('region')
    expect(panels).toHaveLength(1)
    expect(within(panels[0]!).getByTestId('probe').textContent).toBe('v::c.md')
    fireEvent.click(title('a.md'))
    expect(screen.getByTestId('active').textContent).toBe('v::a.md')
  })

  it('closes a tab from its strip without activating it first; pinned tabs have no close button', () => {
    setup()
    const close = screen.getByRole('button', { name: /schließen: a\.md/i })
    fireEvent.click(close)
    expect(document.querySelector('[data-stacked-tab-id="v::a.md"]')).toBeNull()
    // Closing a background tab keeps the active one.
    expect(screen.getByTestId('active').textContent).toBe('v::b.md')
    expect(screen.queryByRole('button', { name: /schließen: c\.md/i })).toBeNull()
  })

  it('moves the expanded column to a neighbour when the active tab is closed', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /schließen: b\.md/i }))
    expect(document.querySelector('[data-stacked-tab-id="v::b.md"]')).toBeNull()
    expect(screen.getAllByRole('region')).toHaveLength(1)
    expect(screen.getByTestId('active').textContent).not.toBe('v::b.md')
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)
})
