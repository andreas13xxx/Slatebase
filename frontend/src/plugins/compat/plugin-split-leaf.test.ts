import { describe, it, expect, vi, afterEach } from 'vitest'
import { WorkspaceShim } from './shims/workspace-shim'
import { ViewRegistry, WorkspaceSplit, type WorkspaceLeaf } from './view-registry'
import { getLeafEditors, __resetLeafEditorsForTests } from './leaf-editor-bridge'
import { resetLogDedup } from './log'

/** Minimal stand-in for the MarkdownView class install-globals.ts publishes. */
class FakeMarkdownView {
  leaf: unknown
  app: unknown
  file: { path?: string } | null = null
  containerEl = document.createElement('div')
  contentEl = document.createElement('div')
  constructor(leaf: { app?: unknown }) {
    this.leaf = leaf
    this.app = leaf.app
    this.containerEl.appendChild(document.createElement('div'))
    this.containerEl.appendChild(this.contentEl)
  }
  getViewType(): string { return 'markdown' }
  getDisplayText(): string { return 'note' }
  getState(): Record<string, unknown> { return { file: this.file?.path ?? null } }
  onload(): void {}
  onunload(): void {}
  async onOpen(): Promise<void> {}
  async onClose(): Promise<void> {}
}

function setup(): { workspace: WorkspaceShim; split: WorkspaceSplit; leaf: WorkspaceLeaf } {
  ;(window as unknown as { obsidian: Record<string, unknown> }).obsidian = { MarkdownView: FakeMarkdownView }
  const workspace = new WorkspaceShim()
  workspace.setViewRegistry(new ViewRegistry(), { vault: { getAbstractFileByPath: (path: string) => ({ path, basename: 'n' }) } })
  const split = new WorkspaceSplit({}, 'vertical')
  const leaf = workspace.createLeafInParent(split, 0)
  return { workspace, split, leaf }
}

describe('a leaf in a plugin-owned split (Hover Editor popover)', () => {
  afterEach(() => { __resetLeafEditorsForTests(); resetLogDedup() })

  it('openFile edits the note inside the leaf: MarkdownView + editor request for its contentEl', async () => {
    const { leaf } = setup()
    const fileOpen = vi.fn()
    await leaf.openFile({ path: 'dir/note.md' })
    const view = leaf.view as unknown as FakeMarkdownView
    expect(view.getViewType()).toBe('markdown')
    expect(view.file?.path).toBe('dir/note.md')
    expect(leaf.containerEl.contains(view.containerEl)).toBe(true)
    const [request] = getLeafEditors()
    expect(request?.filePath).toBe('dir/note.md')
    expect(request?.el).toBe(view.contentEl)
    expect(leaf.getViewState()).toEqual({ type: 'markdown', state: { file: 'dir/note.md' } })
    expect(fileOpen).not.toHaveBeenCalled()
  })

  it('setViewState({type: "markdown", state: {file}}) opens the note in the leaf too, links open in place', async () => {
    const { leaf } = setup()
    await leaf.setViewState({ type: 'markdown', state: { file: 'a.md' } })
    expect(getLeafEditors()[0]?.filePath).toBe('a.md')
    getLeafEditors()[0]?.onOpenLink('b.md')
    await vi.waitFor(() => expect(getLeafEditors()[0]?.filePath).toBe('b.md'))
    expect(getLeafEditors()).toHaveLength(1)
  })

  it('detach removes the editor and the leaf from the split', async () => {
    const { leaf, split } = setup()
    await leaf.openFile({ path: 'a.md' })
    await leaf.detach()
    expect(getLeafEditors()).toEqual([])
    expect(split.children).toEqual([])
  })

  it('a non-note opens as a tab instead, with a warning', async () => {
    const { workspace, leaf } = setup()
    const openFileDirectly = vi.fn()
    ;(workspace as unknown as { openFileDirectly: (p: string) => void }).openFileDirectly = openFileDirectly
    ;(leaf as unknown as { app: unknown }).app = { workspace }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await leaf.openFile({ path: 'img.png' })
    expect(warn).toHaveBeenCalled()
    expect(openFileDirectly).toHaveBeenCalledWith('img.png')
    expect(getLeafEditors()).toEqual([])
    warn.mockRestore()
  })
})
