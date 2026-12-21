/**
 * Server-side regex engine for `.base` formulas (MCP `query_base`).
 *
 * A `.base` file is user content, and its regex literals (`/re/.matches(x)`, `replace`, `split`)
 * run on every candidate row. With the native backtracking engine, one pathological pattern such
 * as `/(a+)+$/` blocks the single Node event loop for seconds to minutes — for every user. RE2
 * matches in linear time, so no pattern can do that.
 *
 * Imported statically: when the `re2` native addon is missing or does not load, the server fails
 * to start with Node's module-load error rather than silently falling back to the unsafe engine.
 *
 * Also used by `obsidian-config/user-ignore.ts` (the vault's ignore patterns). Importing this
 * module installs RE2 process-wide as a side effect.
 *
 * Trade-off: RE2 has no lookahead/lookbehind or backreferences. Such a pattern (valid JS, so it
 * works in the browser) raises `UnsupportedRegexError` here, which `query_base` reports.
 */

import RE2 from 're2'
import { setRegexFactory, UnsupportedRegexError, type RegexFactory } from '@slatebase/shared-contracts'

export const re2RegexFactory: RegexFactory = (source, flags) => {
  // JavaScript decides validity first, as in the browser: an invalid pattern or flag (`/a/x`)
  // throws here and becomes the same visible "Invalid regex" error as in the browser. Compiling natively
  // is cheap and safe; only matching backtracks.
  new RegExp(source, flags)
  try {
    return new RE2(source, flags)
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    throw new UnsupportedRegexError(
      `Regex /${source}/${flags} is not supported on the server (no lookahead, lookbehind or backreferences): ${reason}`,
    )
  }
}

/** Installs RE2 as the engine for every `.base` regex evaluated in this process. */
export function installRe2RegexEngine(): void {
  setRegexFactory(re2RegexFactory)
}

installRe2RegexEngine()
