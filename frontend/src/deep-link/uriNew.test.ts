import { describe, it, expect, vi } from 'vitest'
import { describeNewRequest, insertIntoNote, parseNewRequest, runNewRequest, type NewDeps, type NewRequest } from './uriNew'

const req = (over: Partial<NewRequest> = {}): NewRequest => ({
  vault: 'v1', path: 'n.md', mode: 'append', heading: null, spacing: 'auto',
  overwrite: false, silent: false, content: 'X', clipboard: false, ...over,
})

describe('parseNewRequest', () => {
  it('takes file, adds .md, and strips a leading slash', () => {
    expect(parseNewRequest({ file: '/a/b' })?.path).toBe('a/b.md')
    expect(parseNewRequest({ file: 'a/b.MD' })?.path).toBe('a/b.MD')
  })

  it('takes name into the vault root; file wins over name', () => {
    expect(parseNewRequest({ name: 'Idee' })?.path).toBe('Idee.md')
    expect(parseNewRequest({ name: 'Idee', file: 'x/y' })?.path).toBe('x/y.md')
    expect(parseNewRequest({ name: 'a/b' })).toBeNull()
  })

  it('keeps Unicode paths', () => {
    expect(parseNewRequest({ file: 'Übersicht/日本語 ✓' })?.path).toBe('Übersicht/日本語 ✓.md')
  })

  it.each([
    ['..', { file: '../x' }],
    ['inner ..', { file: 'a/../../x' }],
    ['backslash', { file: 'a\\b' }],
    ['NUL', { file: 'a\0b' }],
    ['.git', { file: '.git/config' }],
    ['.GIT inside', { file: 'a/.Git/HEAD' }],
    ['empty segment', { file: 'a//b' }],
    ['no file', { content: 'x' }],
    ['global path', { path: '/etc/x', file: 'a' }],
    ['append and prepend', { file: 'a', append: 'true', prepend: 'true' }],
    ['empty heading', { file: 'a', heading: '  ' }],
    ['multi-line heading', { file: 'a', heading: 'x\ny' }],
    ['bad spacing', { file: 'a', append: 'true', spacing: 'wide' }],
  ])('refuses %s', (_name, params) => {
    expect(parseNewRequest(params)).toBeNull()
  })

  it('maps the mode: none = create, append, prepend, heading alone = append (1.15.1)', () => {
    expect(parseNewRequest({ file: 'a' })?.mode).toBe('create')
    expect(parseNewRequest({ file: 'a', append: 'true' })?.mode).toBe('append')
    expect(parseNewRequest({ file: 'a', append: '' })?.mode).toBe('append')
    expect(parseNewRequest({ file: 'a', prepend: 'true' })?.mode).toBe('prepend')
    expect(parseNewRequest({ file: 'a', heading: 'T' })?.mode).toBe('append')
    expect(parseNewRequest({ file: 'a', append: 'false' })?.mode).toBe('create')
  })

  it('overwrite counts only without append/prepend', () => {
    expect(parseNewRequest({ file: 'a', overwrite: 'true' })?.overwrite).toBe(true)
    expect(parseNewRequest({ file: 'a', overwrite: 'true', append: 'true' })?.overwrite).toBe(false)
  })

  it('reads spacing, silent and clipboard', () => {
    const r = parseNewRequest({ file: 'a', append: 'true', spacing: 'Inline', silent: 'true', clipboard: 'true' })
    expect(r).toMatchObject({ spacing: 'inline', silent: true, clipboard: true })
    expect(parseNewRequest({ file: 'a' })).toMatchObject({ spacing: 'auto', silent: false, clipboard: false })
  })
})

describe('insertIntoNote', () => {
  const note = '# Titel\n\nText\n\n## Tasks\n- a\n\n### Sub\nsub\n\n## Done\n- z\n'

  it('appends to the whole note with a blank line', () => {
    expect(insertIntoNote('A\n', 'B', 'append', null, 'auto')).toBe('A\n\nB\n')
  })

  it('newline and inline spacing', () => {
    expect(insertIntoNote('A\n', 'B', 'append', null, 'newline')).toBe('A\nB\n')
    expect(insertIntoNote('A\n', 'B', 'append', null, 'inline')).toBe('AB\n')
  })

  it('prepends to the whole note', () => {
    expect(insertIntoNote('A\n', 'B', 'prepend', null, 'auto')).toBe('B\n\nA\n')
    expect(insertIntoNote('A\n', 'B', 'prepend', null, 'newline')).toBe('B\nA\n')
    expect(insertIntoNote('A\n', 'B', 'prepend', null, 'inline')).toBe('BA\n')
  })

  it('prepend goes below the front matter, not above it', () => {
    expect(insertIntoNote('---\na: 1\n---\nA\n', 'B', 'prepend', null, 'newline')).toBe('---\na: 1\n---\nB\nA\n')
  })

  it('appends to an empty note and to a note with only front matter', () => {
    expect(insertIntoNote('', 'B', 'append', null, 'auto')).toBe('B')
    expect(insertIntoNote('---\na: 1\n---\n', 'B', 'append', null, 'auto')).toBe('---\na: 1\n---\nB')
  })

  it('appends to the end of a section, sub-sections included, before the next same-level heading', () => {
    expect(insertIntoNote(note, 'new', 'append', 'Tasks', 'auto')).toBe(
      '# Titel\n\nText\n\n## Tasks\n- a\n\n### Sub\nsub\n\nnew\n\n## Done\n- z\n',
    )
  })

  it('a deeper heading ends at the next heading of any higher or equal level', () => {
    expect(insertIntoNote(note, 'new', 'append', 'Sub', 'newline')).toBe(
      '# Titel\n\nText\n\n## Tasks\n- a\n\n### Sub\nsub\nnew\n\n## Done\n- z\n',
    )
  })

  it('prepends right below the heading, keeping a blank line after it', () => {
    expect(insertIntoNote(note, 'new', 'prepend', 'Done', 'newline')).toBe(
      '# Titel\n\nText\n\n## Tasks\n- a\n\n### Sub\nsub\n\n## Done\nnew\n- z\n',
    )
    expect(insertIntoNote('## H\n\nx\n', 'new', 'prepend', 'H', 'auto')).toBe('## H\n\nnew\n\nx\n')
  })

  it('adds to the last section at the end of the file, with or without final newline', () => {
    expect(insertIntoNote('## Done\n- z', 'n', 'append', 'Done', 'newline')).toBe('## Done\n- z\nn')
    expect(insertIntoNote('## Done', 'n', 'append', 'Done', 'auto')).toBe('## Done\nn')
  })

  it('an empty section followed by another heading', () => {
    expect(insertIntoNote('## A\n## B\nb\n', 'n', 'append', 'A', 'auto')).toBe('## A\nn\n## B\nb\n')
  })

  it('returns null when the heading is missing, and never matches by prefix or in body text', () => {
    expect(insertIntoNote(note, 'n', 'append', 'Nope', 'auto')).toBeNull()
    expect(insertIntoNote(note, 'n', 'append', 'Task', 'auto')).toBeNull()
    expect(insertIntoNote('Tasks\nnot a heading\n#Tasks\n', 'n', 'append', 'Tasks', 'auto')).toBeNull()
  })

  it('with the same heading twice, the first one gets the text', () => {
    expect(insertIntoNote('## A\na1\n## A\na2\n', 'n', 'append', 'A', 'newline')).toBe('## A\na1\nn\n## A\na2\n')
  })

  it('ignores "#" lines inside code blocks, so they neither match nor end a section', () => {
    const text = '## Code\n```bash\n# Tasks\n## Code\n```\nafter\n\n## End\n'
    expect(insertIntoNote(text, 'n', 'append', 'Tasks', 'auto')).toBeNull()
    expect(insertIntoNote(text, 'n', 'append', 'Code', 'newline')).toBe('## Code\n```bash\n# Tasks\n## Code\n```\nafter\nn\n\n## End\n')
    const tilde = '## A\n~~~\n## B\n~~~\n## B\n'
    expect(insertIntoNote(tilde, 'n', 'append', 'A', 'newline')).toBe('## A\n~~~\n## B\n~~~\nn\n## B\n')
  })

  it('ignores "#" lines in the front matter', () => {
    expect(insertIntoNote('---\n# Tasks\n---\nx\n', 'n', 'append', 'Tasks', 'auto')).toBeNull()
  })

  it('strips closing hashes and trailing blanks of a heading', () => {
    expect(insertIntoNote('## Tasks ##  \nx\n', 'n', 'append', 'Tasks', 'newline')).toBe('## Tasks ##  \nx\nn\n')
  })

  it('keeps CRLF and converts the new text to it', () => {
    expect(insertIntoNote('## A\r\nx\r\n## B\r\n', 'l1\nl2', 'append', 'A', 'newline')).toBe('## A\r\nx\r\nl1\r\nl2\r\n## B\r\n')
    expect(insertIntoNote('A\r\n', 'B', 'append', null, 'auto')).toBe('A\r\n\r\nB\r\n')
  })

  it('works with Unicode headings', () => {
    expect(insertIntoNote('## Überschrift ✓\nx\n', 'n', 'append', 'Überschrift ✓', 'newline')).toBe('## Überschrift ✓\nx\nn\n')
  })
})

describe('runNewRequest', () => {
  const notFound = { code: 'FILE_NOT_FOUND', message: 'x' }
  function deps(over: { files?: Record<string, string>; permission?: 'owner' | 'read' | 'write'; saveError?: unknown; clipboard?: string | Error } = {}) {
    const files = new Map(Object.entries(over.files ?? {}))
    const fetchFileContent = vi.fn(async (_v: string, path: string) => {
      const content = files.get(path)
      if (content === undefined) throw notFound
      return { content, isBinary: false, isTruncated: false, etag: `etag-${content.length}` }
    })
    const saveFile = vi.fn(async (_v: string, path: string, content: string) => {
      if (over.saveError) throw over.saveError
      files.set(path, content)
      return {}
    })
    const d = {
      api: { fetchFileContent, saveFile },
      vaults: [{ id: 'v1', name: 'Privat', permission: over.permission ?? 'owner' }, { id: 'v2', name: 'Leer' }],
      selectedVaultId: 'v2',
      readClipboard: vi.fn(async () => {
        if (over.clipboard instanceof Error) throw over.clipboard
        return over.clipboard ?? ''
      }),
    } as unknown as NewDeps
    return { d, files, saveFile, fetchFileContent }
  }

  it('creates a new note', async () => {
    const { d, files } = deps()
    const r = await runNewRequest(req({ mode: 'create', content: 'Hallo' }), d)
    expect(r).toMatchObject({ ok: true, vaultId: 'v1', path: 'n.md' })
    expect(files.get('n.md')).toBe('Hallo')
  })

  it('never replaces an existing note on create: it picks "name 1.md", "name 2.md"', async () => {
    const { d, files } = deps({ files: { 'n.md': 'alt', 'n 1.md': 'alt1' } })
    const r = await runNewRequest(req({ mode: 'create', content: 'neu' }), d)
    expect(r).toMatchObject({ ok: true, path: 'n 2.md' })
    expect(files.get('n.md')).toBe('alt')
  })

  it('replaces only with overwrite', async () => {
    const { d, files } = deps({ files: { 'n.md': 'alt' } })
    await runNewRequest(req({ mode: 'create', overwrite: true, content: 'neu' }), d)
    expect(files.get('n.md')).toBe('neu')
  })

  it('appends under a heading and sends the etag (no blind overwrite)', async () => {
    const { d, files, saveFile } = deps({ files: { 'n.md': '## T\nx\n## E\n' } })
    const r = await runNewRequest(req({ heading: 'T', spacing: 'newline', content: 'y' }), d)
    expect(r.ok).toBe(true)
    expect(files.get('n.md')).toBe('## T\nx\ny\n## E\n')
    expect(saveFile).toHaveBeenCalledWith('v1', 'n.md', '## T\nx\ny\n## E\n', 'etag-12')
  })

  it('writes nothing when the heading is missing', async () => {
    const { d, saveFile } = deps({ files: { 'n.md': '## T\n' } })
    expect(await runNewRequest(req({ heading: 'Weg' }), d)).toEqual({ ok: false, failure: 'heading-missing' })
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('creates the note when append/prepend finds no file', async () => {
    const { d, files } = deps()
    const r = await runNewRequest(req({ mode: 'prepend', heading: 'T', content: 'neu' }), d)
    expect(r.ok).toBe(true)
    expect(files.get('n.md')).toBe('neu')
  })

  it('refuses a read-only vault without any request', async () => {
    const { d, saveFile, fetchFileContent } = deps({ permission: 'read' })
    expect(await runNewRequest(req(), d)).toEqual({ ok: false, failure: 'read-only' })
    expect(saveFile).not.toHaveBeenCalled()
    expect(fetchFileContent).not.toHaveBeenCalled()
  })

  it('maps a server refusal to read-only, conflict, failed', async () => {
    expect(await runNewRequest(req({ mode: 'create' }), deps({ saveError: { code: 'FORBIDDEN' } }).d)).toEqual({ ok: false, failure: 'read-only' })
    expect(await runNewRequest(req({ mode: 'create' }), deps({ saveError: { code: 'CONFLICT' } }).d)).toEqual({ ok: false, failure: 'conflict' })
    expect(await runNewRequest(req({ mode: 'create' }), deps({ saveError: { code: 'PATH_TRAVERSAL' } }).d)).toEqual({ ok: false, failure: 'failed' })
  })

  it('does not write when reading the note fails for another reason than "missing"', async () => {
    const { d, saveFile, fetchFileContent } = deps()
    fetchFileContent.mockRejectedValueOnce({ code: 'INTERNAL_ERROR' })
    expect(await runNewRequest(req(), d)).toEqual({ ok: false, failure: 'failed' })
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('refuses an unknown vault; without vault parameter it uses the open vault', async () => {
    const { d, files } = deps()
    expect(await runNewRequest(req({ vault: 'gibt-es-nicht' }), d)).toEqual({ ok: false, failure: 'vault-not-found' })
    expect(await runNewRequest(req({ vault: null, mode: 'create' }), d)).toMatchObject({ ok: true, vaultId: 'v2' })
    expect(files.has('n.md')).toBe(true)
  })

  it('uses the clipboard instead of content; a failing clipboard writes nothing', async () => {
    const ok = deps({ clipboard: 'aus Clipboard' })
    await runNewRequest(req({ mode: 'create', clipboard: true, content: 'ignoriert' }), ok.d)
    expect(ok.files.get('n.md')).toBe('aus Clipboard')
    const bad = deps({ clipboard: new Error('denied') })
    expect(await runNewRequest(req({ mode: 'create', clipboard: true }), bad.d)).toEqual({ ok: false, failure: 'clipboard' })
    expect(bad.saveFile).not.toHaveBeenCalled()
  })

  it('refuses to edit a binary or truncated file', async () => {
    const { d, saveFile, fetchFileContent } = deps()
    fetchFileContent.mockResolvedValueOnce({ content: '', isBinary: true, isTruncated: false } as never)
    expect(await runNewRequest(req(), d)).toEqual({ ok: false, failure: 'failed' })
    expect(saveFile).not.toHaveBeenCalled()
  })
})

describe('review findings (PR #546)', () => {
  it('refuses a "%" in the path, so the dialog cannot show another path than the server writes', () => {
    for (const file of ['a%2Fb', 'a%252F..%252Fb', '%2egit/x', '100% done']) {
      expect(parseNewRequest({ file })).toBeNull()
    }
    expect(parseNewRequest({ name: 'a%2Fb' })).toBeNull()
  })

  it('uses the same .git rule as the server (blanks, dots, stream suffix, short name)', () => {
    for (const file of ['.git /x', '.git./x', 'a/.GIT /x', '.git::$INDEX_ALLOCATION/x', 'git~1/x', 'a/GIT~1/b']) {
      expect(parseNewRequest({ file }), file).toBeNull()
    }
    expect(parseNewRequest({ file: '.github/x' })).not.toBeNull()
    expect(parseNewRequest({ file: 'my.git/x' })).not.toBeNull()
  })

  it('finds a heading in linear time on a long run of blanks', () => {
    const note = `# a${' '.repeat(80_000)}b\n## Tasks\nx\n`
    const started = Date.now()
    expect(insertIntoNote(note, 'n', 'append', 'Tasks', 'newline')).toBe(`# a${' '.repeat(80_000)}b\n## Tasks\nx\nn\n`)
    expect(insertIntoNote(`## Tasks${' '.repeat(80_000)}\nx\n`, 'n', 'append', 'Tasks', 'newline')).not.toBeNull()
    expect(insertIntoNote(`## Tasks ${' '.repeat(80_000)}#\nx\n`, 'n', 'append', 'Tasks', 'newline')).not.toBeNull()
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('ignores headings inside HTML comments', () => {
    const text = '## A\n<!--\n## Tasks\n-->\n## Tasks\nx\n'
    expect(insertIntoNote(text, 'n', 'append', 'Tasks', 'newline')).toBe('## A\n<!--\n## Tasks\n-->\n## Tasks\nx\nn\n')
    expect(insertIntoNote('<!--\n## Tasks\n-->\n', 'n', 'append', 'Tasks', 'auto')).toBeNull()
    expect(insertIntoNote('<!-- one line -->\n## Tasks\nx\n', 'n', 'append', 'Tasks', 'newline')).toBe('<!-- one line -->\n## Tasks\nx\nn\n')
    expect(insertIntoNote('<!-- a -->\n<!--\n## T\n--> <!-- b -->\n## T\n', 'n', 'append', 'T', 'newline')).toBe('<!-- a -->\n<!--\n## T\n--> <!-- b -->\n## T\nn')
  })

  it('describes the real size and a longer preview of the text', () => {
    const t = ((key: string, vars?: Record<string, string>) => `${key}(${vars ? Object.values(vars).join(',') : ''})`) as never
    const long = describeNewRequest(req({ content: 'a'.repeat(4000) }), t)
    expect(long).toContain('newSize(4000)')
    expect(long).toContain('newMore(3000)')
    expect(long).toContain('a'.repeat(1000))
    expect(long).not.toContain('a'.repeat(1001))
    const short = describeNewRequest(req({ content: 'abc' }), t)
    expect(short).toContain('newSize(3)')
    expect(short).not.toContain('newMore')
    expect(describeNewRequest(req({ clipboard: true }), t)).toContain('newSizeUnknown()')
  })
})
