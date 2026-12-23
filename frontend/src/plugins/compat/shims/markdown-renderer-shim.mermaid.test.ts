import { describe, it, expect, vi, afterEach } from 'vitest'

const renderDiagram = vi.fn()
vi.mock('../../../components/diagram-renderer', () => ({ renderDiagram: (...a: unknown[]) => renderDiagram(...a) }))

import { MarkdownRendererShim } from './markdown-renderer-shim'

const FENCE = '```mermaid\ngraph LR\n  A --> B\n```'

async function render(component: unknown): Promise<HTMLElement> {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await MarkdownRendererShim.render(null, FENCE, el, 'a.md', component)
  await new Promise((r) => setTimeout(r, 0))
  return el
}

describe('MarkdownRendererShim — mermaid blocks', () => {
  afterEach(() => {
    renderDiagram.mockReset()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('draws a mermaid fence as a diagram and ties its release to the component', async () => {
    const destroy = vi.fn()
    renderDiagram.mockResolvedValue({ status: 'rendered', mounted: {}, destroy })
    const register = vi.fn()
    const el = await render({ register })
    expect(renderDiagram).toHaveBeenCalledWith(expect.any(HTMLElement), 'graph LR\n  A --> B')
    expect(el.querySelector('pre')).toBeNull()
    expect(el.querySelector('.pele-host')).not.toBeNull()
    expect(register).toHaveBeenCalledWith(destroy)
  })

  it('keeps the source and warns when the diagram cannot be drawn', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    renderDiagram.mockResolvedValue({ status: 'error', message: 'bad syntax' })
    const el = await render(null)
    expect(el.querySelector('pre code')?.textContent).toContain('graph LR')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('bad syntax'))
  })

  it('releases a diagram at once when its host was removed while drawing', async () => {
    const destroy = vi.fn()
    let finish: (v: unknown) => void = () => {}
    renderDiagram.mockReturnValue(new Promise((r) => { finish = r }))
    const register = vi.fn()
    const el = document.createElement('div')
    document.body.appendChild(el)
    await MarkdownRendererShim.render(null, FENCE, el, 'a.md', { register })
    el.replaceChildren()
    finish({ status: 'rendered', mounted: {}, destroy })
    await new Promise((r) => setTimeout(r, 0))
    expect(destroy).toHaveBeenCalled()
    expect(register).not.toHaveBeenCalled()
  })
})
