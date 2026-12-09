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
  it('renders every tab as an open column with its own content', () => {
    setup()
    const panels = screen.getAllByRole('region')
    expect(panels).toHaveLength(3)
    expect(panels.map((p) => within(p).getByTestId('probe').textContent)).toEqual(['v::a.md', 'v::b.md', 'v::c.md'])
    expect(title('b.md').getAttribute('aria-current')).toBe('true')
  })

  it('makes a column active when the user works in it', () => {
    setup()
    fireEvent.mouseDown(screen.getAllByRole('region')[2]!)
    expect(screen.getByTestId('active').textContent).toBe('v::c.md')
    fireEvent.click(title('a.md'))
    expect(screen.getByTestId('active').textContent).toBe('v::a.md')
  })

  it('closes a tab from its strip without activating it first; pinned tabs have no close button', () => {
    setup()
    fireEvent.click(title('c.md'))
    const close = screen.getByRole('button', { name: /schließen: a\.md/i })
    fireEvent.mouseDown(close)
    fireEvent.focus(close)
    fireEvent.click(close)
    expect(document.querySelector('[data-stacked-tab-id="v::a.md"]')).toBeNull()
    // Closing a background tab keeps the active one; activating `a` first would have moved focus to `b`.
    expect(screen.getByTestId('active').textContent).toBe('v::c.md')
    expect(screen.queryByRole('button', { name: /schließen: c\.md/i })).toBeNull()
  })

  it('has no axe violations', async () => {
    const { container } = setup()
    expect(await axe(container)).toHaveNoViolations()
  }, 30000)
})
