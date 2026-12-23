/**
 * The plugin sandbox's require() shim exists only as a JS string embedded in
 * plugin-loader.ts (interpolated into a Blob-URL-imported module at runtime —
 * see evaluateBundle()), so it has no export to import directly, and the rest
 * of this test suite always injects a mock bundleEvaluator that bypasses it
 * entirely. This extracts and evaluates the exact require()/
 * __unknownModuleStub() source against a minimal `window` stub, so a change
 * to that source that breaks its shape fails this test's extraction rather
 * than silently going untested.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { hostProcessPlatform } from './plugin-loader'

/**
 * Renders the wrapper template of evaluateBundle() exactly as the browser receives it
 * (template-literal escapes resolved), with a harmless stand-in for the plugin bundle.
 */
function renderWrappedBundle(bundle = ''): string {
  const filePath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'plugin-loader.ts')
  const source = readFileSync(filePath, 'utf-8')
  const tpl = source.match(/const wrappedBundle = `([\s\S]*?)`;\r?\n\s*const blob/)
  if (!tpl) {
    throw new Error('wrappedBundle template not found in plugin-loader.ts — extraction pattern is stale')
  }
  return new Function('pluginId', 'bundle', `return \`${tpl[1]}\`;`)('test-plugin', bundle) as string
}

function loadRequireShim(win: Record<string, unknown>): (id: string) => unknown {
  const source = renderWrappedBundle()
  const match = source.match(/const __requireWarnedModules[\s\S]*?return __unknownModuleStub\(id\);\r?\n\}/)
  if (!match) {
    throw new Error('require() shim source not found in plugin-loader.ts — extraction pattern is stale')
  }

  const factory = new Function('window', 'console', `${match[0]}\nreturn require;`)
  return factory(win, console) as (id: string) => unknown
}

describe('plugin bundle wrapper', () => {
  it('is syntactically valid JavaScript once the template is rendered', () => {
    const wrapped = renderWrappedBundle('').replace(/^export default .*$/m, '')
    expect(() => new Function(wrapped)).not.toThrow()
  })
})

describe('window.require for plugins that call it directly', () => {
  function evaluatePrelude(win: Record<string, unknown>): void {
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    // The shim source from the module cache up to the window.require installation.
    new Function('window', 'console', `${source.slice(start, end)}`)(win, console)
  }

  it('installs window.require, which resolves node modules like the bundle require()', () => {
    const win: Record<string, unknown> = { obsidian: { marker: 1 } }
    evaluatePrelude(win)
    const winRequire = win['require'] as (id: string) => Record<string, unknown>
    expect(typeof winRequire).toBe('function')
    expect(winRequire('obsidian')).toEqual({ marker: 1 })
    expect(typeof winRequire('http')['createServer']).toBe('function')
  })

  it('reports an unusable local server to the user, not only to the console', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notice = vi.fn()
    const win: Record<string, unknown> = { __slatebaseUnsupportedNotice: notice, __slatebaseCurrentPluginId: () => 'cal' }
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    new Function('window', 'console', `var __slatebasePluginId = 'cal';\n${source.slice(start, end)}`)(win, console)
    ;(win['require'] as (id: string) => { createServer: () => unknown })('http').createServer()
    expect(notice).toHaveBeenCalledWith('cal', 'http.createServer')
    warn.mockRestore()
  })

  it('reports fs, zlib, crypto, electron and unknown modules on screen too', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notice = vi.fn()
    const win: Record<string, unknown> = { __slatebaseUnsupportedNotice: notice, crypto: {}, __slatebaseCurrentPluginId: () => 'cal' }
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    new Function('window', 'console', `var __slatebasePluginId = 'cal';\n${source.slice(start, end)}`)(win, console)
    const req = win['require'] as (id: string) => Record<string, (...a: unknown[]) => unknown>
    expect(() => req('fs')['readFileSync']?.('/x')).toThrow()
    expect(() => req('zlib')['gzipSync']?.()).toThrow()
    expect(() => req('crypto')['createHmac']?.()).toThrow()
    void req('electron')['shell']
    req('some-native-module')['doIt']?.()
    const features = notice.mock.calls.map((c) => c[1])
    expect(features).toEqual(expect.arrayContaining(['fs.readFile', 'zlib.gzipSync', 'crypto.createHmac', 'electron.shell', 'some-native-module.doIt']))
    warn.mockRestore()
  })

  it('names the plugin that is running now when window.require stubs report', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notice = vi.fn()
    const win: Record<string, unknown> = { __slatebaseUnsupportedNotice: notice, __slatebaseCurrentPluginId: () => 'other-plugin' }
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    new Function('window', 'console', `var __slatebasePluginId = 'first';\n${source.slice(start, end)}`)(win, console)
    ;(win['require'] as (id: string) => { createServer: () => unknown })('http').createServer()
    expect(notice).toHaveBeenCalledWith('other-plugin', 'http.createServer')
    warn.mockRestore()
  })

  it('names the plugin whose require() made the stub, not the one holding the ambient context', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notice = vi.fn()
    const win: Record<string, unknown> = { __slatebaseUnsupportedNotice: notice, __slatebaseCurrentPluginId: () => 'base-graph' }
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    const req = new Function('window', 'console', `var __slatebasePluginId = 'operon';\n${source.slice(start, end)}\nreturn require;`)(win, console) as (id: string) => Record<string, unknown>
    void req('node:fs')['writeFile']
    void req('node:process')['platform']
    expect(notice).toHaveBeenCalledWith('operon', 'node:fs.writeFile')
    expect(notice).toHaveBeenCalledWith('operon', 'node:process.platform')
    expect(notice).not.toHaveBeenCalledWith('base-graph', expect.anything())
    const lines = warn.mock.calls.map((c) => String(c[0]))
    expect(lines.some((l) => l.includes('Plugin "operon"') && l.includes('unknown module "node:process"'))).toBe(true)
    expect(lines.some((l) => l.includes('Plugin "operon"') && l.includes('"writeFile" on unavailable module "node:fs"'))).toBe(true)
    warn.mockRestore()
  })

  it('does not blame the plugin that installed window.require when the caller is unknown', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const notice = vi.fn()
    const win: Record<string, unknown> = { __slatebaseUnsupportedNotice: notice }
    const source = renderWrappedBundle()
    const start = source.indexOf('const __requireWarnedModules')
    const end = source.indexOf('if (!window.CodeMirror)')
    new Function('window', 'console', `var __slatebasePluginId = 'first';\n${source.slice(start, end)}`)(win, console)
    ;(win['require'] as (id: string) => { createServer: () => unknown })('http').createServer()
    expect(notice).not.toHaveBeenCalled()
    expect(warn.mock.calls.some((c) => String(c[0]).includes('Plugin "unknown plugin"'))).toBe(true)
    warn.mockRestore()
  })

  it('resolves @replit/codemirror-vim to the Vim API the compat layer exposes', () => {
    const vim = { defineAction: vi.fn() }
    const win: Record<string, unknown> = { CodeMirrorAdapter: { Vim: vim } }
    evaluatePrelude(win)
    const mod = (win['require'] as (id: string) => { Vim: unknown })('@replit/codemirror-vim')
    expect(mod.Vim).toBe(vim)
  })

  it('keeps an existing window.require', () => {
    const existing = vi.fn()
    const win: Record<string, unknown> = { require: existing }
    evaluatePrelude(win)
    expect(win['require']).toBe(existing)
  })
})

describe('plugin sandbox require() shim — unknown module safety', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
  })

  it('does not throw when a method is called on an unrecognized module', () => {
    const req = loadRequireShim({})
    const mod = req('some-native-addon') as { exec: (p: string) => unknown }

    expect(() => mod.exec('/x')).not.toThrow()
    expect(mod.exec('/x')).toBeUndefined()
  })

  describe('child_process', () => {
    it('answers exec() with an error through the callback instead of never calling it (Thino awaits it in onload)', async () => {
      const req = loadRequireShim({})
      const cp = req('child_process') as { exec: (c: string, o: object, cb: (e: Error | null, out: string, err: string) => void) => unknown }

      const result = await new Promise<{ err: (Error & { code?: string }) | null; out: string }>((resolve) => {
        cp.exec('cat /etc/machine-id', { encoding: 'utf8' }, (err, out) => resolve({ err: err as Error & { code?: string }, out }))
      })

      expect(result.err?.code).toBe('ENOSYS')
      expect((result.err as { slatebaseUnsupported?: string }).slatebaseUnsupported).toBe('child_process.exec')
      expect(result.err?.message).toContain('cat /etc/machine-id')
      expect(result.out).toBe('')
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it('finds the callback of execFile() behind its optional arguments', async () => {
      const req = loadRequireShim({})
      const cp = req('node:child_process') as { execFile: (...a: unknown[]) => unknown }

      const err = await new Promise<Error | null>((resolve) => {
        cp.execFile('git', ['status'], { cwd: '/' }, (e: Error | null) => resolve(e))
      })

      expect(err).toBeInstanceOf(Error)
    })

    it('reports a program that cannot start through the error event of spawn(), as Node does', async () => {
      const req = loadRequireShim({})
      const cp = req('child_process') as { spawn: (c: string) => { on: (ev: string, fn: (e: Error) => void) => void } }

      const err = await new Promise<Error>((resolve) => cp.spawn('node-pty').on('error', resolve))

      expect(err.message).toContain('not available in the browser')
    })

    it('makes the synchronous variants throw, with a returned error for spawnSync()', () => {
      const req = loadRequireShim({})
      const cp = req('child_process') as { execSync: (c: string) => unknown; spawnSync: (c: string) => { error: Error; status: number | null } }

      expect(() => cp.execSync('ls')).toThrow(/not available in the browser/)
      const res = cp.spawnSync('ls')
      expect(res.status).toBeNull()
      expect(res.error.message).toContain('not available in the browser')
    })
  })

  it('gives electron a clipboard whose methods exist, and warns that reads cannot work', () => {
    const req = loadRequireShim({})
    const electron = req('electron') as {
      clipboard: { readText: () => string; writeText: (t: string) => void }
      shell: { openExternal: (u: string) => unknown }
    }

    expect(electron.clipboard.readText()).toBe('')
    expect(() => electron.clipboard.writeText('x')).not.toThrow()
    expect(() => electron.shell.openExternal('https://example.com')).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('clipboard.readText'))
  })

  it('gives electron.clipboard.readImage an empty image and warns', () => {
    const req = loadRequireShim({})
    const electron = req('electron') as {
      clipboard: { readImage: () => { isEmpty(): boolean; toDataURL(): string; getSize(): { width: number } } }
    }

    const img = electron.clipboard.readImage()

    expect(img.isEmpty()).toBe(true)
    expect(img.toDataURL()).toBe('')
    expect(img.getSize().width).toBe(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('clipboard.readImage'))
  })

  it('does not report the bundler interop probe electron.__esModule as an unsupported feature', () => {
    const req = loadRequireShim({})
    const electron = req('electron') as Record<string, unknown>

    expect(electron['__esModule']).toBeUndefined()
    expect(warn).not.toHaveBeenCalled()
    void electron['ipcRenderer']
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('electron.ipcRenderer'))
  })

  it('makes fs reads fail like a missing file, so plugin ENOENT fallbacks run', async () => {
    const req = loadRequireShim({})
    for (const id of ['fs', 'node:fs']) {
      const fs = req(id) as {
        readFileSync: (p: string) => unknown
        existsSync: (p: string) => boolean
        readFile: (p: string) => Promise<unknown>
      }
      expect(() => fs.readFileSync('/x')).toThrowError(expect.objectContaining({ code: 'ENOENT' }))
      expect(fs.existsSync('/x')).toBe(false)
      await expect(fs.readFile('/x')).rejects.toMatchObject({ code: 'ENOENT' })
    }
    const promises = req('fs/promises') as { readFile: (p: string) => Promise<unknown> }
    await expect(promises.readFile('/x')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('gives fs the real Node constants, so plugins reading fs.constants.O_CREAT at load start (Terminal / tmp-promise)', () => {
    const req = loadRequireShim({})
    for (const id of ['fs', 'node:fs']) {
      const fs = req(id) as { constants: Record<string, number>; promises: { constants: Record<string, number> }; F_OK: number }
      expect(fs.constants.O_CREAT).toBe(64)
      expect(fs.constants.O_EXCL).toBe(128)
      expect(fs.constants.O_RDWR).toBe(2)
      expect(fs.constants.S_IFDIR).toBe(16384)
      expect(fs.constants.R_OK).toBe(4)
      expect(fs.F_OK).toBe(0)
      expect(fs.promises.constants).toBe(fs.constants)
    }
    expect((req('fs/promises') as { constants: Record<string, number> }).constants.O_CREAT).toBe(64)
  })

  it('tags fs failures so an unhandled startup rejection can be explained (Terminal realpath of the temp folder)', () => {
    const req = loadRequireShim({})
    const fs = req('fs') as { realpathSync: (p: string) => unknown }
    expect(() => fs.realpathSync('/tmp')).toThrowError(expect.objectContaining({ code: 'ENOENT', slatebaseUnsupported: 'fs.realpath' }))
  })

  it('still fails visibly when a plugin then really opens a file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const req = loadRequireShim({})
    const fs = req('fs') as { open: (p: string) => Promise<unknown> }
    await expect(fs.open('/tmp/x')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(warn).toHaveBeenCalled()
  })

  it('keeps writes harmless: they warn and return undefined instead of throwing', () => {
    const req = loadRequireShim({})
    const fs = req('fs') as { writeFileSync: (p: string, d: string) => unknown; mkdirSync: (p: string) => unknown }
    expect(() => fs.writeFileSync('/x', 'y')).not.toThrow()
    expect(fs.mkdirSync('/x')).toBeUndefined()
    const promises = req('fs/promises') as { writeFile: (p: string, d: string) => unknown }
    expect(() => promises.writeFile('/x', 'y')).not.toThrow()
  })

  it('does not throw for genuine Node/Electron builtins', () => {
    const req = loadRequireShim({})
    for (const id of ['net', 'electron']) {
      const mod = req(id) as Record<string, () => unknown>
      expect(() => mod.someMethod()).not.toThrow()
    }
  })

  it('gives util working promisify and format instead of an unknown-module stub', async () => {
    const req = loadRequireShim({})
    const util = req('node:util') as {
      promisify: (fn: (cb: (err: Error | null, v?: number) => void) => void) => () => Promise<number>
      format: (...a: unknown[]) => string
    }
    await expect(util.promisify((cb) => cb(null, 7))()).resolves.toBe(7)
    await expect(util.promisify((cb) => cb(new Error('x')))()).rejects.toThrow('x')
    expect(util.format('%s is %d', 'a', 3, 'rest')).toBe('a is 3 rest')
    expect((req('util') as object)).toHaveProperty('promisify')
  })

  it('gives os, crypto and zlib real members, and zlib fails loudly instead of returning undefined', () => {
    const req = loadRequireShim({ crypto: globalThis.crypto })
    const os = req('node:os') as { platform: () => string; EOL: string }
    expect(os.platform()).toBe('linux')
    expect(os.EOL).toBe('\n')
    const crypto = req('node:crypto') as { randomUUID: () => string; createHash: () => unknown }
    expect(crypto.randomUUID()).toMatch(/^[0-9a-f-]{36}$/)
    expect(() => crypto.createHash()).toThrow()
    const zlib = req('node:zlib') as { brotliDecompressSync: () => unknown }
    expect(() => zlib.brotliDecompressSync()).toThrow(/not available/)
    expect(warn).toHaveBeenCalled()
  })

  it('zlib.brotliDecompressSync uses the lazily loaded decoder when it is present', () => {
    const decompress = vi.fn(() => new Uint8Array([104, 105]))
    const req = loadRequireShim({ __slatebaseBrotli: { decompress } })
    const zlib = req('node:zlib') as { brotliDecompressSync: (b: Uint8Array) => Uint8Array }
    expect(Array.from(zlib.brotliDecompressSync(new Uint8Array([1])))).toEqual([104, 105])
    expect(decompress).toHaveBeenCalledOnce()
  })

  it('warns once per module id, not once per member access', () => {
    const req = loadRequireShim({})
    const mod = req('readline') as Record<string, unknown>

    void mod.createInterface
    void mod.clearLine

    const moduleNotFoundWarnings = warn.mock.calls.filter((c) => String(c[0]).includes('unknown module "readline"'))
    expect(moduleNotFoundWarnings).toHaveLength(1)
  })

  it('still returns the real, working value for recognized modules', () => {
    const req = loadRequireShim({ __slatebasePath: { join: () => 'joined' } })
    const p = req('path') as { join: () => string }

    expect(p.join()).toBe('joined')
  })

  it('keeps write operations callable no-ops but hides names that only a real filesystem has', () => {
    const req = loadRequireShim({})
    for (const id of ['fs', 'fs/promises']) {
      const fs = req(id) as Record<string, unknown>
      expect(fs.writeFile).toBeTypeOf('function')
      expect(fs.mkdir).toBeTypeOf('function')
      // TaskNotes: typeof fs.promises.link === 'function' selects the native-path route (adapter.getBasePath()).
      expect(fs.link).toBeUndefined()
    }
    expect((req('fs') as { promises: Record<string, unknown> }).promises.link).toBeUndefined()
  })

  it('gives node:url working file-URL helpers', () => {
    const req = loadRequireShim({ URL, URLSearchParams })
    const url = req('node:url') as { pathToFileURL: (p: string) => URL; fileURLToPath: (u: string | URL) => string }
    const href = url.pathToFileURL('/a b/main.js').href
    expect(href).toBe('file:///a%20b/main.js')
    expect(url.fileURLToPath(href)).toBe('/a b/main.js')
  })

  it('gives the process shim an execPath so path.parse(process.execPath) works', () => {
    const wrapped = renderWrappedBundle('')
    expect(wrapped).toContain("execPath: '/usr/bin/node'")
  })

  it('publishes one global process, so a plugin polyfill that tests process.versions.node stands down', () => {
    const block = renderWrappedBundle('').match(/var process = window\.process;[\s\S]*?window\.process = process;\r?\n\}/)
    if (!block) throw new Error('process block not found in the wrapper — extraction pattern is stale')
    const wrapped = block[0]
    const win: Record<string, unknown> = { __slatebaseProcessPlatform: 'darwin' }
    new Function('window', wrapped)(win)
    const proc = win['process'] as { platform: string; versions: { node: string }; type: string }
    expect(proc.platform).toBe('darwin')
    expect(proc.versions.node).toBeTruthy()
    // a second bundle reuses the same object instead of building its own
    new Function('window', wrapped)(win)
    expect(win['process']).toBe(proc)
  })

  it('reports the browser OS as process.platform, never a mobile name', () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get')
    ua.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120')
    expect(hostProcessPlatform()).toBe('win32')
    ua.mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile')
    expect(hostProcessPlatform()).toBe('linux')
    ua.mockRestore()
  })

  it('gives the os shim empty constants maps so os.constants.errno does not throw', () => {
    const req = loadRequireShim({})
    const os = req('node:os') as { constants: { errno: object; signals: object } }
    expect(os.constants.errno).toEqual({})
    expect(os.constants.signals).toEqual({})
  })
})
