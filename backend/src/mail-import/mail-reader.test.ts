import { describe, it, expect } from 'vitest'
import { parseMailDetail, extractMailAttachment } from './mail-reader.js'

const MULTIPART = [
  'From: "Ann" <ann@example.invalid>',
  'To: b@example.invalid',
  'Subject: Hello',
  'Date: Mon, 05 Jan 2026 10:30:00 +0000',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="X"',
  '',
  '--X',
  'Content-Type: text/html; charset=utf-8',
  '',
  '<p>Hi <b>there</b></p>',
  '--X',
  'Content-Type: text/plain; name="a.txt"',
  'Content-Disposition: attachment; filename="a.txt"',
  '',
  'file body',
  '--X--',
  '',
].join('\r\n')

describe('parseMailDetail', () => {
  it('returns headers, html and an attachment list without bytes', async () => {
    const detail = await parseMailDetail(Buffer.from(MULTIPART))
    expect(detail.subject).toBe('Hello')
    expect(detail.from).toBe('"Ann" <ann@example.invalid>')
    expect(detail.to).toBe('b@example.invalid')
    expect(detail.date).toBe('2026-01-05T10:30:00.000Z')
    expect(detail.html).toContain('<b>there</b>')
    expect(detail.attachments).toEqual([{ index: 0, filename: 'a.txt', contentType: 'text/plain', size: 9 }])
  })
})

describe('extractMailAttachment', () => {
  it('returns the bytes of an existing attachment', async () => {
    const a = await extractMailAttachment(Buffer.from(MULTIPART), 0)
    expect(a?.filename).toBe('a.txt')
    expect(a?.content.toString()).toBe('file body')
  })

  it('returns null for a missing index', async () => {
    expect(await extractMailAttachment(Buffer.from(MULTIPART), 5)).toBeNull()
  })
})
