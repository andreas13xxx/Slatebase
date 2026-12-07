// mail-reader — parses one raw RFC822 message for display in the mail view.
// Unlike mail-to-markdown this keeps the HTML body (the client sanitizes it)
// and lists attachments without carrying their bytes.

import PostalMime from 'postal-mime'
import { attachmentContentToBuffer, formatAddress, parseDate } from './mail-to-markdown.js'

export interface MailAttachmentInfo {
  /** Position in the parsed attachment list; the download route addresses it by this. */
  index: number
  filename: string
  contentType: string
  size: number
}

export interface MailDetail {
  subject: string
  from: string
  to: string
  cc: string
  /** ISO timestamp. */
  date: string
  text: string
  /** Raw HTML body, empty when the mail has none. Never rendered unsanitized. */
  html: string
  attachments: MailAttachmentInfo[]
}

export interface MailAttachmentContent {
  filename: string
  contentType: string
  content: Buffer
}

/** Parses a raw message into the shape the mail view shows. */
export async function parseMailDetail(source: Buffer): Promise<MailDetail> {
  const email = await PostalMime.parse(source)
  const attachments = (email.attachments ?? []).map((a, index) => ({
    index,
    filename: a.filename ?? `attachment-${index + 1}`,
    contentType: a.mimeType || 'application/octet-stream',
    size: attachmentContentToBuffer(a.content).length,
  }))
  return {
    subject: email.subject ?? '',
    from: email.from ? formatAddress(email.from) : '',
    to: formatAddress(email.to),
    cc: formatAddress(email.cc),
    date: parseDate(email.date).toISOString(),
    text: email.text ?? '',
    html: email.html ?? '',
    attachments,
  }
}

/** Extracts one attachment's bytes, or null when the index does not exist. */
export async function extractMailAttachment(source: Buffer, index: number): Promise<MailAttachmentContent | null> {
  const email = await PostalMime.parse(source)
  const a = (email.attachments ?? [])[index]
  if (!a) return null
  return {
    filename: a.filename ?? `attachment-${index + 1}`,
    contentType: a.mimeType || 'application/octet-stream',
    content: attachmentContentToBuffer(a.content),
  }
}
