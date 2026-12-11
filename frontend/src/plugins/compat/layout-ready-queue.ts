/**
 * Holds `workspace.onLayoutReady()` callbacks that a plugin registers while the synchronous part of its `onload()`
 * is still running, and runs them right after it returns.
 *
 * Why: in Obsidian the layout becomes ready after `onload()`. Plugins rely on that and call
 * `onLayoutReady(init)` first, then set up their environment (Smart Connections creates `SmartEnv` after the call).
 * Slatebase's layout is always ready, so running the callback at once would start `init` too early.
 * Flushing in the same tick keeps the "no timing gap" property of the shim.
 */

let depth = 0;
let queue: Array<() => void> = [];

/** Starts collecting callbacks. Pair with {@link endPluginOnload} in a `finally` block. */
export function beginPluginOnload(): void {
  depth += 1;
}

/**
 * Stops collecting and runs the held callbacks in registration order once the outermost `onload()` is done.
 *
 * @param failed - `true` when `onload()` threw: the held callbacks are dropped, since a plugin that did not finish
 *   loading must not get its "layout ready" initialisation (Obsidian would not start it either).
 */
export function endPluginOnload(failed = false): void {
  depth = Math.max(0, depth - 1);
  if (depth > 0) return;
  const pending = queue;
  queue = [];
  if (failed) return;
  for (const run of pending) run();
}

/**
 * Holds `run` while a plugin's `onload()` is running.
 *
 * @returns `true` if the callback was held, `false` if the caller should run it now.
 */
export function deferUntilOnloadReturns(run: () => void): boolean {
  if (depth === 0) return false;
  queue.push(run);
  return true;
}
