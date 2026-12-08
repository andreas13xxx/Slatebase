import { vi, describe, it, expect, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MermaidRenderer } from './MermaidRenderer'

describe('MermaidRenderer (Pele)', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme')
  })

  it('shows loading text initially', () => {
    render(<MermaidRenderer code="flowchart TD; A-->B" diagramKey="loading-test" />)
    expect(screen.getByText('Diagramm wird geladen…')).toBeInTheDocument()
  })

  it('renders an inline Pele SVG (no <img>)', async () => {
    render(<MermaidRenderer code={'flowchart TD\n  A[Hallo] --> B'} diagramKey="success-test" />)

    await waitFor(() => {
      const svg = document.querySelector('.view-mode-mermaid:not(.mermaid-loading) svg.pele')
      expect(svg).toBeInTheDocument()
    }, { timeout: 30000 })
    expect(screen.queryByText('Diagramm wird geladen…')).not.toBeInTheDocument()
    expect(document.querySelector('img')).not.toBeInTheDocument()
  }, 60000)

  it('shows the error message and raw source for invalid syntax', async () => {
    const code = 'flowchart LR\n  A -->'
    render(<MermaidRenderer code={code} diagramKey="error-test" />)

    const errorContainer = await waitFor(() => {
      const el = document.querySelector('.mermaid-error')
      expect(el).toBeInTheDocument()
      return el
    }, { timeout: 30000 })
    expect(errorContainer?.querySelector('.mermaid-error-message')?.textContent).not.toBe('')
    expect(errorContainer?.querySelector('pre code')?.textContent).toBe(code)
    expect(document.querySelector('svg.pele')).not.toBeInTheDocument()
  }, 60000)

  it('does not re-render when the theme changes (colours come from CSS variables)', async () => {
    document.documentElement.setAttribute('data-theme', 'light')
    render(<MermaidRenderer code={'pie\n  "a": 1\n  "b": 2'} diagramKey="theme-test" />)
    const svg = await waitFor(() => {
      const el = document.querySelector('svg.pele')
      expect(el).toBeInTheDocument()
      return el
    }, { timeout: 30000 })

    document.documentElement.setAttribute('data-theme', 'dark')
    await new Promise((r) => setTimeout(r, 50))
    expect(document.querySelector('svg.pele')).toBe(svg)
  }, 60000)

  it('removes the diagram on unmount', async () => {
    const { unmount } = render(<MermaidRenderer code="flowchart TD; A-->B" diagramKey="unmount-test" />)
    await waitFor(() => expect(document.querySelector('svg.pele')).toBeInTheDocument(), { timeout: 30000 })
    unmount()
    expect(document.querySelector('svg.pele')).not.toBeInTheDocument()
  }, 60000)
})

describe('MermaidRenderer load failure', () => {
  it('shows a plain code block when Pele cannot be loaded', async () => {
    vi.resetModules()
    vi.doMock('pele/lazy', () => {
      throw new Error('Module not found')
    })
    const mod = await import('./MermaidRenderer')
    const code = 'flowchart TD; A-->B'

    render(<mod.MermaidRenderer code={code} diagramKey="load-fail-test" />)

    await waitFor(() => {
      const codeBlock = document.querySelector('pre.view-mode-code code')
      expect(codeBlock).toBeInTheDocument()
      expect(codeBlock?.textContent).toBe(code)
    })
    vi.doUnmock('pele/lazy')
  })
})
