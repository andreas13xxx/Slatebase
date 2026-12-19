import { describe, it, expect, afterEach } from 'vitest'
import { EditorState } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import { editorEditorField, setEditorEditor } from './editor-state-fields'
import {
  registerPluginExtension,
  resetPluginExtensions,
  getEmptyPluginExtensionSlots,
  attachPluginExtensions,
} from './plugin-extensions'

/** A plugin that, like Codeblock Customizer, reads the EditorView from state in its constructor. */
function readsEditorInConstructor(seen: Array<number | undefined>): ViewPlugin<{ ok: true }> {
  return ViewPlugin.fromClass(
    class {
      ok = true as const
      constructor(view: EditorView) {
        seen.push(view.state.field(editorEditorField).defaultCharacterWidth)
      }
    },
  )
}

describe('attachPluginExtensions', () => {
  afterEach(() => resetPluginExtensions())

  it('constructs plugin ViewPlugins only once editorEditorField names the view', () => {
    const seen: Array<number | undefined> = []
    registerPluginExtension('reader', readsEditorInConstructor(seen))

    const view = new EditorView({
      state: EditorState.create({ doc: 'x', extensions: [editorEditorField, getEmptyPluginExtensionSlots()] }),
    })
    expect(seen).toEqual([])

    view.dispatch({ effects: setEditorEditor.of(view) })
    attachPluginExtensions(view)

    expect(seen).toHaveLength(1)
    expect(typeof seen[0]).toBe('number')
    view.destroy()
  })

  it('does nothing when no plugin registered an extension', () => {
    const view = new EditorView({ state: EditorState.create({ doc: 'x' }) })
    expect(() => attachPluginExtensions(view)).not.toThrow()
    view.destroy()
  })
})
