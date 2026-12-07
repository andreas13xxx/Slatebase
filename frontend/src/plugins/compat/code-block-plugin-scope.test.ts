/**
 * A plugin code block's container must carry the owning plugin's `data-plugin-id`.
 *
 * CssInjector scopes every plugin rule to `[data-plugin-id="<id>"]`. Leaflet builds its map after an
 * `await`, where nothing tags the elements, so without the tag on the container none of its CSS applied:
 * tiles sat side by side with gaps and the map scrolled. Covers the reading view and Live Preview.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import {
  registerCodeBlockProcessor,
  unregisterAllForPlugin,
  processCodeBlocks,
  cleanupRenderChildren,
  createCodeBlockContainer,
} from './code-block-processor-registry'
import { buildWidgetDecorations } from '../../editor/live-preview/widget-decorations'

function renderDom(language: string, content: string): HTMLElement {
  const root = document.createElement('div')
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.className = `language-${language}`
  code.textContent = content
  pre.appendChild(code)
  root.appendChild(pre)
  return root
}

describe('code block container carries the owning plugin id', () => {
  let rendered: HTMLElement | undefined

  beforeEach(() => {
    rendered = undefined
    registerCodeBlockProcessor('maplike', (_source, el) => { rendered = el }, 'map-plugin')
  })

  afterEach(() => {
    unregisterAllForPlugin('map-plugin')
    cleanupRenderChildren()
  })

  it('tags the container the helper creates, and leaves unknown languages untagged', () => {
    expect(createCodeBlockContainer('maplike').dataset.pluginId).toBe('map-plugin')
    expect(createCodeBlockContainer('MAPLIKE').dataset.pluginId).toBe('map-plugin')
    expect(createCodeBlockContainer('other').dataset.pluginId).toBeUndefined()
  })

  it('tags the container in the reading view', () => {
    processCodeBlocks(renderDom('maplike', 'id: a'), 'note.md')

    expect(rendered?.dataset.pluginId).toBe('map-plugin')
    expect(rendered?.classList.contains('block-language-maplike')).toBe(true)
  })

  it('tags the container in Live Preview', () => {
    const state = EditorState.create({ doc: '```maplike\nid: a\n```', extensions: [markdown({ extensions: GFM })] })
    const [range] = buildWidgetDecorations(state, { vaultId: 'v1' })
      .decorations.filter((r) => (r.value.spec as { widget?: unknown }).widget !== undefined)
    const widget = (range!.value.spec as { widget: { toDOM(): HTMLElement } }).widget

    const dom = widget.toDOM()

    expect(dom.dataset.pluginId).toBe('map-plugin')
    expect(rendered).toBe(dom)
  })
})
