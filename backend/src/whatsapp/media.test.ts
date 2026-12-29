import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isMediaKind, isStoredMediaName, mediaTypeFor, safeIdPart } from './media.js'
import { MediaStore } from './media-store.js'

describe('mediaTypeFor', () => {
  it('shows only allowlisted types inline and derives the extension from the type', () => {
    expect(mediaTypeFor('image', 'image/jpeg', undefined)).toEqual({ ext: 'jpg', mime: 'image/jpeg', inline: true })
    expect(mediaTypeFor('audio', 'audio/ogg; codecs=opus', undefined)).toEqual({ ext: 'ogg', mime: 'audio/ogg', inline: true })
    expect(mediaTypeFor('sticker', undefined, undefined)).toEqual({ ext: 'webp', mime: 'image/webp', inline: true })
  })

  it('never trusts the sender: SVG, HTML and unknown types become opaque downloads', () => {
    expect(mediaTypeFor('image', 'image/svg+xml', 'x.svg')).toEqual({ ext: 'bin', mime: 'application/octet-stream', inline: false })
    expect(mediaTypeFor('document', 'text/html', 'page.html')).toEqual({ ext: 'bin', mime: 'application/octet-stream', inline: false })
    expect(mediaTypeFor('document', 'application/x-evil', 'a.exe')).toMatchObject({ ext: 'bin' })
  })

  it('keeps a plain document extension and lets a PDF through as a download type', () => {
    expect(mediaTypeFor('document', 'application/vnd.ms-excel', 'Tabelle.XLSX')).toEqual({ ext: 'xlsx', mime: 'application/octet-stream', inline: false })
    expect(mediaTypeFor('document', 'application/pdf', 'a.pdf')).toEqual({ ext: 'pdf', mime: 'application/pdf', inline: false })
    expect(mediaTypeFor('document', undefined, '../../x.p/h/p')).toMatchObject({ ext: 'bin' })
  })

  it('knows media kinds and safe names', () => {
    expect(isMediaKind('image')).toBe(true)
    expect(isMediaKind('text')).toBe(false)
    expect(safeIdPart('3EB0/../A1')).toBe('3EB0____A1')
    expect(isStoredMediaName('3EB0A1.jpg')).toBe(true)
    for (const bad of ['../x.jpg', 'a/b.jpg', 'a.JPG', 'a', '.jpg', 'a.jpg/']) expect(isStoredMediaName(bad)).toBe(false)
  })
})

describe('MediaStore', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wa-media-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('stores and reads a medium, and says no when the quota is full', async () => {
    const store = new MediaStore(dir, 10)
    expect(await store.save('c@s.whatsapp.net', 'A.jpg', Buffer.from('12345'))).toBe(true)
    expect((await store.read('c@s.whatsapp.net', 'A.jpg'))?.toString()).toBe('12345')
    expect(await store.has('c@s.whatsapp.net', 'A.jpg')).toBe(true)
    expect(await store.save('c@s.whatsapp.net', 'B.jpg', Buffer.from('1234567'))).toBe(false)
    expect(await store.has('c@s.whatsapp.net', 'B.jpg')).toBe(false)
    expect(await store.save('c@s.whatsapp.net', 'C.jpg', Buffer.from('12345'))).toBe(true)
  })

  it('counts what is already on disk after a restart', async () => {
    await new MediaStore(dir, 10).save('c@s.whatsapp.net', 'A.jpg', Buffer.from('123456'))
    expect(await new MediaStore(dir, 10).save('c@s.whatsapp.net', 'B.jpg', Buffer.from('12345'))).toBe(false)
  })

  it('refuses a name that is not one of its own, answers null for a missing medium, and removes everything', async () => {
    const store = new MediaStore(dir)
    await expect(store.read('c@s.whatsapp.net', '../../etc/passwd')).rejects.toThrow('Not a stored media name')
    expect(await store.read('c@s.whatsapp.net', 'none.jpg')).toBeNull()
    await store.save('c@s.whatsapp.net', 'A.jpg', Buffer.from('x'))
    await store.destroy()
    expect(await store.read('c@s.whatsapp.net', 'A.jpg')).toBeNull()
  })
})
