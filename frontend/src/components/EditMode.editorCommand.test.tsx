import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, act } from '@testing-library/react'
import React from 'react'

const toggleLineNumbers = vi.fn()
vi.mock('../hooks/useLineNumbers', () => ({
  useLineNumbers: () => ({ enabled: false, toggle: toggleLineNumbers }),
}))

import { EditMode, type EditModeProps } from './EditMode'
import { getActiveEditorView } from '../editor/plugin-extensions'

const props: EditModeProps = {
  content: 'Hello',
  onChange: vi.fn(),
  onSave: vi.fn(),
  onCancel: vi.fn(),
  saving: false,
  error: null,
  livePreviewMode: false,
}

function send(detail: Record<string, unknown>) {
  act(() => { window.dispatchEvent(new CustomEvent('slatebase:editor-command', { detail })) })
}

/** Two mounted editors, as with split panes or stacked tabs. */
function renderTwo(stacked: boolean) {
  const editor = (id: string, active: boolean) =>
    React.createElement('div', {
      key: id,
      'data-testid': id,
      className: stacked ? `stacked-tabs__column${active ? ' stacked-tabs__column--active' : ''}` : undefined,
    }, React.createElement(EditMode, { ...props, tabId: id }))
  return render(React.createElement('div', { 'data-pane-id': 'p1' }, [editor('a', false), editor('b', true)]))
}

describe('EditMode editor commands with several editors mounted', () => {
  beforeEach(() => { toggleLineNumbers.mockClear() })

  it('lets only the focused editor act, so a global toggle flips once', () => {
    renderTwo(false)
    expect(getActiveEditorView()).not.toBeNull()
    send({ action: 'toggleLineNumbers' })
    expect(toggleLineNumbers).toHaveBeenCalledTimes(1)
  })

  it('targets the active stacked column when the event names the pane', () => {
    renderTwo(true)
    send({ action: 'toggleLineNumbers', paneId: 'p1' })
    expect(toggleLineNumbers).toHaveBeenCalledTimes(1)
  })
})
