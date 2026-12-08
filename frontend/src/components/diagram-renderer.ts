/**
 * Shared diagram rendering for Reading view (`MermaidRenderer`) and Live Preview
 * (`MermaidWidget`): ```mermaid blocks are drawn with Pele, Obsidian's own renderer
 * since 1.15.
 *
 * - Pele is loaded on first use (`pele/lazy`), and each diagram type only when it is needed.
 * - Colours come from `--pele-*` CSS variables (see App.css), so a theme switch needs no re-render.
 * - Zoom/pan is on, with translated button labels.
 * - The SVG goes through DOMPurify before it reaches the DOM (Pele's `sanitize` hook), and only
 *   `http`, `https`, `mailto` and `obsidian` links survive.
 * - Pele renders synchronously and has no time limit; its size limits (source length, SVG size,
 *   edge count) stay at their defaults.
 */

import DOMPurify from 'dompurify'
import type { Mounted, MountOptions } from 'pele'
import { translateNow } from '../i18n'
import { obsidianUriToAppPath } from '../deep-link/obsidianUri'

/** Link schemes a diagram may use (`javascript:`, `data:` and `vbscript:` are always blocked by Pele). */
export const DIAGRAM_LINK_SCHEMES: readonly string[] = ['http', 'https', 'mailto', 'obsidian']

/** DOMPurify's default URI pattern with `obsidian:` added. */
const DIAGRAM_URI_RE = /^(?:(?:https?|mailto|obsidian):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

type PeleLazy = typeof import('pele/lazy')

let pelePromise: Promise<PeleLazy | null> | null = null

/** Loads Pele once; `null` when the chunk cannot be fetched (offline, blocked). */
export function loadPele(): Promise<PeleLazy | null> {
  if (pelePromise === null) {
    pelePromise = import('pele/lazy').catch(() => null)
  }
  return pelePromise
}

/** Cleans Pele's SVG markup and returns it as nodes, so no raw string goes through `innerHTML`. */
export function sanitizeDiagramSvg(svg: string): Node {
  return DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_ATTR: ['role'],
    ALLOWED_URI_REGEXP: DIAGRAM_URI_RE,
    RETURN_DOM_FRAGMENT: true,
  })
}

/**
 * Handles a click on a link inside a diagram: `obsidian://` goes to the Slatebase route for it
 * (deep link or confirmed protocol action), web and mail links open in a new tab so the app stays.
 */
export function handleDiagramLinkClick(event: MouseEvent): void {
  const target = event.target as Element | null
  const anchor = target?.closest?.('a')
  if (!anchor) return
  const href = anchor.getAttribute('href') ?? anchor.getAttribute('xlink:href')
  if (!href) return
  event.preventDefault()
  if (/^obsidian:/i.test(href)) {
    const path = obsidianUriToAppPath(href)
    // shortcut: the link is picked up on load, so this reloads the app; route in-app when that matters.
    if (path) window.location.assign(path)
    return
  }
  if (/^(?:https?|mailto):/i.test(href)) window.open(href, '_blank', 'noopener,noreferrer')
}

/** Mount options shared by every diagram Slatebase draws. */
export function diagramMountOptions(): MountOptions {
  return {
    linkSchemes: [...DIAGRAM_LINK_SCHEMES],
    sanitize: sanitizeDiagramSvg,
    zoom: {
      controls: true,
      labels: {
        zoomIn: translateNow('commonUi.c_diagramZoomIn'),
        zoomOut: translateNow('commonUi.c_diagramZoomOut'),
        reset: translateNow('commonUi.c_diagramZoomReset'),
      },
    },
  }
}

/** Result of {@link renderDiagram}. */
export type DiagramRender =
  | { status: 'rendered'; mounted: Mounted }
  | { status: 'error'; message: string }
  | { status: 'load-failed' }

/**
 * Draws `code` into `element` (which must be in the document, so Pele can measure it).
 * On a parse error nothing stays mounted and the message is returned.
 */
export async function renderDiagram(element: HTMLElement, code: string): Promise<DiagramRender> {
  const pele = await loadPele()
  if (pele === null) return { status: 'load-failed' }
  let mounted: Mounted
  try {
    mounted = await pele.mountAsync(element, code, diagramMountOptions())
  } catch (err) {
    return { status: 'error', message: err instanceof Error ? err.message : String(err) }
  }
  if (mounted.error !== undefined) {
    const err = mounted.error
    mounted.destroy()
    element.replaceChildren()
    return { status: 'error', message: err instanceof Error ? err.message : String(err) }
  }
  element.addEventListener('click', handleDiagramLinkClick)
  return { status: 'rendered', mounted }
}
