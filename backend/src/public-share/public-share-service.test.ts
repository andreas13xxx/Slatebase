import { describe, expect, it } from 'vitest'
import {
  PublicShareConflictError,
  PublicShareNotFoundError,
  PublicSharePasswordRequiredError,
  PublicShareValidationError,
} from './errors.js'
import { createCreatorAuthorizer, createPublicShareService, hashToken } from './public-share-service.js'
import { createMockStore, createMockVaultAccess } from './test-helpers.js'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

function setup(files: Record<string, string | Buffer> = { 'Note.md': '---\nsecret: 1\n---\n# Hi\n![[pic.png]]', 'pic.png': PNG },
  isCreatorAuthorized?: (vaultId: string, userId: string) => Promise<boolean>,
) {
  const clock = { time: new Date('2026-10-23T12:00:00.000Z') }
  const vault = createMockVaultAccess(files)
  const store = createMockStore()
  let counter = 0
  const service = createPublicShareService({
    store,
    vault,
    now: () => clock.time,
    generateToken: () => `token-${++counter}-abcd`,
    ...(isCreatorAuthorized === undefined ? {} : { isCreatorAuthorized }),
  })
  return { service, store, vault, clock, files }
}

const input = { vaultId: 'v1', filePath: 'Note.md', createdBy: 'u1' }

describe('create', () => {
  it('returns the plaintext token once and stores only its hash', async () => {
    const { service, store } = setup()
    const { share, token } = await service.create(input)
    expect(token).toBe('token-1-abcd')
    expect(share.tokenHash).toBe(hashToken(token))
    expect(share.tokenHint).toBe('abcd')
    expect(JSON.stringify(store.shares)).not.toContain(token)
  })

  it('generates tokens with at least 128 bits by default', async () => {
    const vault = createMockVaultAccess({ 'Note.md': 'x' })
    const service = createPublicShareService({ store: createMockStore(), vault })
    const { token } = await service.create(input)
    expect(Buffer.from(token, 'base64url').length).toBeGreaterThanOrEqual(16)
  })

  it('allows only one live link per note', async () => {
    const { service } = setup()
    await service.create(input)
    await expect(service.create(input)).rejects.toBeInstanceOf(PublicShareConflictError)
  })

  it('allows a new link after the old one expired or was revoked', async () => {
    const { service, clock } = setup()
    const first = await service.create({ ...input, expiresAt: '2026-10-24T00:00:00.000Z' })
    clock.time = new Date('2026-10-25T00:00:00.000Z')
    await expect(service.create(input)).resolves.toBeDefined()
    expect(await service.revoke(first.share.id)).toBe(false)
  })

  it.each([
    ['../secret.md'],
    ['.obsidian/app.md'],
    ['dir/.hidden/x.md'],
    ['image.png'],
    [''],
    ['a//b.md'],
    ['/abs/../x.md'],
  ])('rejects the path %j', async (filePath) => {
    const { service } = setup()
    await expect(service.create({ ...input, filePath })).rejects.toBeInstanceOf(PublicShareValidationError)
  })

  it('rejects a note that does not exist', async () => {
    const { service } = setup()
    await expect(service.create({ ...input, filePath: 'Missing.md' })).rejects.toBeInstanceOf(PublicShareValidationError)
  })

  it('rejects an expiry in the past or invalid', async () => {
    const { service } = setup()
    await expect(service.create({ ...input, expiresAt: '2026-10-01T00:00:00.000Z' })).rejects.toBeInstanceOf(PublicShareValidationError)
    await expect(service.create({ ...input, expiresAt: 'tomorrow' })).rejects.toBeInstanceOf(PublicShareValidationError)
  })

  it('rejects a too short password and stores only a hash', async () => {
    const { service, store } = setup()
    await expect(service.create({ ...input, password: 'short' })).rejects.toBeInstanceOf(PublicShareValidationError)
    await service.create({ ...input, password: 'long-enough-password' })
    expect(store.shares[0]!.passwordHash).toBeDefined()
    expect(JSON.stringify(store.shares)).not.toContain('long-enough-password')
  })
})

describe('summaries', () => {
  it('never expose hashes', async () => {
    const { service } = setup()
    await service.create({ ...input, password: 'long-enough-password' })
    const [summary] = await service.listForVault('v1')
    expect(summary).toMatchObject({ vaultId: 'v1', filePath: 'Note.md', passwordProtected: true })
    expect(summary).not.toHaveProperty('tokenHash')
    expect(summary).not.toHaveProperty('passwordHash')
    expect(await service.listForUser('u1')).toHaveLength(1)
    expect(await service.listForUser('other')).toHaveLength(0)
    expect(await service.listForVault('other')).toHaveLength(0)
  })
})

describe('getNote', () => {
  it('returns the live note without frontmatter and its embeds', async () => {
    const { service } = setup()
    const { token } = await service.create(input)
    const view = await service.getNote(token)
    expect(view.title).toBe('Note')
    expect(view.markdown).toBe('# Hi\n![[pic.png]]')
    expect(view.embeds['pic.png']).toEqual({ kind: 'asset', contentType: 'image/png' })
    expect(JSON.stringify(view)).not.toContain('secret')
  })

  it('shows changes made after sharing (live state)', async () => {
    const { service, files } = setup()
    const { token } = await service.create(input)
    files['Note.md'] = 'new text'
    expect((await service.getNote(token)).markdown).toBe('new text')
  })

  it('treats unknown, expired and revoked tokens alike', async () => {
    const { service, clock } = setup()
    const { share, token } = await service.create({ ...input, expiresAt: '2026-10-24T00:00:00.000Z' })
    await expect(service.getNote('nope')).rejects.toBeInstanceOf(PublicShareNotFoundError)
    clock.time = new Date('2026-10-25T00:00:00.000Z')
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    clock.time = new Date('2026-10-23T12:00:00.000Z')
    await service.revoke(share.id)
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('returns not found when the note is gone', async () => {
    const { service, files } = setup()
    const { token } = await service.create(input)
    delete files['Note.md']
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('requires the password and accepts it, or an earlier unlock', async () => {
    const { service } = setup()
    const { token } = await service.create({ ...input, password: 'long-enough-password' })
    expect(await service.requiresPassword(token)).toBe(true)
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicSharePasswordRequiredError)
    await expect(service.getNote(token, { password: 'wrong-password-1' })).rejects.toBeInstanceOf(PublicSharePasswordRequiredError)
    await expect(service.getNote(token, { password: 'long-enough-password' })).resolves.toBeDefined()
    await expect(service.getNote(token, { unlocked: true })).resolves.toBeDefined()
  })

  it('does not reveal a password requirement for unknown tokens', async () => {
    const { service } = setup()
    expect(await service.requiresPassword('nope')).toBe(false)
    expect(await service.verifyPassword('nope', 'whatever-password')).toBe(false)
  })

  it('starts a new unlock version whenever the password changes', async () => {
    const { service, store } = setup()
    const { share, token } = await service.create({ ...input, password: 'long-enough-password' })
    const first = await service.unlockVersion(token)
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(await service.unlockVersion(token)).toBe(first)

    await service.update(share.id, { expiresAt: '2999-01-01T00:00:00.000Z' })
    expect(await service.unlockVersion(token)).toBe(first)

    await service.update(share.id, { password: 'another-long-password' })
    const second = await service.unlockVersion(token)
    expect(second).not.toBe(first)

    await service.update(share.id, { password: null })
    expect(await service.unlockVersion(token)).toBeNull()
    expect(store.shares[0]).not.toHaveProperty('unlockVersion')
    expect(await service.unlockVersion('nope')).toBeNull()
  })

  it('never exposes the unlock version or hashes in summaries', async () => {
    const { service } = setup()
    await service.create({ ...input, password: 'long-enough-password' })
    expect(JSON.stringify(await service.listForVault('v1'))).not.toMatch(/unlockVersion|Hash/)
  })

  it('falls back to the link ID for records without an unlock version', async () => {
    const { service, store } = setup()
    const { share, token } = await service.create({ ...input, password: 'long-enough-password' })
    delete store.shares[0]!.unlockVersion
    expect(await service.unlockVersion(token)).toBe(share.id)
  })

  it('verifies passwords', async () => {
    const { service } = setup()
    const { token } = await service.create({ ...input, password: 'long-enough-password' })
    expect(await service.verifyPassword(token, 'long-enough-password')).toBe(true)
    expect(await service.verifyPassword(token, 'wrong-password-1')).toBe(false)
  })

  it('reports a failed last-access write instead of dropping it, and still serves the note', async () => {
    const errors: unknown[] = []
    const store = createMockStore()
    const service = createPublicShareService({
      store,
      vault: createMockVaultAccess({ 'Note.md': '# Hi' }),
      generateToken: () => 'token-1-abcd',
      onTouchError: (error) => { errors.push(error) },
    })
    const { token } = await service.create(input)
    // From now on every write fails, as with a store on a locked file.
    store.mutate = async () => { throw new Error('EPERM') }
    await expect(service.getNote(token)).resolves.toBeDefined()
    await new Promise((r) => setTimeout(r, 0))
    expect(errors).toHaveLength(1)
    expect((errors[0] as Error).message).toBe('EPERM')
  })

  it('records the last access, at most once per minute', async () => {
    const { service, store, clock } = setup()
    const { token } = await service.create(input)
    await service.getNote(token)
    await new Promise((r) => setTimeout(r, 0))
    const first = store.shares[0]!.lastAccessAt
    expect(first).toBe('2026-10-23T12:00:00.000Z')
    clock.time = new Date('2026-10-23T12:00:30.000Z')
    await service.getNote(token)
    await new Promise((r) => setTimeout(r, 0))
    expect(store.shares[0]!.lastAccessAt).toBe(first)
  })
})

describe('getAsset', () => {
  it('serves an embedded asset by its reference', async () => {
    const { service } = setup()
    const { token } = await service.create(input)
    const asset = await service.getAsset(token, 'pic.png')
    expect(asset.contentType).toBe('image/png')
    expect(asset.size).toBe(PNG.length)
    const chunks: Buffer[] = []
    for await (const chunk of asset.stream()) chunks.push(Buffer.from(chunk))
    expect(Buffer.concat(chunks)).toEqual(PNG)
  })

  it('serves assets embedded by embedded notes', async () => {
    const { service } = setup({ 'Note.md': '![[Inner]]', 'Inner.md': '![[deep.png]]', 'deep.png': PNG })
    const { token } = await service.create(input)
    await expect(service.getAsset(token, 'deep.png')).resolves.toBeDefined()
  })

  it('refuses anything the note does not embed', async () => {
    const { service } = setup({ 'Note.md': '![[pic.png]]', 'pic.png': PNG, 'other.png': PNG, '.slatebase/x.png': PNG, 'Secret.md': 'secret' })
    const { token } = await service.create(input)
    for (const ref of ['other.png', '../other.png', '.slatebase/x.png', 'Secret.md', '__proto__', 'constructor', '']) {
      await expect(service.getAsset(token, ref)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    }
  })

  it('refuses a note embed as an asset', async () => {
    const { service } = setup({ 'Note.md': '![[Inner]]', 'Inner.md': 'x' })
    const { token } = await service.create(input)
    await expect(service.getAsset(token, 'Inner')).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('enforces expiry and password like the note itself', async () => {
    const { service } = setup()
    const { token } = await service.create({ ...input, password: 'long-enough-password' })
    await expect(service.getAsset(token, 'pic.png')).rejects.toBeInstanceOf(PublicSharePasswordRequiredError)
    await expect(service.getAsset('nope', 'pic.png')).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })
})

describe('update and revoke', () => {
  it('sets, changes and removes expiry and password', async () => {
    const { service, store } = setup()
    const { share } = await service.create(input)
    let summary = await service.update(share.id, { expiresAt: '2026-11-01T00:00:00.000Z', password: 'long-enough-password' })
    expect(summary.passwordProtected).toBe(true)
    expect(summary.expiresAt).toBe('2026-11-01T00:00:00.000Z')

    summary = await service.update(share.id, {})
    expect(summary.passwordProtected).toBe(true)
    expect(summary.expiresAt).toBe('2026-11-01T00:00:00.000Z')

    summary = await service.update(share.id, { expiresAt: null, password: null })
    expect(summary.passwordProtected).toBe(false)
    expect(summary.expiresAt).toBeUndefined()
    expect(store.shares[0]).not.toHaveProperty('passwordHash')
  })

  it('throws for an unknown ID', async () => {
    const { service } = setup()
    await expect(service.update('nope', {})).rejects.toBeInstanceOf(PublicShareNotFoundError)
    expect(await service.revoke('nope')).toBe(false)
  })

  it('takes effect immediately on revoke', async () => {
    const { service } = setup()
    const { share, token } = await service.create(input)
    expect(await service.revoke(share.id)).toBe(true)
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })
})

describe('previewEmbeds', () => {
  it('lists what a link would include, without creating one', async () => {
    const { service, store } = setup({ 'Note.md': '![[Inner]] ![[pic.png]] ![[Gone]]', 'Inner.md': 'x', 'pic.png': PNG })
    const preview = await service.previewEmbeds('v1', 'Note.md')
    expect(preview).toEqual([
      { ref: 'Inner', kind: 'note' },
      { ref: 'pic.png', kind: 'asset' },
      { ref: 'Gone', kind: 'unavailable' },
    ])
    expect(store.shares).toHaveLength(0)
  })

  it('rejects hidden and unknown notes', async () => {
    const { service } = setup()
    await expect(service.previewEmbeds('v1', '.obsidian/x.md')).rejects.toBeInstanceOf(PublicShareValidationError)
    await expect(service.previewEmbeds('v1', 'Missing.md')).rejects.toBeInstanceOf(PublicShareValidationError)
  })
})

describe('vault hooks', () => {
  async function shared(paths: string[]) {
    const files: Record<string, string> = {}
    for (const p of paths) files[p] = 'x'
    const { service, store } = setup(files)
    for (const p of paths) await service.create({ ...input, filePath: p })
    return { service, store }
  }

  it('follows a renamed file', async () => {
    const { service, store } = await shared(['A.md'])
    await service.onFileRenamed('v1', 'A.md', 'B.md')
    expect(store.shares[0]!.filePath).toBe('B.md')
  })

  it('follows a moved folder by prefix and leaves similar names alone', async () => {
    const { service, store } = await shared(['dir/A.md', 'dir2/B.md', 'dir/sub/C.md'])
    await service.onFileRenamed('v1', 'dir', 'moved/dir')
    expect(store.shares.map((s) => s.filePath).sort()).toEqual(['dir2/B.md', 'moved/dir/A.md', 'moved/dir/sub/C.md'])
  })

  it('ignores other vaults', async () => {
    const { service, store } = await shared(['A.md'])
    await service.onFileRenamed('other', 'A.md', 'B.md')
    await service.onFileDeleted('other', 'A.md')
    expect(store.shares.map((s) => s.filePath)).toEqual(['A.md'])
  })

  it('removes links of a deleted file or folder', async () => {
    const { service, store } = await shared(['dir/A.md', 'dir2/B.md', 'C.md'])
    await service.onFileDeleted('v1', 'dir')
    expect(store.shares.map((s) => s.filePath).sort()).toEqual(['C.md', 'dir2/B.md'])
    await service.onFileDeleted('v1', 'C.md')
    expect(store.shares.map((s) => s.filePath)).toEqual(['dir2/B.md'])
  })

  it('keeps the token valid after a rename', async () => {
    const { service, files } = setup({ 'A.md': 'one' })
    const { token } = await service.create({ ...input, filePath: 'A.md' })
    files['B.md'] = files['A.md']!
    delete files['A.md']
    await service.onFileRenamed('v1', 'A.md', 'B.md')
    expect((await service.getNote(token)).title).toBe('B')
  })

  it('ends a link whose note is moved to a place that could not be shared directly', async () => {
    const { service, store } = await shared(['A.md', 'B.md', 'dir/C.md'])
    await service.onFileRenamed('v1', 'A.md', '.hidden/A.md')
    await service.onFileRenamed('v1', 'B.md', 'B.txt')
    await service.onFileRenamed('v1', 'dir', '.obsidian')
    expect(store.shares).toHaveLength(0)
  })

  it('never leaves two links on one path: the link of a replaced file ends', async () => {
    const { service, store } = await shared(['A.md', 'B.md'])
    const movedId = store.shares.find((s) => s.filePath === 'A.md')!.id
    await service.onFileRenamed('v1', 'A.md', 'B.md')
    expect(store.shares.map((s) => [s.id, s.filePath])).toEqual([[movedId, 'B.md']])
  })
})

describe('regenerate', () => {
  it('replaces the token but keeps password, expiry and creator', async () => {
    const { service, store } = setup()
    const { share, token } = await service.create({ ...input, password: 'long-enough-password', expiresAt: '2999-01-01T00:00:00.000Z' })
    const renewed = await service.regenerate(share.id)

    expect(renewed.token).not.toBe(token)
    expect(renewed.share).toMatchObject({ id: share.id, createdBy: 'u1', expiresAt: '2999-01-01T00:00:00.000Z' })
    expect(store.shares).toHaveLength(1)
    await expect(service.getNote(token, { unlocked: true })).rejects.toBeInstanceOf(PublicShareNotFoundError)
    await expect(service.getNote(renewed.token)).rejects.toBeInstanceOf(PublicSharePasswordRequiredError)
    await expect(service.getNote(renewed.token, { password: 'long-enough-password' })).resolves.toBeDefined()
  })

  it('throws for an unknown ID', async () => {
    const { service } = setup()
    await expect(service.regenerate('nope')).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })
})

describe('assets', () => {
  it('serves a media embed that carries a viewer fragment', async () => {
    const { service } = setup({ 'Note.md': '![[doc.pdf#page=3]]', 'doc.pdf': PNG })
    const { token } = await service.create(input)
    expect((await service.getNote(token)).embeds['doc.pdf']).toEqual({ kind: 'asset', contentType: 'application/pdf' })
    await expect(service.getAsset(token, 'doc.pdf')).resolves.toMatchObject({ contentType: 'application/pdf' })
  })

  it('resolves the embeds once for a page view and its asset requests', async () => {
    const { service, vault } = setup({ 'Note.md': '![[a.png]] ![[b.png]] ![[Inner]]', 'a.png': PNG, 'b.png': PNG, 'Inner.md': 'x' })
    const { token } = await service.create(input)
    await service.getNote(token)
    const readsAfterView = vault.reads.length
    for (const ref of ['a.png', 'b.png', 'a.png', 'b.png']) await service.getAsset(token, ref)
    expect(vault.reads.length).toBe(readsAfterView)
  })

  it('drops cached embeds when the link is revoked or its note changes place', async () => {
    const { service } = setup({ 'Note.md': '![[a.png]]', 'a.png': PNG })
    const { share, token } = await service.create(input)
    await service.getNote(token)
    await service.revoke(share.id)
    await expect(service.getAsset(token, 'a.png')).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('re-reads after the cache has expired', async () => {
    const { service, vault, clock } = setup({ 'Note.md': '![[a.png]]', 'a.png': PNG })
    const { token } = await service.create(input)
    await service.getNote(token)
    const readsAfterView = vault.reads.length
    clock.time = new Date(clock.time.getTime() + 11_000)
    await service.getAsset(token, 'a.png')
    expect(vault.reads.length).toBeGreaterThan(readsAfterView)
  })
})

describe('hook paths as the client sent them (M1)', () => {
  async function sharedNotes(paths: string[]) {
    const ctx = setup(Object.fromEntries(paths.map((p) => [p, 'x'])))
    for (const filePath of paths) await ctx.service.create({ ...input, filePath })
    return ctx
  }

  it.each(['./A.md', 'x/../A.md', 'A.md/', '\\A.md', '/A.md', 'dir//..//A.md'])('delete of %s ends the link', async (raw) => {
    const { service, store } = await sharedNotes(['A.md', 'B.md'])
    await service.onFileDeleted('v1', raw)
    expect(store.shares.map((s) => s.filePath)).toEqual(['B.md'])
  })

  it.each(['dir/', './dir', 'dir//', 'x/../dir/'])('delete of the folder %s ends the links below it', async (raw) => {
    const { service, store } = await sharedNotes(['dir/A.md', 'dir/sub/B.md', 'dir2/C.md'])
    await service.onFileDeleted('v1', raw)
    expect(store.shares.map((s) => s.filePath)).toEqual(['dir2/C.md'])
  })

  it('delete in another letter case ends the link (case-insensitive file systems)', async () => {
    const { service, store } = await sharedNotes(['Dir/A.md'])
    await service.onFileDeleted('v1', 'dir/a.md')
    expect(store.shares).toHaveLength(0)
  })

  it('a path leaving the vault removes nothing', async () => {
    const { service, store } = await sharedNotes(['A.md'])
    await service.onFileDeleted('v1', '../A.md')
    await service.onFileDeleted('v1', '')
    expect(store.shares).toHaveLength(1)
  })

  it('follows a move given with ./ and a trailing slash, files and folders', async () => {
    const { service, store } = await sharedNotes(['A.md', 'dir/B.md'])
    await service.onFileRenamed('v1', './A.md', './C.md')
    await service.onFileRenamed('v1', 'dir/', 'moved//dir/')
    expect(store.shares.map((s) => s.filePath).sort()).toEqual(['C.md', 'moved/dir/B.md'])
  })

  it('ends (does not move) a link whose path only matches in another letter case', async () => {
    const { service, store } = await sharedNotes(['Note.md'])
    await service.onFileRenamed('v1', 'note.md', 'Other.md')
    expect(store.shares).toHaveLength(0)
  })

  it('a later note at the deleted path is not public', async () => {
    const { service, files } = setup({ 'Secret.md': 'old' })
    const { token } = await service.create({ ...input, filePath: 'Secret.md' })
    await service.onFileDeleted('v1', './Secret.md')
    files['Secret.md'] = 'new'
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('refuses a second link on the same note in another letter case', async () => {
    const { service } = setup({ 'Note.md': 'x', 'note.md': 'y' })
    await service.create(input)
    await expect(service.create({ ...input, filePath: 'note.md' })).rejects.toBeInstanceOf(PublicShareConflictError)
  })
})

describe('creator and vault (M2)', () => {
  it('serves the note only while the creator may still publish', async () => {
    let allowed = true
    const { service } = setup(undefined, async () => allowed)
    const { token } = await service.create(input)
    await expect(service.getNote(token)).resolves.toBeDefined()
    await expect(service.getAsset(token, 'pic.png')).resolves.toBeDefined()
    allowed = false
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    await expect(service.getAsset(token, 'pic.png')).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('fails closed when the check itself throws', async () => {
    const { service } = setup(undefined, async () => {
      throw new Error('boom')
    })
    const { token } = await service.create(input)
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('passes the link vault and creator to the check', async () => {
    const calls: Array<[string, string]> = []
    const { service } = setup(undefined, async (v, u) => {
      calls.push([v, u])
      return true
    })
    const { token } = await service.create(input)
    await service.getNote(token)
    expect(calls).toEqual([['v1', 'u1']])
  })

  it('gates unlockVersion and verifyPassword like content reads (B5)', async () => {
    let allowed = true
    const { service } = setup(undefined, async () => allowed)
    const { token } = await service.create({ ...input, password: 'long-enough-password' })
    expect(await service.unlockVersion(token)).not.toBeNull()
    expect(await service.verifyPassword(token, 'long-enough-password')).toBe(true)
    allowed = false
    expect(await service.unlockVersion(token)).toBeNull()
    expect(await service.verifyPassword(token, 'long-enough-password')).toBe(false)
  })

  it('removes all links of a deleted vault and keeps other vaults', async () => {
    const { service, store } = setup({ 'A.md': 'x', 'B.md': 'y' })
    await service.create({ ...input, filePath: 'A.md' })
    await service.create({ ...input, vaultId: 'v2', filePath: 'B.md' })
    await service.onVaultDeleted('v1')
    expect(store.shares.map((s) => s.vaultId)).toEqual(['v2'])
  })
})

describe('createCreatorAuthorizer (B1)', () => {
  const deps = (over: { exists?: boolean | Error; write?: boolean | Error } = {}) => ({
    userExists: async () => {
      if (over.exists instanceof Error) throw over.exists
      return over.exists ?? true
    },
    checkWriteAccess: async () => {
      if (over.write instanceof Error) throw over.write
      if (over.write === false) throw new Error('forbidden')
    },
  })

  it('allows an existing creator with write access', async () => {
    expect(await createCreatorAuthorizer(deps())('v1', 'u1')).toBe(true)
  })

  it('refuses a deleted creator even if a vault share still grants write access', async () => {
    expect(await createCreatorAuthorizer(deps({ exists: false }))('v1', 'u1')).toBe(false)
  })

  it('refuses without write access and fails closed on errors', async () => {
    expect(await createCreatorAuthorizer(deps({ write: false }))('v1', 'u1')).toBe(false)
    expect(await createCreatorAuthorizer(deps({ exists: new Error('io') }))('v1', 'u1')).toBe(false)
  })

  it('passes vault and user through', async () => {
    const calls: string[] = []
    const authorize = createCreatorAuthorizer({
      userExists: async (u) => (calls.push(`user:${u}`), true),
      checkWriteAccess: async (v, u) => void calls.push(`write:${v}:${u}`),
    })
    await authorize('v1', 'u1')
    expect(calls).toEqual(['user:u1', 'write:v1:u1'])
  })
})

describe('user deletion', () => {
  it('removes every link the deleted user created, in all vaults, and keeps the others', async () => {
    const { service, store } = setup({ 'A.md': 'x', 'B.md': 'y', 'C.md': 'z' })
    const own = await service.create({ ...input, filePath: 'A.md' })
    await service.create({ ...input, vaultId: 'v2', filePath: 'B.md' })
    await service.create({ ...input, filePath: 'C.md', createdBy: 'u2' })
    await service.onUserDeleted('u1')
    expect(store.shares.map((s) => [s.filePath, s.createdBy])).toEqual([['C.md', 'u2']])
    await expect(service.getNote(own.token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })
})

describe('Unicode normalization (NFC/NFD)', () => {
  const NFC = 'café.md'
  const NFD = 'café.md'

  it('drops a link when the note is deleted under the other normalization form', async () => {
    for (const [stored, sent] of [[NFC, NFD], [NFD, NFC]] as const) {
      const { service, store } = setup({ [stored]: 'x' })
      await service.create({ ...input, filePath: stored })
      await service.onFileDeleted('v1', sent)
      expect(store.shares).toEqual([])
    }
  })

  it('drops a link below a folder deleted under the other form', async () => {
    const { service, store } = setup({ [`Café/a.md`]: 'x' })
    await service.create({ ...input, filePath: 'Café/a.md' })
    await service.onFileDeleted('v1', 'Café')
    expect(store.shares).toEqual([])
  })

  it('ends a link (does not move it) when the rename source arrives in the other form', async () => {
    const { service, store } = setup({ [NFC]: 'x' })
    const { token } = await service.create({ ...input, filePath: NFC })
    await service.onFileRenamed('v1', NFD, 'moved.md')
    expect(store.shares).toEqual([])
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('keeps the stored spelling byte-exact (the server reads that path)', async () => {
    const { service, store } = setup({ [NFD]: 'x' })
    await service.create({ ...input, filePath: NFD })
    expect(store.shares[0]?.filePath).toBe(NFD)
  })

  it('treats both forms as one note for the one-link-per-note rule', async () => {
    const { service } = setup({ [NFC]: 'x', [NFD]: 'y' })
    await service.create({ ...input, filePath: NFC })
    await expect(service.create({ ...input, filePath: NFD })).rejects.toBeInstanceOf(PublicShareConflictError)
  })
})

describe('case folding keeps the NFC invariant', () => {
  it('matches a letter whose lower-case form needs recomposition', async () => {
    const { service, store } = setup({ 'İ.md': 'x' })
    await service.create({ ...input, filePath: 'İ.md' })
    await service.onFileDeleted('v1', 'İ.md')
    expect(store.shares).toEqual([])
  })
})

describe('failed cleanup writes (N1)', () => {
  function setupFailing() {
    const base = setup({ 'A.md': 'x', 'B.md': 'y' })
    const failing = { on: false }
    const realMutate = base.store.mutate.bind(base.store)
    base.store.mutate = async (fn) => {
      if (failing.on) {
        fn([...base.store.shares]) // the store reads and applies, then the write fails
        throw new Error('EACCES: write failed')
      }
      return realMutate(fn)
    }
    return { ...base, failing }
  }

  it('blocks a deleted note link in memory when the write fails, and persists the removal on the next write', async () => {
    const { service, store, failing } = setupFailing()
    const { token, share } = await service.create({ ...input, filePath: 'A.md' })
    failing.on = true
    await expect(service.onFileDeleted('v1', 'A.md')).rejects.toThrow('write failed')
    failing.on = false
    // Still on disk, but never served or listed again...
    expect(store.shares.map((s) => s.id)).toEqual([share.id])
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    expect(await service.listForVault('v1')).toEqual([])
    expect(await service.get(share.id)).toBeNull()
    await expect(service.update(share.id, { expiresAt: null })).rejects.toBeInstanceOf(PublicShareNotFoundError)
    // ...a new note at the same path can be shared again, and that write drops the old record.
    const fresh = await service.create({ ...input, filePath: 'A.md' })
    expect(store.shares.map((s) => s.id)).toEqual([fresh.share.id])
  })

  it('blocks the links of a failed rename instead of leaving them at the old path', async () => {
    const { service, failing } = setupFailing()
    const { token } = await service.create({ ...input, filePath: 'A.md' })
    const other = await service.create({ ...input, filePath: 'B.md' })
    failing.on = true
    await expect(service.onFileRenamed('v1', 'A.md', 'C.md')).rejects.toThrow('write failed')
    failing.on = false
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    await expect(service.getNote(other.token)).resolves.toBeDefined()
  })

  it('still blocks when reading fails as well as writing (store applies the callback to an empty list)', async () => {
    const { service, store, failing } = setupFailing()
    const { token } = await service.create({ ...input, filePath: 'A.md' })
    failing.on = true
    store.mutate = async (fn) => {
      fn([]) // a failed read makes the store fall back to an empty list; then the write fails too
      throw new Error('EACCES: write failed')
    }
    await expect(service.onFileDeleted('v1', 'A.md')).rejects.toThrow('write failed')
    await expect(service.getNote(token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })

  it('blocks the links of a deleted vault or user when the write fails', async () => {
    const { service, failing } = setupFailing()
    const a = await service.create({ ...input, filePath: 'A.md' })
    const b = await service.create({ ...input, vaultId: 'v2', filePath: 'B.md', createdBy: 'u2' })
    failing.on = true
    await expect(service.onVaultDeleted('v1')).rejects.toThrow('write failed')
    await expect(service.onUserDeleted('u2')).rejects.toThrow('write failed')
    failing.on = false
    await expect(service.getNote(a.token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
    await expect(service.getNote(b.token)).rejects.toBeInstanceOf(PublicShareNotFoundError)
  })
})
