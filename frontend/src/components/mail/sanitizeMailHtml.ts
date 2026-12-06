/**
 * sanitizeMailHtml — turns a mail's raw HTML into markup that is safe to show.
 *
 * Mail HTML is untrusted third-party content. Three layers protect the reader:
 * this allowlist sanitizer, the sandboxed iframe it ends up in, and a CSP in
 * the iframe document (see `buildMailFrameDocument`). Any one of them failing
 * must not be enough to run script or leak a read receipt.
 *
 * Remote images are a tracking channel (the sender learns that, when and from
 * where the mail was opened), so they are removed by default and only kept
 * when the reader asks for them for this one mail.
 */

import DOMPurify from 'dompurify'

export interface SanitizedMail {
  html: string
  /** How many remote images were removed. */
  blockedImages: number
}

const purify = DOMPurify(window)

let blockImages = true
let blockedCount = 0

const SAFE_LINK = /^(?:https?:|mailto:)/i
const INLINE_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|bmp);/i

purify.addHook('afterSanitizeAttributes', (node) => {
  if (node.nodeName === 'IMG') {
    const src = node.getAttribute('src') ?? ''
    if (!INLINE_IMAGE.test(src) && (blockImages || !/^https:/i.test(src))) {
      node.removeAttribute('src')
      if (src !== '') blockedCount++
    }
  }
  if (node.nodeName === 'A') {
    const href = node.getAttribute('href')
    if (href !== null && !SAFE_LINK.test(href.trim())) node.removeAttribute('href')
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
})

/**
 * Sanitizes mail HTML.
 * @param html - Raw HTML from the mail.
 * @param loadRemoteImages - Keep `https:` images (the reader chose "load images").
 */
export function sanitizeMailHtml(html: string, loadRemoteImages: boolean): SanitizedMail {
  blockImages = !loadRemoteImages
  blockedCount = 0
  const clean = purify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'select', 'textarea', 'iframe', 'frame', 'object', 'embed', 'link', 'meta', 'base', 'svg', 'math', 'video', 'audio', 'source'],
    // `style` can pull images via url(); srcset/background are further image channels.
    FORBID_ATTR: ['style', 'srcset', 'background', 'poster', 'ping'],
    ALLOW_DATA_ATTR: false,
  })
  return { html: clean, blockedImages: blockedCount }
}

/**
 * Wraps sanitized HTML in a complete document for the sandboxed iframe. The CSP
 * forbids everything except inline data images (and https images when allowed).
 */
export function buildMailFrameDocument(sanitizedHtml: string, loadRemoteImages: boolean): string {
  const img = loadRemoteImages ? "img-src data: https:" : 'img-src data:'
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${img}; style-src 'unsafe-inline'">`,
    '<style>body{margin:0;padding:12px;font:14px/1.5 system-ui,sans-serif;color:#222;background:#fff;word-wrap:break-word}',
    'img{max-width:100%;height:auto}table{max-width:100%}a{color:#0b5cad}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:3px solid #ccc}</style>',
    `</head><body>${sanitizedHtml}</body></html>`,
  ].join('')
}
