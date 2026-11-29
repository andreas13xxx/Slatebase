/**
 * Lazy Brotli decoder for plugin bundles that call `require('zlib').brotliDecompressSync`.
 *
 * Node's call is synchronous, a browser can only load WASM asynchronously. So the decoder is
 * loaded BEFORE such a bundle is evaluated (see `PluginLoader.evaluateBundle`), and the
 * synchronous call then finds it ready on `window.__slatebaseBrotli`. Plugins that never
 * mention Brotli never pay for the ~200 KB WASM download.
 */

/** Subset of the `brotli-dec-wasm` module this app uses. */
export interface IBrotliDecoder {
  decompress(input: Uint8Array): Uint8Array;
}

declare global {
  interface Window {
    __slatebaseBrotli?: IBrotliDecoder;
  }
}

/** Source patterns that mean a bundle may call Brotli decompression. */
const BROTLI_USAGE = /brotliDecompress/;

let loading: Promise<IBrotliDecoder | null> | null = null;

/**
 * Whether a plugin bundle's source mentions Brotli decompression.
 *
 * @param bundle - Plugin bundle source text
 */
export function bundleUsesBrotli(bundle: string): boolean {
  return BROTLI_USAGE.test(bundle);
}

/**
 * Load the WASM decoder once and publish it on `window.__slatebaseBrotli`.
 * Resolves to `null` (never rejects) when loading fails, so the plugin then gets the loud
 * "not available" error from the zlib stub instead of blocking its own activation.
 */
export function loadBrotliDecoder(): Promise<IBrotliDecoder | null> {
  if (window.__slatebaseBrotli) return Promise.resolve(window.__slatebaseBrotli);
  loading ??= (async () => {
    try {
      const mod = await import('brotli-dec-wasm');
      const brotli = await mod.default;
      window.__slatebaseBrotli = brotli;
      return brotli;
    } catch (err: unknown) {
      loading = null;
      console.warn('[PluginLoader] Brotli decoder failed to load — plugins that need it will not work.', err);
      return null;
    }
  })();
  return loading;
}
