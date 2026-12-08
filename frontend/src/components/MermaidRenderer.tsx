/**
 * MermaidRenderer — draws a ```mermaid block in Reading view.
 *
 * Rendering is done by Pele (see `diagram-renderer.ts`), as in Obsidian 1.15: lazy loading,
 * zoom/pan, theme colours from CSS variables (no re-render on theme switch), error isolation.
 */

import { useState, useEffect, useRef } from 'react'
import { useTranslation } from '../i18n'
import { renderDiagram, handleDiagramLinkClick } from './diagram-renderer'

/**
 * Props for the MermaidRenderer component.
 */
export interface MermaidRendererProps {
  /** The raw diagram definition (content of the fenced code block) */
  code: string
  /** Unique key for React reconciliation and diagram identification */
  diagramKey: string
}

/**
 * Internal rendering state of a single MermaidRenderer instance.
 * Discriminated union on the `status` field.
 */
export type RenderState =
  | { status: 'loading' }
  | { status: 'rendered' }
  | { status: 'error'; message: string }
  | { status: 'load-failed' }

export function MermaidRenderer({ code, diagramKey }: MermaidRendererProps) {
  const { t } = useTranslation()
  const [state, setState] = useState<RenderState>({ status: 'loading' })
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    // Each run draws into its own element, so a late, cancelled run cannot touch a newer one.
    const element = document.createElement('div')
    element.className = 'pele-host'
    container.appendChild(element)
    let cancelled = false
    let destroy: (() => void) | null = null
    setState({ status: 'loading' })

    renderDiagram(element, code).then((result) => {
      if (result.status === 'rendered') {
        if (cancelled) {
          result.mounted.destroy()
          return
        }
        destroy = () => result.mounted.destroy()
        setState({ status: 'rendered' })
      } else if (!cancelled) {
        setState(result)
      }
    })

    return () => {
      cancelled = true
      destroy?.()
      element.removeEventListener('click', handleDiagramLinkClick)
      element.remove()
    }
  }, [code, diagramKey])

  return (
    <>
      {state.status === 'error' && (
        <div className="view-mode-mermaid mermaid-error">
          <p className="mermaid-error-message">{state.message}</p>
          <pre className="view-mode-code"><code>{code}</code></pre>
        </div>
      )}
      {state.status === 'load-failed' && (
        <pre className="view-mode-code"><code>{code}</code></pre>
      )}
      {/* Pele draws into a child element the effect adds; React only owns the loading text. */}
      <div
        ref={containerRef}
        className={state.status === 'loading' ? 'view-mode-mermaid mermaid-loading' : 'view-mode-mermaid'}
        hidden={state.status === 'error' || state.status === 'load-failed'}
      >
        {state.status === 'loading' && <span>{t('commonUi.c_diagramLoading')}</span>}
      </div>
    </>
  )
}
