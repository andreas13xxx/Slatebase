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
 * - Pele renders synchronously on the main thread and has no time limit, so Slatebase lowers its
 *   size limits ({@link DIAGRAM_LIMITS}); a diagram over them shows a translated "too large" error.
 * - External images (`A@{ img: "https://…" }`) load like Markdown images (CSP `img-src https:`).
 */

import DOMPurify from 'dompurify'
import type { Mounted, MountOptions } from 'pele'
import { translateNow } from '../i18n'
import { obsidianUriToAppPath } from '../deep-link/obsidianUri'
import { warnFailure } from '../utils/reportFailure'

/** Link schemes a diagram may use (`javascript:`, `data:` and `vbscript:` are always blocked by Pele). */
export const DIAGRAM_LINK_SCHEMES: readonly string[] = ['http', 'https', 'mailto', 'obsidian']

/**
 * Size limits passed to Pele. Its defaults (50 000 characters, 5 000 edges) let a shared note
 * block the page for many seconds; 1 000 edges draw in about a second on a loaded host.
 */
export const DIAGRAM_LIMITS = { limit: 20_000, maxEdges: 1_000 } as const

/** Error message for a diagram Pele refused: a translated text for size limits, else Pele's own. */
export function diagramErrorMessage(err: unknown): string {
  if ((err as { code?: unknown } | null)?.code === 'limit') {
    return translateNow('commonUi.c_diagramTooLarge', {
      chars: DIAGRAM_LIMITS.limit.toLocaleString(),
      edges: DIAGRAM_LIMITS.maxEdges.toLocaleString(),
    })
  }
  return err instanceof Error ? err.message : String(err)
}

/** DOMPurify's default URI pattern with `obsidian:` added. */
const DIAGRAM_URI_RE = /^(?:(?:https?|mailto|obsidian):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i

type PeleLazy = typeof import('pele/lazy')

let pelePromise: Promise<PeleLazy | null> | null = null

/** Loads Pele once; `null` when the chunk cannot be fetched (offline, blocked). */
export function loadPele(): Promise<PeleLazy | null> {
  if (pelePromise === null) {
    pelePromise = import('pele/lazy').catch((err: unknown) => {
      warnFailure('diagram', err, 'diagrams are shown as source text')
      return null
    })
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
    // DOMPurify >=3.5.1 returns null when it cannot parse the input: render nothing then.
  }) ?? document.createDocumentFragment()
}

/**
 * Handles a click on a link inside a diagram: `obsidian://` goes to the Slatebase route for it
 * (deep link or confirmed protocol action), web and mail links open in a new tab so the app stays.
 * Any other link (relative, `/api/…`, a bare note name) does nothing. Bound to `click` and to
 * `auxclick`, so a middle click cannot open such a link in a new tab behind the handler's back.
 * shortcut: bare note names are not routed to the note as Obsidian does; add it when users ask.
 */
export function handleDiagramLinkClick(event: MouseEvent): void {
  // auxclick also fires for the right button; leave that to the context menu.
  if (event.type === 'auxclick' && event.button !== 1) return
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
    ...DIAGRAM_LIMITS,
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

/** Result of {@link renderDiagram}. `destroy` releases the mount and the link listeners. */
export type DiagramRender =
  | { status: 'rendered'; mounted: Mounted; destroy: () => void }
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
    return { status: 'error', message: diagramErrorMessage(err) }
  }
  if (mounted.error !== undefined) {
    const err = mounted.error
    mounted.destroy()
    element.replaceChildren()
    return { status: 'error', message: diagramErrorMessage(err) }
  }
  element.addEventListener('click', handleDiagramLinkClick)
  element.addEventListener('auxclick', handleDiagramLinkClick)
  const destroy = () => {
    element.removeEventListener('click', handleDiagramLinkClick)
    element.removeEventListener('auxclick', handleDiagramLinkClick)
    mounted.destroy()
  }
  return { status: 'rendered', mounted, destroy }
}
