import { describe, it, expect, vi, afterEach } from 'vitest'
import { waitFor } from '@testing-library/react'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { GFM } from '@lezer/markdown'
import { buildWidgetDecorations } from './widget-decorations'
import { diagramErrorMessage, type DiagramRender } from '../../components/diagram-renderer'

// Lets a test hold or replace renderDiagram; by default the real Pele path runs.
const hooks = vi.hoisted(() => ({ impl: null as null | ((el: HTMLElement, code: string) => Promise<unknown>) }))
vi.mock('../../components/diagram-renderer', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../components/diagram-renderer')>()
  return {
    ...real,
    renderDiagram: (el: HTMLElement, code: string) => (hooks.impl ? hooks.impl(el, code) : real.renderDiagram(el, code)),
  }
})

interface TestWidget {
  toDOM: () => HTMLElement
  destroy: (dom: HTMLElement) => void
}

function mermaidWidget(code: string): TestWidget {
  const doc = 'Text\n\n```mermaid\n' + code + '\n```\n'
  const created = EditorState.create({ doc, extensions: [markdown({ extensions: GFM })] })
  // The lazy parser may stop early on a slow host or a long diagram: finish it, then let an empty
  // transaction pick up the finished tree (syntaxTree() reads the state field, not the parse).
  ensureSyntaxTree(created, created.doc.length, 30000)
  const state = created.update({}).state
  const result = buildWidgetDecorations(state, { vaultId: 'v1' })
  const deco = result.decorations.find((r) => {
    const spec = r.value.spec as { widget?: { constructor?: { name?: string } } }
    return spec.widget?.constructor?.name === 'MermaidWidget'
  })
  if (!deco) throw new Error('no MermaidWidget')
  return (deco.value.spec as { widget: TestWidget }).widget
}

function show(widget: TestWidget): HTMLElement {
  const el = widget.toDOM()
  document.body.appendChild(el)
  return el
}

afterEach(() => {
  hooks.impl = null
  document.body.replaceChildren()
})

describe('Live Preview mermaid widget (Pele)', () => {
  it('shows a loading text, then the drawn diagram', async () => {
    const el = show(mermaidWidget('flowchart LR\n  A[Start] --> B[Ende]'))
    expect(el.querySelector('.cm-lp-mermaid-loading')).not.toBeNull()
    await waitFor(() => expect(el.classList.contains('cm-lp-mermaid-rendered')).toBe(true), { timeout: 30000 })
    expect(el.querySelector('.cm-lp-mermaid-loading')).toBeNull()
    expect(el.querySelector('svg.pele')).not.toBeNull()
  }, 60000)

  it('shows the parse error and the source for a broken diagram', async () => {
    const code = 'flowchart LR\n  A -->'
    const el = show(mermaidWidget(code))
    await waitFor(() => expect(el.classList.contains('cm-lp-mermaid-error')).toBe(true), { timeout: 30000 })
    expect(el.querySelector('svg')).toBeNull()
    expect(el.querySelector('span')?.textContent).not.toBe('')
    expect(el.querySelector('.cm-lp-mermaid-source code')?.textContent).toBe(code)
  }, 60000)

  it('refuses a diagram over the edge limit with the translated "too large" error', async () => {
    const lines = Array.from({ length: 1001 }, (_, i) => `  A${i} --> B${i}`)
    const el = show(mermaidWidget('flowchart TD\n' + lines.join('\n')))
    await waitFor(() => expect(el.classList.contains('cm-lp-mermaid-error')).toBe(true), { timeout: 30000 })
    expect(el.querySelector('span')?.textContent).toBe(diagramErrorMessage({ code: 'limit' }))
  }, 60000)

  it('falls back to the source when Pele cannot be loaded', async () => {
    hooks.impl = async () => ({ status: 'load-failed' }) satisfies DiagramRender
    const el = show(mermaidWidget('flowchart LR\n  A --> B'))
    await waitFor(() => expect(el.classList.contains('cm-lp-mermaid-error')).toBe(true))
    expect(el.querySelector('.pele-host')).toBeNull()
    expect(el.querySelector('.cm-lp-mermaid-source code')?.textContent).toBe('flowchart LR\n  A --> B')
  })

  it('releases the mount on destroy', async () => {
    const destroy = vi.fn()
    hooks.impl = async () => ({ status: 'rendered', mounted: {} as never, destroy })
    const widget = mermaidWidget('flowchart LR\n  A --> B')
    const el = show(widget)
    await waitFor(() => expect(el.classList.contains('cm-lp-mermaid-rendered')).toBe(true))
    expect(destroy).not.toHaveBeenCalled()
    widget.destroy(el)
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('releases the mount at once when the widget was dropped before Pele finished', async () => {
    const destroy = vi.fn()
    let finish: () => void = () => {}
    hooks.impl = () => new Promise((resolve) => {
      finish = () => resolve({ status: 'rendered', mounted: {} as never, destroy })
    })
    const widget = mermaidWidget('flowchart LR\n  A --> B')
    const el = show(widget)
    widget.destroy(el)
    finish()
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce())
    expect(el.classList.contains('cm-lp-mermaid-rendered')).toBe(false)
  })
})
