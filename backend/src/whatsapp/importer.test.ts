import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatFolderName, importChat, renderMessage, zoneParts } from './importer.js'
import type { WhatsAppChat, WhatsAppMessage } from './types.js'

const CHAT: WhatsAppChat = { id: '4915112345678@s.whatsapp.net', name: 'Anna', isGroup: false, lastTs: 0, count: 0, unread: 0, pinned: false, lastText: '', lastKind: 'text', lastFromMe: false }
// 2026-03-10 12:00:00 UTC = 13:00 in Berlin
const T = Date.UTC(2026, 2, 10, 12, 0, 0) / 1000
const m = (id: string, ts: number, extra: Partial<WhatsAppMessage> = {}): WhatsAppMessage => ({ id, ts, fromMe: false, sender: CHAT.id, kind: 'text', text: id, ...extra })

function memoryVault() {
  const files = new Map<string, string>()
  const binaries = new Map<string, Buffer>()
  return {
    files,
    binaries,
    vault: {
      readText: async (_v: string, p: string) => files.get(p) ?? null,
      writeText: async (_v: string, p: string, c: string) => { files.set(p, c) },
      writeBinaryIfAbsent: async (_v: string, p: string, d: Buffer) => {
        if (binaries.has(p)) return false
        binaries.set(p, d)
        return true
      },
    },
  }
}

describe('zoneParts and chatFolderName', () => {
  it('gives date and time of a zone', () => {
    expect(zoneParts(T, 'Europe/Berlin')).toEqual({ date: '2026-03-10', time: '13:00' })
    expect(zoneParts(T + 11 * 3600, 'Europe/Berlin').date).toBe('2026-03-11')
  })
  it('cleans folder names and falls back to the number', () => {
    expect(chatFolderName({ id: CHAT.id, name: 'Anna / Büro: "A"' })).toBe('Anna Büro A')
    expect(chatFolderName({ id: CHAT.id, name: '..' })).toBe('4915112345678')
    expect(chatFolderName({ id: CHAT.id, name: '' })).toBe('4915112345678')
  })
})

describe('renderMessage', () => {
  it('writes time, sender and text, indents further lines and labels media', () => {
    expect(renderMessage(m('x', T, { text: 'Hallo\nWelt' }), CHAT, 'Europe/Berlin')).toBe('- **13:00** Anna: Hallo\n  Welt')
    expect(renderMessage(m('x', T, { fromMe: true, kind: 'image', text: 'Urlaub' }), CHAT, 'Europe/Berlin')).toBe('- **13:00** Ich: [Bild] Urlaub')
    expect(renderMessage(m('x', T, { kind: 'document', fileName: 'a.pdf', text: '' }), CHAT, 'Europe/Berlin')).toBe('- **13:00** Anna: [Dokument: a.pdf]')
  })
})

describe('importChat', () => {
  let memoryDir: string
  beforeEach(async () => { memoryDir = await mkdtemp(join(tmpdir(), 'wa-import-')) })
  afterEach(async () => { await rm(memoryDir, { recursive: true, force: true }) })

  it('writes one note per day, and a second run adds only what is new', async () => {
    const { files, vault } = memoryVault()
    const deps = { vault, memoryDir }
    const first = await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T), m('b', T + 60), m('c', T + 86_400)])
    expect(first.messages).toBe(3)
    expect(first.files.map((f) => f.path)).toEqual(['WhatsApp/Anna/2026-03-10.md', 'WhatsApp/Anna/2026-03-11.md'])
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toBe('# Anna – 2026-03-10\n\n- **13:00** Anna: a\n- **13:01** Anna: b\n')

    const second = await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T), m('d', T + 120)])
    expect(second.messages).toBe(1)
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toContain('- **13:01** Anna: b\n- **13:02** Anna: d\n')
    expect((await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('d', T + 120)])).messages).toBe(0)
  })

  it('writes only the chosen messages, and the rest can follow later', async () => {
    const { files, vault } = memoryVault()
    const deps = { vault, memoryDir }
    const all = [m('a', T), m('b', T + 60), m('c', T + 120)]
    const first = await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, all, new Set(['b']))
    expect(first.messages).toBe(1)
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toBe('# Anna – 2026-03-10\n\n- **13:01** Anna: b\n')
    // The same pick again is not written twice; the others still are.
    expect((await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, all, new Set(['b']))).messages).toBe(0)
    expect((await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, all)).messages).toBe(2)
  })

  it('keeps text the user added by hand and appends after it', async () => {
    const { files, vault } = memoryVault()
    files.set('WhatsApp/Anna/2026-03-10.md', '# Anna – 2026-03-10\n\nMeine Notiz')
    await importChat({ vault, memoryDir }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T)])
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toBe('# Anna – 2026-03-10\n\nMeine Notiz\n- **13:00** Anna: a\n')
  })

  it('copies a stored medium next to the notes and embeds it, a missing one stays a label', async () => {
    const { files, binaries, vault } = memoryVault()
    const media = { read: async (_chat: string, file: string) => (file === 'M1.jpg' ? Buffer.from('jpeg') : null) }
    const image = m('M1', T, { kind: 'image', text: 'Urlaub', media: { file: 'M1.jpg', mime: 'image/jpeg', size: 4 } })
    const pdf = m('M2', T + 60, { kind: 'document', fileName: 'a.pdf', text: '', media: { file: 'M2.pdf', mime: 'application/pdf', size: 9 } })
    const result = await importChat({ vault, memoryDir, media }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [image, pdf])
    expect(result.attachments).toEqual(['WhatsApp/Anna/attachments/M1.jpg'])
    expect(binaries.get('WhatsApp/Anna/attachments/M1.jpg')?.toString()).toBe('jpeg')
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toContain('- **13:00** Anna: ![[WhatsApp/Anna/attachments/M1.jpg|240]] Urlaub')
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toContain('- **13:01** Anna: [Dokument: a.pdf]')
  })

  it('links a stored document and does not write a medium twice', async () => {
    const { files, binaries, vault } = memoryVault()
    const media = { read: async () => Buffer.from('pdf') }
    const doc = m('M2', T, { kind: 'document', text: '', media: { file: 'M2.pdf', mime: 'application/pdf', size: 3 } })
    await importChat({ vault, memoryDir, media }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [doc])
    expect(files.get('WhatsApp/Anna/2026-03-10.md')).toContain('- **13:00** Anna: [[WhatsApp/Anna/attachments/M2.pdf]]')
    expect(binaries.size).toBe(1)
    binaries.set('WhatsApp/Anna/attachments/M3.pdf', Buffer.from('mine'))
    const again = m('M3', T + 60, { kind: 'document', text: '', media: { file: 'M3.pdf', mime: 'application/pdf', size: 3 } })
    const second = await importChat({ vault, memoryDir, media }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [again])
    expect(second.attachments).toEqual([])
    expect(binaries.get('WhatsApp/Anna/attachments/M3.pdf')?.toString()).toBe('mine')
  })

  it('keeps the folder of a chat after it was renamed, and separates chats of the same name', async () => {
    const { files, vault } = memoryVault()
    const deps = { vault, memoryDir }
    await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T)])
    await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', { ...CHAT, name: 'Anna Neu' }, [m('b', T + 60)])
    expect([...files.keys()]).toEqual(['WhatsApp/Anna/2026-03-10.md'])
    const other = { ...CHAT, id: '4915999999999@s.whatsapp.net', name: 'Anna' }
    await importChat(deps, 'v1', 'WhatsApp', 'Europe/Berlin', other, [m('c', T + 120, { sender: other.id })])
    expect([...files.keys()]).toContain('WhatsApp/Anna (4915999999999)/2026-03-10.md')
  })

  it('does not remember a message whose note could not be written', async () => {
    const { vault } = memoryVault()
    const failing = { ...vault, writeText: async () => { throw new Error('EPERM') } }
    await expect(importChat({ vault: failing, memoryDir }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T)])).rejects.toThrow('EPERM')
    expect((await importChat({ vault, memoryDir }, 'v1', 'WhatsApp', 'Europe/Berlin', CHAT, [m('a', T)])).messages).toBe(1)
  })
})
