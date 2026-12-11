/**
 * DOM helpers for inline media in Live Preview, shared by the editor's own
 * widgets (widget-decorations.ts) and the table-cell renderer (cell-markdown.ts).
 * A table is one replaced widget, so its cells cannot reuse the widgets
 * themselves; both paths call these helpers so images and math look and
 * resolve the same inside and outside a table.
 *
 * @module inline-media
 */

/** URL of a vault file served raw by the files API (the session cookie authenticates it). */
export function vaultRawFileUrl(vaultId: string, path: string): string {
  return `/api/v1/vaults/${vaultId}/files?path=${encodeURIComponent(path)}&raw=true`
}

/**
 * Source for a standard Markdown image `![alt](src)`: an external http(s) or
 * `data:` URL is used as-is, anything else is a vault-relative path.
 */
export function markdownImageSrc(vaultId: string, src: string): string {
  if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:')) return src
  return vaultRawFileUrl(vaultId, src)
}

/**
 * Applies the `|display` size of an image embed (`![[pic.png|200]]`,
 * `|200x100`, `|x100`, `|50%`) as inline width/height. Anything else is
 * alt text and leaves the size alone.
 */
export function applyEmbedImageSize(img: HTMLImageElement, display: string | null): void {
  if (!display) return
  const trimmed = display.trim()

  const dimensionMatch = trimmed.match(/^(\d+)\s*x\s*(\d+)$/)
  if (dimensionMatch) {
    img.style.width = `${dimensionMatch[1]!}px`
    img.style.height = `${dimensionMatch[2]!}px`
    return
  }

  const heightOnlyMatch = trimmed.match(/^x\s*(\d+)$/)
  if (heightOnlyMatch) {
    img.style.height = `${heightOnlyMatch[1]!}px`
    img.style.width = 'auto'
    return
  }

  const percentMatch = trimmed.match(/^(\d+)%$/)
  if (percentMatch) {
    img.style.width = `${percentMatch[1]!}%`
    img.style.height = 'auto'
    return
  }

  const widthMatch = trimmed.match(/^(\d+)$/)
  if (widthMatch) {
    img.style.width = `${widthMatch[1]!}px`
    img.style.height = 'auto'
  }
}

/**
 * Creates the span for inline math (`$x^2$`). It shows the source first and is
 * filled with KaTeX's output once the lazily loaded library is ready; on a load
 * or parse failure the source stays, marked with an error class.
 */
export function createInlineMathElement(source: string): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = 'cm-lp-math-inline'
  span.textContent = `$${source}$`

  void import('../../components/katex-loader').then(({ loadKaTeX, renderMathToString }) => {
    void loadKaTeX().then((katex) => {
      if (!katex) {
        span.classList.add('cm-lp-math-load-failed')
        return
      }
      try {
        span.innerHTML = renderMathToString(katex, source, false)
        span.classList.add('cm-lp-math-rendered')
      } catch {
        span.classList.add('cm-lp-math-error')
      }
    })
  })

  return span
}
