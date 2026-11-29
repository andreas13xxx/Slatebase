import { describe, it, expect, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompressSync } from 'node:zlib'
import { bundleUsesBrotli, loadBrotliDecoder } from './brotli-decoder'

// jsdom has no fetch for the .wasm file, so the real module is initialised from disk instead.
vi.mock('brotli-dec-wasm', async () => {
  const pkgDir = join(process.cwd(), 'node_modules', 'brotli-dec-wasm', 'pkg')
  const mod = (await import(/* @vite-ignore */ pathToFileURL(join(pkgDir, 'brotli_dec_wasm.js')).href)) as {
    initSync: (m: { module: Buffer }) => unknown
    decompress: (b: Uint8Array) => Uint8Array
  }
  mod.initSync({ module: readFileSync(join(pkgDir, 'brotli_dec_wasm_bg.wasm')) })
  return { default: Promise.resolve({ decompress: mod.decompress }) }
})

describe('brotli-decoder', () => {
  afterEach(() => {
    delete window.__slatebaseBrotli
  })

  it('detects bundles that call brotli decompression', () => {
    expect(bundleUsesBrotli('require("zlib").brotliDecompressSync(x)')).toBe(true)
    expect(bundleUsesBrotli('console.log(1)')).toBe(false)
  })

  it('loads the decoder lazily and decompresses real Brotli data', async () => {
    expect(window.__slatebaseBrotli).toBeUndefined()
    const decoder = await loadBrotliDecoder()
    expect(decoder).not.toBeNull()
    expect(window.__slatebaseBrotli).toBe(decoder)
    const text = 'hello brotli '.repeat(100)
    const out = decoder!.decompress(new Uint8Array(brotliCompressSync(Buffer.from(text))))
    expect(new TextDecoder().decode(out)).toBe(text)
  })
})
