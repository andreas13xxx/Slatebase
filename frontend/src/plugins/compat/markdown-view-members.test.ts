import { describe, it, expect, vi, beforeEach } from 'vitest'

const editor = vi.hoisted(() => ({ view: null as unknown }))
vi.mock('../../editor/plugin-extensions', () => ({ getActiveEditorView: () => editor.view }))
import { ClipboardManager, clearEditorFor, inlineTitleElFor } from './markdown-view-members'
import { isFileEventHandled } from '../../editor/handled-file-events'
import { resetLogDedup } from './log'

describe('inlineTitleElFor', () => {
  beforeEach(() => resetLogDedup())

  it('returns one detached .inline-title element per view while no editor shows the note', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const view = { file: { path: 'a.md' } }
    const el = inlineTitleElFor(view)
    expect(el).toBeInstanceOf(HTMLElement)
    expect(el.classList.contains('inline-title')).toBe(true)
    expect(el.parentElement).toBeNull()
    expect(inlineTitleElFor(view)).toBe(el)
    expect(inlineTitleElFor({ file: null })).not.toBe(el)
    expect(debug).toHaveBeenCalledTimes(1)
    debug.mockRestore()
  })
})

describe('ClipboardManager', () => {
  beforeEach(() => resetLogDedup())

  it('keeps info and app, and exposes patchable prototype methods', () => {
    const info = { app: { id: 'app' } }
    const manager = new ClipboardManager(info)
    expect(manager.info).toBe(info)
    expect(manager.app).toBe(info.app)
    const proto = Object.getPrototypeOf(manager) as Record<string, unknown>
    for (const name of ['handleDragOver', 'handleDrop', 'handlePaste', 'insertFiles']) {
      expect(typeof proto[name]).toBe('function')
    }
  })

  it('handlePaste and handleDrop ignore events without files', () => {
    const manager = new ClipboardManager(null)
    expect(manager.handlePaste({ clipboardData: { files: [] } })).toBe(false)
    expect(manager.handleDrop({ dataTransfer: { files: [] } })).toBe(false)
  })

  it('handlePaste stores the files, cancels the event and marks it handled', async () => {
    const dispatch = vi.fn()
    editor.view = { state: { field: () => ({ file: { path: 'a.md' } }), selection: { main: { from: 3 } } }, dispatch }
    const app = {
      vault: { createBinary: vi.fn(async (path: string) => ({ path })) },
      fileManager: {
        getAvailablePathForAttachment: vi.fn(async (name: string) => `attachments/${name}`),
        generateMarkdownLink: vi.fn(() => '[[pic.png]]'),
      },
    }
    const manager = new ClipboardManager({ app, file: { path: 'a.md' } })
    const preventDefault = vi.fn()
    const evt = Object.assign(new Event('paste'), { preventDefault, clipboardData: { files: [new File(['x'], 'pic.png')] } })
    expect(manager.handlePaste(evt)).toBe(true)
    expect(preventDefault).toHaveBeenCalled()
    expect(isFileEventHandled(evt)).toBe(true)
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledTimes(1))
  })

  it('handleDrop inserts at the drop point', async () => {
    const dispatch = vi.fn()
    editor.view = {
      state: { field: () => ({ file: { path: 'a.md' } }), selection: { main: { from: 3 } } },
      posAtCoords: () => 9,
      dispatch,
    }
    const app = {
      vault: { createBinary: vi.fn(async (path: string) => ({ path })) },
      fileManager: {
        getAvailablePathForAttachment: vi.fn(async (name: string) => `attachments/${name}`),
        generateMarkdownLink: vi.fn(() => '[[doc.pdf]]'),
      },
    }
    const manager = new ClipboardManager({ app, file: { path: 'a.md' } })
    const evt = Object.assign(new Event('drop'), { dataTransfer: { files: [new File(['x'], 'doc.pdf')] }, clientX: 1, clientY: 2 })
    expect(manager.handleDrop(evt)).toBe(true)
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalled())
    expect(dispatch.mock.calls[0]?.[0].changes.from).toBe(9)
  })

  it('handleDragOver allows a file drop', () => {
    const manager = new ClipboardManager(null)
    const preventDefault = vi.fn()
    const dataTransfer = { types: ['Files'], dropEffect: 'none' }
    manager.handleDragOver({ dataTransfer, preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(dataTransfer.dropEffect).toBe('copy')
  })

  describe('clearEditorFor', () => {
    it('empties the editor as an external change and reports whether an editor showed the note', () => {
      const dispatch = vi.fn()
      editor.view = { state: { field: () => ({ file: { path: 'a.md' } }), doc: { length: 7 } }, dispatch }
      expect(clearEditorFor('a.md')).toBe(true)
      const tr = dispatch.mock.calls[0]?.[0]
      expect(tr.changes).toEqual({ from: 0, to: 7, insert: '' })
      expect(tr.annotations.value).toBe(true)
      expect(clearEditorFor('other.md')).toBe(false)
    })
  })

  describe('insertFiles', () => {
    const makeApp = () => ({
      vault: { createBinary: vi.fn(async (path: string) => ({ path })) },
      fileManager: {
        getAvailablePathForAttachment: vi.fn(async (name: string) => `attachments/${name}`),
        generateMarkdownLink: vi.fn((file: { path: string }) => `[[${file.path.split('/').pop()}]]`),
      },
    })

    it('stores each file as an attachment and links it at the cursor, embedding images', async () => {
      const dispatch = vi.fn()
      editor.view = {
        state: { field: () => ({ file: { path: 'a.md' } }), selection: { main: { from: 5 } } },
        dispatch,
      }
      const app = makeApp()
      const manager = new ClipboardManager({ app, file: { path: 'a.md' } })
      await manager.insertFiles([new File(['x'], 'pic.png'), new File(['y'], 'data.zip')])
      expect(app.fileManager.getAvailablePathForAttachment).toHaveBeenCalledWith('pic.png', 'a.md')
      expect(app.vault.createBinary).toHaveBeenCalledTimes(2)
      expect(dispatch).toHaveBeenNthCalledWith(1, { changes: { from: 5, insert: '![[pic.png]]' }, selection: { anchor: 5 + 12 } })
      expect(dispatch).toHaveBeenNthCalledWith(2, { changes: { from: 17, insert: '[[data.zip]]' }, selection: { anchor: 17 + 12 } })
    })

    it('rejects when the note is not open in the editor', async () => {
      editor.view = null
      const manager = new ClipboardManager({ app: makeApp(), file: { path: 'a.md' } })
      await expect(manager.insertFiles([new File(['x'], 'pic.png')])).rejects.toThrow(/not open in the editor/)
    })
  })
})
