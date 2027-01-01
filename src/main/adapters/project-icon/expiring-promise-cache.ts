export interface ExpiringPromiseCacheOptions {
  readonly ttlMs: number
  /** Entries kept at most; the least recently asked goes first once the cache is full. */
  readonly maxEntries: number
  readonly now: () => number
}

/**
 * Shares one answer per key for `ttlMs`: callers that ask while it is loading, or soon after,
 * get the same promise instead of loading again. Expired entries go on the next insert, and the
 * map never holds more than `maxEntries`, so it cannot grow with every key ever asked about.
 */
export function makeExpiringPromiseCache<T>(options: ExpiringPromiseCacheOptions) {
  const entries = new Map<string, { readonly at: number; readonly value: Promise<T> }>()

  const live = (key: string, at: number) => {
    const kept = entries.get(key)
    if (kept === undefined) return undefined
    entries.delete(key)
    if (at - kept.at >= options.ttlMs) return undefined
    // Asked again: it moves to the end, the newest place in the map's insertion order.
    entries.set(key, kept)
    return kept
  }

  const insert = (key: string, at: number, value: Promise<T>) => {
    for (const [other, entry] of entries) {
      if (at - entry.at >= options.ttlMs) entries.delete(other)
    }
    for (const oldest of entries.keys()) {
      if (entries.size < options.maxEntries) break
      entries.delete(oldest)
    }
    entries.set(key, { at, value })
    return value
  }

  return {
    get(key: string, load: () => Promise<T>) {
      const at = options.now()
      return live(key, at)?.value ?? insert(key, at, load())
    },
    has(key: string) {
      return live(key, options.now()) !== undefined
    },
    set(key: string, value: T) {
      void insert(key, options.now(), Promise.resolve(value))
    },
    delete(key: string) {
      entries.delete(key)
    },
  }
}
