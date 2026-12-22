export interface GithubCachedBody {
  readonly etag: string
  readonly body: string
  /** The `link` header of the cached answer, so pagination still works after a 304. */
  readonly link: string | null
}

const DEFAULT_MAX_ENTRIES = 256
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024
/** JavaScript strings hold UTF-16 code units. */
const BYTES_PER_CODE_UNIT = 2
/** No single body may take more than this share of the cache. */
const MAX_ENTRY_SHARE = 0.25

/**
 * The last body of each REST GET, by (token fingerprint, URL, Accept), with its ETag, so a 304
 * answers with what GitHub would have sent. Least recently used entries go first once either the
 * entry count or the total body size passes its bound. A body larger than a quarter of the size
 * bound is never kept.
 */
export function createGithubEtagCache(
  options: {
    readonly maxEntries?: number
    readonly maxBytes?: number
  } = {},
) {
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const entries = new Map<string, GithubCachedBody>()
  let bytes = 0

  const sizeOf = (entry: GithubCachedBody) => entry.body.length * BYTES_PER_CODE_UNIT

  function remove(key: string) {
    const entry = entries.get(key)
    if (entry === undefined) return
    bytes -= sizeOf(entry)
    entries.delete(key)
  }

  function get(key: string) {
    const entry = entries.get(key)
    if (entry === undefined) return null
    // Re-insert to mark it most recently used.
    entries.delete(key)
    entries.set(key, entry)
    return entry
  }

  function set(key: string, entry: GithubCachedBody) {
    remove(key)
    if (sizeOf(entry) > maxBytes * MAX_ENTRY_SHARE) return
    entries.set(key, entry)
    bytes += sizeOf(entry)
    while (entries.size > maxEntries || bytes > maxBytes) {
      const oldest = entries.keys().next()
      if (oldest.done) break
      remove(oldest.value)
    }
  }

  return { get, set, delete: remove, size: () => entries.size }
}

export type GithubEtagCache = ReturnType<typeof createGithubEtagCache>
