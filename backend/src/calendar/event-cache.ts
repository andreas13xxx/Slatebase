// CalendarCache — short in-memory cache with request coalescing, so switching views or
// flipping through weeks does not hit the provider on every click. Single-instance only.

const MAX_ENTRIES = 300

export class CalendarCache {
  private readonly entries = new Map<string, { at: number; value: unknown }>()
  private readonly inflight = new Map<string, Promise<unknown>>()

  constructor(
    private readonly ttlMs = 120_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns the cached value, joins a load already running for `key`, or runs `load`. Failures are not cached. */
  async getOrLoad<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key)
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value as T
    const running = this.inflight.get(key)
    if (running) return running as Promise<T>
    const promise = load()
      .then((value) => {
        this.store(key, value)
        return value
      })
      .finally(() => {
        this.inflight.delete(key)
      })
    this.inflight.set(key, promise)
    return promise
  }

  /** Drops every entry whose key starts with `prefix`. */
  invalidate(prefix: string): void {
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
  }

  private store(key: string, value: unknown): void {
    if (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    this.entries.set(key, { at: this.now(), value })
  }
}
