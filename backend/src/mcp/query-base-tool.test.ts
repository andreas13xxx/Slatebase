// MCP query_base — server-side evaluation of .base files

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { registerToolHandlers } from './tool-handlers.js'
import type { IVaultService, IVaultAccessControl } from '../business/index.js'
import { VaultAccessDeniedError } from '../business/index.js'
import type { ILinkIndex, BaseQueryRow } from '../link-index/index.js'
import type { ILogger } from '../logger/index.js'
import type { McpConfig } from './config.js'

type Handler = (args: Record<string, unknown>) => Promise<CallToolResult>

function createMockLogger(): ILogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as ILogger
}

function createMockServer() {
  const handlers = new Map<string, Handler>()
  return {
    tool: vi.fn((...args: unknown[]) => {
      handlers.set(args[0] as string, args[args.length - 1] as Handler)
    }),
    handlers,
  }
}

function createMockLinkIndex(rows: BaseQueryRow[], ready = true): ILinkIndex {
  return {
    isReady: () => ready,
    queryForBase: vi.fn().mockResolvedValue({ rows, total: rows.length }),
  } as unknown as ILinkIndex
}

const ROWS: BaseQueryRow[] = [
  { path: 'Tasks/a.md', fileName: 'a', folder: 'Tasks', tags: ['urgent'], values: { status: ['open'], price: ['4'] } },
  { path: 'Tasks/b.md', fileName: 'b', folder: 'Tasks', tags: [], values: { status: ['done'], price: ['2'] } },
  { path: 'Tasks/c.md', fileName: 'c', folder: 'Tasks', tags: [], values: { status: ['open'], price: ['1'] } },
]

const BASE = `filters:
  and:
    - 'status == "open"'
formulas:
  double: price * 2
views:
  - type: table
    name: Open
    order:
      - file.name
      - status
      - formula.double
  - type: table
    name: Limited
    limit: 1
    order:
      - file.name
`

let dir: string

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'query-base-'))
})
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true })
})

async function setup(opts: { content?: string; rows?: BaseQueryRow[]; ready?: boolean; denyRead?: boolean } = {}) {
  await fs.writeFile(path.join(dir, 'tasks.base'), opts.content ?? BASE)
  const server = createMockServer()
  const accessControl = {
    checkReadAccess: opts.denyRead
      ? vi.fn().mockRejectedValue(new VaultAccessDeniedError('v1', 'user-1', 'read'))
      : vi.fn().mockResolvedValue(undefined),
  } as unknown as IVaultAccessControl
  const linkIndex = createMockLinkIndex(opts.rows ?? ROWS, opts.ready ?? true)
  registerToolHandlers(server as never, {
    vaultService: { resolveFilePath: (_v: string, p: string) => path.join(dir, p) } as unknown as IVaultService,
    vaultAccessControl: accessControl,
    logger: createMockLogger(),
    mcpConfig: { maxFileSize: 1_000_000 } as McpConfig,
    getUserId: () => 'user-1',
    linkIndexResolver: async () => linkIndex,
  })
  return { call: server.handlers.get('query_base')!, linkIndex, server }
}

function parse(result: CallToolResult): Record<string, unknown> {
  const first = result.content[0]
  return JSON.parse(first && first.type === 'text' ? first.text : '{}') as Record<string, unknown>
}

describe('query_base', () => {
  it('is only registered when a link index resolver is wired', () => {
    const server = createMockServer()
    registerToolHandlers(server as never, {
      vaultService: {} as IVaultService,
      vaultAccessControl: {} as IVaultAccessControl,
      logger: createMockLogger(),
      mcpConfig: { maxFileSize: 1 } as McpConfig,
      getUserId: () => 'u',
    })
    expect(server.handlers.has('query_base')).toBe(false)
  })

  it('applies filters, evaluates formulas and returns the first view by default', async () => {
    const { call, linkIndex } = await setup()
    const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 }))
    expect(out['columns']).toEqual(['file.name', 'status', 'formula.double'])
    expect(out['total']).toBe(2)
    expect(out['rows']).toEqual([
      { path: 'Tasks/a.md', cells: { 'file.name': 'a', status: 'open', 'formula.double': '8' } },
      { path: 'Tasks/c.md', cells: { 'file.name': 'c', status: 'open', 'formula.double': '2' } },
    ])
    expect(out['truncated']).toBe(false)
    // The conservative prefilter (status == "open" → an eq condition) IS sent
    // to the index so the candidate cap bites prefiltered rows; the full
    // expression filter still runs client-side on the returned candidates.
    const spec = vi.mocked(linkIndex.queryForBase).mock.calls[0]![0]
    expect(spec.filters).toEqual({ property: 'status', op: 'eq', value: 'open' })
  })

  it('applies the view limit after filtering; only the tool limit counts as truncation', async () => {
    const { call } = await setup()
    const limited = parse(await call({ vaultId: 'v1', path: 'tasks.base', view: 'Limited', limit: 100 }))
    expect(limited['returned']).toBe(1)
    expect(limited['total']).toBe(1) // what the view shows
    expect(limited['matches']).toBe(2) // matches before the view's own limit
    expect(limited['truncated']).toBe(false)

    const capped = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 1 }))
    expect(capped['returned']).toBe(1)
    expect(capped['total']).toBe(2)
    expect(capped['truncated']).toBe(true)
  })

  it('rejects a directory named *.base', async () => {
    const { call } = await setup()
    await fs.mkdir(path.join(dir, 'folder.base'))
    const result = await call({ vaultId: 'v1', path: 'folder.base', limit: 100 })
    expect(parse(result)['code']).toBe(-32602)
  })

  it('retries a transiently locked file and succeeds', async () => {
    const { call } = await setup()
    const real = fs.readFile.bind(fs)
    const spy = vi.spyOn(fs, 'readFile')
      .mockRejectedValueOnce(Object.assign(new Error('locked'), { code: 'EPERM' }))
      .mockImplementation(real as never)
    const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 }))
    expect(out['total']).toBe(2)
    expect(spy).toHaveBeenCalledTimes(2)
    spy.mockRestore()
  })

  it('reports a persistently unreadable file as a storage error, not "not found"', async () => {
    const { call } = await setup()
    const spy = vi.spyOn(fs, 'readFile').mockRejectedValue(Object.assign(new Error('locked'), { code: 'EACCES' }))
    const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 })
    spy.mockRestore()
    expect(parse(result)['code']).toBe(-32006)
  })

  it('includes the groupBy property of a cards view and fetches properties used by method filters', async () => {
    const content = `filters:
  and:
    - 'status.contains("op")'
views:
  - type: cards
    name: Board
    order:
      - file.name
    groupBy:
      property: status
`
    const { call, linkIndex } = await setup({ content })
    const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 }))
    expect(out['columns']).toEqual(['file.name', 'status'])
    expect(out['total']).toBe(2)
    expect(out['rows']).toEqual([
      { path: 'Tasks/a.md', cells: { 'file.name': 'a', status: 'open' } },
      { path: 'Tasks/c.md', cells: { 'file.name': 'c', status: 'open' } },
    ])
    const spec = vi.mocked(linkIndex.queryForBase).mock.calls[0]![0]
    expect(spec.columns).toEqual(['status'])
  })

  it('rejects an unknown view and lists the available ones', async () => {
    const { call } = await setup()
    const result = await call({ vaultId: 'v1', path: 'tasks.base', view: 'Nope', limit: 100 })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(parse(result))).toContain('Open, Limited')
  })

  it('evaluates a catastrophic-backtracking filter regex quickly (RE2, M4)', async () => {
    const rows: BaseQueryRow[] = Array.from({ length: 200 }, (_, i) => ({
      path: `n${i}.md`, fileName: `n${i}`, folder: '', tags: [], values: { s: ['a'.repeat(27) + 'b'] },
    }))
    const content = `filters:\n  and:\n    - '/(a+)+$/.matches(s)'\nviews:\n  - type: table\n    order:\n      - file.name\n`
    const { call } = await setup({ content, rows })
    const start = performance.now()
    const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 })
    expect(performance.now() - start).toBeLessThan(1000)
    expect(result.isError).toBeFalsy()
    expect(parse(result)['total']).toBe(0)
  })

  it('reports a filter regex RE2 cannot run instead of returning no rows', async () => {
    const content = `filters:\n  and:\n    - '/o(?=p)/.matches(status)'\nviews:\n  - type: table\n`
    const { call } = await setup({ content })
    const result = await call({ vaultId: 'v1', path: 'tasks.base' })
    expect(result.isError).toBe(true)
    const first = result.content[0]
    expect(first && first.type === 'text' ? first.text : '').toContain('not supported on the server')
  })

  it('reports an unsupported regex reached through a formula the filter reads', async () => {
    const content = `formulas:\n  la: '/o(?=p)/.matches(status)'\nfilters:\n  and:\n    - formula.la\nviews:\n  - type: table\n`
    const { call } = await setup({ content })
    const result = await call({ vaultId: 'v1', path: 'tasks.base' })
    expect(result.isError).toBe(true)
    const first = result.content[0]
    expect(first && first.type === 'text' ? first.text : '').toContain('not supported on the server')
  })

  it('rejects non-.base paths', async () => {
    const { call } = await setup()
    const result = await call({ vaultId: 'v1', path: 'note.md', limit: 100 })
    expect(result.isError).toBe(true)
  })

  it('reports a missing file as not found', async () => {
    const { call } = await setup()
    const result = await call({ vaultId: 'v1', path: 'missing.base', limit: 100 })
    expect(parse(result)['code']).toBe(-32002)
  })

  it('reports unparseable YAML as invalid params', async () => {
    const { call } = await setup({ content: 'views: [unclosed' })
    const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 })
    expect(result.isError).toBe(true)
    expect(parse(result)['code']).toBe(-32602)
  })

  it('denies access without read permission', async () => {
    const { call } = await setup({ denyRead: true })
    const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 })
    expect(parse(result)['code']).toBe(-32001)
  })

  it('fails cleanly while the link index is not ready', async () => {
    const { call } = await setup({ ready: false })
    const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 })
    expect(result.isError).toBe(true)
    expect(parse(result)['code']).toBe(-32006)
  })

  describe('file.properties (object type)', () => {
    const OBJ_BASE = `formulas:
  keys: file.properties.keys().join(",")
  status: file.properties.status
views:
  - type: table
    order:
      - file.name
      - formula.keys
      - formula.status
`
    it('evaluates file.properties on the properties the row carries, without crashing the query', async () => {
      const { call, linkIndex } = await setup({ content: OBJ_BASE })
      const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 }))
      expect(out['rows']).toBeDefined()
      const first = (out['rows'] as Array<{ cells: Record<string, unknown> }>)[0]
      expect(first?.cells['formula.status']).toBe('open')
      // The spec the index received must stay a valid column request (no made-up property column).
      const spec = vi.mocked(linkIndex.queryForBase).mock.calls[0]![0]
      expect(spec.columns).not.toContain('file.properties')
      // …and must ask for every property, or `file.properties` only holds the requested columns.
      expect(spec.allProperties).toBe(true)
    })
  })

  describe('thisPath (`this` = the embedding note)', () => {
    const THIS_BASE = `filters:
  and:
    - 'project == this.project'
formulas:
  where: this.file.name
views:
  - type: table
    order:
      - file.name
      - formula.where
`
    const HOME: BaseQueryRow = { path: 'Notes/home.md', fileName: 'home', folder: 'Notes', tags: [], values: { project: ['alpha'] } }
    const PROJECT_ROWS: BaseQueryRow[] = [
      { path: 'Tasks/a.md', fileName: 'a', folder: 'Tasks', tags: [], values: { project: ['alpha'] } },
      { path: 'Tasks/b.md', fileName: 'b', folder: 'Tasks', tags: [], values: { project: ['beta'] } },
    ]

    /** The index answers the host lookup (path filter) with the host note, everything else with the candidates. */
    function wireIndex(linkIndex: ILinkIndex, host: BaseQueryRow | null) {
      vi.mocked(linkIndex.queryForBase).mockImplementation(async (spec) => {
        const isHostLookup = (spec.filters as { path?: string } | undefined)?.path === 'Notes/home.md'
        const rows = isHostLookup ? (host ? [host] : []) : PROJECT_ROWS
        return { rows, total: rows.length } as never
      })
    }

    it('evaluates `this.*` in filters and formulas against the given note', async () => {
      const { call, linkIndex } = await setup({ content: THIS_BASE })
      wireIndex(linkIndex, HOME)
      const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100, thisPath: 'Notes/home.md' }))
      expect(out['rows']).toEqual([{ path: 'Tasks/a.md', cells: { 'file.name': 'a', 'formula.where': 'home' } }])
      expect(out['thisPath']).toBe('Notes/home.md')
      expect(out['thisFound']).toBe(true)
    })

    it('leaves `this` empty without thisPath', async () => {
      const { call, linkIndex } = await setup({ content: THIS_BASE })
      wireIndex(linkIndex, HOME)
      const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100 }))
      expect(out['rows']).toEqual([])
      expect(out).not.toHaveProperty('thisPath')
    })

    it('reports a note that is not indexed instead of silently matching nothing', async () => {
      const { call, linkIndex } = await setup({ content: THIS_BASE })
      wireIndex(linkIndex, null)
      const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100, thisPath: 'Notes/home.md' }))
      expect(out['thisFound']).toBe(false)
      expect(out['thisUsed']).toBe(true)
    })

    it('does not claim "not found" for a base that never mentions `this`', async () => {
      const { call, linkIndex } = await setup()
      wireIndex(linkIndex, null)
      const out = parse(await call({ vaultId: 'v1', path: 'tasks.base', limit: 100, thisPath: 'Notes/home.md' }))
      expect(out['thisUsed']).toBe(false)
      expect(out).not.toHaveProperty('thisFound')
    })

    it('still answers when the this-note lookup fails, reporting it as not found', async () => {
      const { call, linkIndex } = await setup({ content: THIS_BASE })
      vi.mocked(linkIndex.queryForBase).mockImplementation(async (spec) => {
        if ((spec.filters as { path?: string } | undefined)?.path === 'Notes/home.md') throw new Error('index busy')
        return { rows: PROJECT_ROWS, total: PROJECT_ROWS.length } as never
      })
      const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100, thisPath: 'Notes/home.md' })
      expect(result.isError).toBeFalsy()
      expect(parse(result)['thisFound']).toBe(false)
    })

    it.each(['../secret.md', '/etc/passwd', 'a//b.md', 'a\\b.md'])('rejects the unsafe thisPath %j', async (thisPath) => {
      const { call, linkIndex } = await setup({ content: THIS_BASE })
      wireIndex(linkIndex, HOME)
      const result = await call({ vaultId: 'v1', path: 'tasks.base', limit: 100, thisPath })
      expect(result.isError).toBe(true)
      expect(parse(result)['code']).toBe(-32602)
    })
  })
})
