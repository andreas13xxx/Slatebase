import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonFileStore, KeyedJsonFileStore } from './json-file-store.js'

// Lets a test make readFile fail for one path with a given error code
// (EACCES, EIO) — chmod does not stop root, and EIO cannot be made on demand.
const failure = vi.hoisted(() => ({ path: '', code: '' }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  const readFile = (async (...args: Parameters<typeof actual.readFile>) => {
    if (failure.code !== '' && args[0] === failure.path) {
      throw Object.assign(new Error(`${failure.code}: injected`), { code: failure.code })
    }
    return actual.readFile(...args)
  }) as typeof actual.readFile
  return { ...actual, readFile, default: { ...actual, readFile } }
})

interface Data { items: string[] }
const EMPTY: Data = { items: [] }
const parse = (raw: unknown): Data | null =>
  typeof raw === 'object' && raw !== null && Array.isArray((raw as Data).items) ? (raw as Data) : null

let dir: string
let file: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'json-file-store-'))
  file = path.join(dir, 'data.json')
  failure.path = file
  failure.code = ''
})

afterEach(async () => {
  failure.code = ''
  await fs.rm(dir, { recursive: true, force: true })
})

const onDisk = async (): Promise<unknown> => JSON.parse(await fs.readFile(file, 'utf-8'))
const backups = async (): Promise<string[]> => (await fs.readdir(dir)).filter((name) => name.startsWith('data.json.corrupt-'))

describe('JsonFileStore', () => {
  it('treats a missing file as the default value', async () => {
    const store = new JsonFileStore(file, EMPTY, parse)
    expect(await store.read()).toEqual(EMPTY)
    expect(await store.mutate((d) => ({ items: [...d.items, 'a'] }))).toEqual({ items: ['a'] })
    expect(await onDisk()).toEqual({ items: ['a'] })
    expect(await backups()).toEqual([])
  })

  it.each(['EACCES', 'EIO'])('mutate refuses to overwrite a file it cannot read (%s)', async (code) => {
    await fs.writeFile(file, JSON.stringify({ items: ['keep'] }))
    const store = new JsonFileStore(file, EMPTY, parse)
    failure.code = code
    const fn = vi.fn((d: Data) => ({ items: [...d.items, 'new'] }))

    await expect(store.mutate(fn)).rejects.toMatchObject({ name: 'JsonFileReadError' })
    expect(fn).not.toHaveBeenCalled()
    failure.code = ''
    expect(await onDisk()).toEqual({ items: ['keep'] })
  })

  it('write refuses after a failed read until a read succeeds again', async () => {
    await fs.writeFile(file, JSON.stringify({ items: ['keep'] }))
    const store = new JsonFileStore(file, EMPTY, parse)
    failure.code = 'EACCES'
    const seen = await store.read()
    expect(seen).toEqual(EMPTY)
    failure.code = ''

    // `seen` is the default, not the file: writing it back would lose 'keep'.
    await expect(store.write({ items: [...seen.items, 'new'] })).rejects.toMatchObject({ name: 'JsonFileReadError' })
    expect(await onDisk()).toEqual({ items: ['keep'] })

    const fresh = await store.read()
    await store.write({ items: [...fresh.items, 'new'] })
    expect(await onDisk()).toEqual({ items: ['keep', 'new'] })
  })

  it('backs up a file that is not JSON before mutate overwrites it', async () => {
    await fs.writeFile(file, '{ "items": ["keep"')
    const errors: unknown[] = []
    const store = new JsonFileStore(file, EMPTY, parse, (e) => errors.push(e))
    expect(await store.read()).toEqual(EMPTY)
    expect(errors).toHaveLength(1)

    await store.mutate((d) => ({ items: [...d.items, 'new'] }))
    expect(await onDisk()).toEqual({ items: ['new'] })
    const [backup, ...more] = await backups()
    expect(more).toEqual([])
    expect(await fs.readFile(path.join(dir, backup ?? ''), 'utf-8')).toBe('{ "items": ["keep"')
  })

  it('backs up a file the parser rejects before write overwrites it', async () => {
    await fs.writeFile(file, '{"items":"not-a-list"}')
    const store = new JsonFileStore(file, EMPTY, parse)
    await store.write({ items: ['new'] })
    expect(await onDisk()).toEqual({ items: ['new'] })
    expect(await backups()).toHaveLength(1)
  })

  it('works normally again once the file can be read', async () => {
    await fs.writeFile(file, JSON.stringify({ items: ['keep'] }))
    const store = new JsonFileStore(file, EMPTY, parse)
    failure.code = 'EIO'
    await expect(store.mutate((d) => d)).rejects.toThrow()
    failure.code = ''

    await store.mutate((d) => ({ items: [...d.items, 'new'] }))
    expect(await onDisk()).toEqual({ items: ['keep', 'new'] })
    await store.write({ items: ['replaced'] })
    expect(await onDisk()).toEqual({ items: ['replaced'] })
    expect(await backups()).toEqual([])
  })
})

describe('KeyedJsonFileStore', () => {
  it('refuses to overwrite an unreadable key and leaves other keys alone', async () => {
    const other = path.join(dir, 'other.json')
    await fs.writeFile(file, JSON.stringify({ items: ['keep'] }))
    const store = new KeyedJsonFileStore((key) => path.join(dir, `${key}.json`), EMPTY, parse)
    failure.code = 'EACCES'

    await expect(store.mutate('data', (d) => ({ items: [...d.items, 'new'] }))).rejects.toMatchObject({ name: 'JsonFileReadError' })
    await store.mutate('other', (d) => ({ items: [...d.items, 'x'] }))
    failure.code = ''
    expect(await onDisk()).toEqual({ items: ['keep'] })
    expect(JSON.parse(await fs.readFile(other, 'utf-8'))).toEqual({ items: ['x'] })
  })
})

describe('KeyedJsonFileStore.inspect', () => {
  const store = () => new KeyedJsonFileStore((key) => path.join(dir, `${key}.json`), EMPTY, parse)

  it('tells a missing file from data, a corrupt file and a rejected shape', async () => {
    expect(await store().inspect('data')).toEqual({ status: 'missing' })
    await fs.writeFile(file, JSON.stringify({ items: ['a'] }))
    expect(await store().inspect('data')).toEqual({ status: 'ok', value: { items: ['a'] } })
    await fs.writeFile(file, '{broken')
    expect(await store().inspect('data')).toMatchObject({ status: 'corrupt', error: expect.any(SyntaxError) })
    await fs.writeFile(file, '{"other":1}')
    expect(await store().inspect('data')).toEqual({ status: 'corrupt' })
  })

  it('reports an I/O error as unreadable, never as missing, and does not touch the file', async () => {
    await fs.writeFile(file, JSON.stringify({ items: ['keep'] }))
    failure.code = 'EACCES'
    expect(await store().inspect('data')).toMatchObject({ status: 'unreadable' })
    failure.code = ''
    expect(await onDisk()).toEqual({ items: ['keep'] })
  })
})
