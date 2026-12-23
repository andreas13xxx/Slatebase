import { describe, expect, it, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { CodeMirrorEditor } from './CodeMirrorEditor'
import { getActiveEditorContainerEl, getActiveEditorView, setActiveEditorContainerEl } from './plugin-extensions'

/**
 * An embedded editor (a canvas card) is not the note's own view: plugins looking for
 * `MarkdownView.containerEl` (Editing Toolbar) must not get it, on mount or on focus.
 */
function mount(embedded: boolean, tabId: string) {
  const utils = render(
    <div data-testid="host">
      <CodeMirrorEditor content="text" onContentChange={() => undefined} tabId={tabId} embedded={embedded} />
    </div>,
  )
  return utils.getByTestId('host')
}

describe('CodeMirrorEditor embedded', () => {
  afterEach(() => {
    cleanup()
    setActiveEditorContainerEl(null)
  })

  it('a normal editor becomes the plugin container on mount', () => {
    const host = mount(false, 'tab-normal')
    expect(getActiveEditorContainerEl()).not.toBeNull()
    // The container is an ancestor of the marked editor area.
    expect(getActiveEditorContainerEl()?.contains(host)).toBe(true)
  })

  it('an embedded editor never becomes the plugin container, but focus makes it the active editor', () => {
    const host = mount(true, 'tab-embedded')
    expect(getActiveEditorContainerEl()).toBeNull()
    const content = host.querySelector<HTMLElement>('.cm-content')!
    content.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(getActiveEditorContainerEl()).toBeNull()
    expect(getActiveEditorView()?.dom && host.contains(getActiveEditorView()!.dom)).toBe(true)
  })
})
