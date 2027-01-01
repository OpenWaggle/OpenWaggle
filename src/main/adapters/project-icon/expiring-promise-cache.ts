export interface ExpiringPromiseCacheOptions {
  readonly ttlMs: number
  /** Entries kept at most; the oldest goes first once the cache is full. */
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

  const dropExpired = (at: number) => {
    for (const [key, entry] of entries) {
      if (at - entry.at >= options.ttlMs) entries.delete(key)
    }
  }

  return (key: string, load: () => Promise<T>) => {
    const at = options.now()
    const kept = entries.get(key)
    if (kept !== undefined && at - kept.at < options.ttlMs) return kept.value
    entries.delete(key)
    dropExpired(at)
    // Map keeps insertion order, so the first key is the oldest.
    for (const oldest of entries.keys()) {
      if (entries.size < options.maxEntries) break
      entries.delete(oldest)
    }
    const value = load()
    entries.set(key, { at, value })
    return value
  }
}
