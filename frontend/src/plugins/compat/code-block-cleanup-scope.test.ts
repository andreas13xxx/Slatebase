/**
 * Cleaning up one view must not unload the render children of another view: a map that is still on
 * screen would be torn down, and a later render could end up on a container another map still holds.
 */
import { describe, it, expect, afterEach } from 'vitest'
import {
  registerCodeBlockProcessor,
  unregisterAllForPlugin,
  processCodeBlocks,
  cleanupRenderChildren,
} from './code-block-processor-registry'

function renderDom(): HTMLElement {
  const root = document.createElement('div')
  const pre = document.createElement('pre')
  const code = document.createElement('code')
  code.className = 'language-scoped'
  code.textContent = 'x'
  pre.appendChild(code)
  root.appendChild(pre)
  return root
}

describe('cleanupRenderChildren(root)', () => {
  afterEach(() => {
    unregisterAllForPlugin('scope-plugin')
    cleanupRenderChildren()
  })

  it('unloads only the children of the given view, even after its DOM was replaced', () => {
    const unloaded: string[] = []
    registerCodeBlockProcessor('scoped', (_s, el, ctx) => {
      ctx.addChild({ load() {}, unload() { unloaded.push(el.className) } } as never)
    }, 'scope-plugin')

    const a = renderDom()
    const b = renderDom()
    processCodeBlocks(a, 'a.md')
    processCodeBlocks(b, 'b.md')
    // Simulate React replacing the rendered DOM of view A.
    a.replaceChildren()

    cleanupRenderChildren(a)
    expect(unloaded).toHaveLength(1)

    cleanupRenderChildren(a)
    expect(unloaded).toHaveLength(1)

    cleanupRenderChildren(b)
    expect(unloaded).toHaveLength(2)
  })
})
