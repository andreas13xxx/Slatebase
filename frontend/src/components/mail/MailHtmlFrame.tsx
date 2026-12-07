/**
 * MailHtmlFrame — shows a mail's HTML body in a sandboxed iframe.
 *
 * The HTML is sanitized first (`sanitizeMailHtml`), the iframe has no
 * `allow-scripts`, and the document carries a CSP — three independent layers.
 * `allow-same-origin` is only there so the parent can measure the height; with
 * scripts off it gives the content no way to act.
 */

import { useCallback, useMemo, useRef } from 'react'
import { buildMailFrameDocument, sanitizeMailHtml } from './sanitizeMailHtml'

export interface MailHtmlFrameProps {
  html: string
  loadRemoteImages: boolean
  title: string
  /** Called with how many remote images the sanitizer removed. */
  onBlockedImages?: (count: number) => void
}

export function MailHtmlFrame({ html, loadRemoteImages, title, onBlockedImages }: MailHtmlFrameProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)

  const { srcDoc, blocked } = useMemo(() => {
    const sanitized = sanitizeMailHtml(html, loadRemoteImages)
    return { srcDoc: buildMailFrameDocument(sanitized.html, loadRemoteImages), blocked: sanitized.blockedImages }
  }, [html, loadRemoteImages])

  const handleLoad = useCallback(() => {
    const frame = frameRef.current
    const doc = frame?.contentDocument
    if (frame && doc) frame.style.height = `${Math.max(120, doc.documentElement.scrollHeight)}px`
    onBlockedImages?.(blocked)
  }, [blocked, onBlockedImages])

  return (
    <iframe
      ref={frameRef}
      className="mail-html-frame"
      title={title}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      onLoad={handleLoad}
    />
  )
}
