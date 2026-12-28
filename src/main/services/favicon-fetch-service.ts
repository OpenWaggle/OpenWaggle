/**
 * Main-process direct favicon fetcher for intranet, self-hosted, and unindexed public hosts.
 * Keeps the renderer CSP strict (no `img-src https:`) by returning validated, size-bounded
 * `data:image/...;base64,...` URLs over IPC with DNS-pinned connections, metadata SSRF guards,
 * bounded concurrency, in-flight deduplication, and TTL caching.
 */
import {
  type HostnameResolver,
  resolveHostname as systemResolveHostname,
} from '../adapters/mcp/runtime/secure-fetch-addresses'
import {
  encodeSafeFaviconDataUrl,
  extractFaviconCandidatesFromHtml,
  MAX_FAVICON_HTML_BYTES,
  MAX_FAVICON_IMAGE_BYTES,
  validateInlineFaviconDataUrl,
} from './favicon-image-validator'
import {
  type FaviconFetchImpl,
  type FaviconFetchRuntime,
  fetchFollowingSafeRedirects,
  isBlockedFaviconAddress,
  normalizeFetchableFaviconOrigin,
} from './favicon-pinned-fetch'

export { isBlockedFaviconAddress, normalizeFetchableFaviconOrigin }
export type { FaviconFetchImpl }

const FAVICON_FETCH_TIMEOUT_MS = 3_000
const MAX_HTML_ICON_CANDIDATES = 2
const POSITIVE_CACHE_TTL_MS = 30 * 60_000
const NEGATIVE_CACHE_TTL_MS = 10 * 60_000
const MAX_CACHE_ENTRIES = 256
const MAX_CONCURRENT_ORIGIN_FETCHES = 4
const MAX_QUEUED_ORIGIN_FETCHES = 16

interface CacheEntry {
  readonly dataUrl: string | null
  readonly expiresAt: number
}

const faviconCache = new Map<string, CacheEntry>()
const inFlightByOrigin = new Map<string, Promise<string | null>>()
const pendingQueue: (() => void)[] = []
let activeOriginFetches = 0

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  options: { readonly truncateAtMax: boolean },
) {
  const contentLengthHeader = response.headers.get('content-length')
  if (!options.truncateAtMax && contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader)
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
  }

  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (totalBytes + value.byteLength > maxBytes) {
        if (options.truncateAtMax) {
          const remaining = maxBytes - totalBytes
          if (remaining > 0) chunks.push(value.subarray(0, remaining))
          totalBytes = maxBytes
          await reader.cancel().catch(() => undefined)
          break
        }
        await reader.cancel().catch(() => undefined)
        return null
      }
      chunks.push(value)
      totalBytes += value.byteLength
    }
  } catch {
    return null
  }

  const combined = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }
  return combined
}

async function tryFetchImageDataUrl(
  url: string,
  allowedPrivateOrigin: string,
  signal: AbortSignal,
  runtime: FaviconFetchRuntime,
) {
  let close: (() => Promise<void>) | undefined
  try {
    const result = await fetchFollowingSafeRedirects(
      url,
      allowedPrivateOrigin,
      'image/*,*/*;q=0.5',
      signal,
      runtime,
    )
    if (!result) return null
    close = result.close
    if (!result.response.ok) {
      await result.response.body?.cancel().catch(() => undefined)
      return null
    }
    const bytes = await readBoundedBytes(result.response, MAX_FAVICON_IMAGE_BYTES, {
      truncateAtMax: false,
    })
    return bytes ? encodeSafeFaviconDataUrl(bytes) : null
  } catch {
    return null
  } finally {
    await close?.()
  }
}

async function fetchFirstCandidateIcon(
  candidates: readonly string[],
  baseUrl: string,
  allowedPrivateOrigin: string,
  signal: AbortSignal,
  runtime: FaviconFetchRuntime,
) {
  let fetchedCount = 0
  for (const candidate of candidates) {
    if (candidate.toLowerCase().startsWith('data:')) {
      const inlineDataUrl = validateInlineFaviconDataUrl(candidate)
      if (inlineDataUrl) return inlineDataUrl
      continue
    }
    if (fetchedCount >= MAX_HTML_ICON_CANDIDATES) break
    let resolvedUrl: string
    try {
      resolvedUrl = new URL(candidate, baseUrl).href
    } catch {
      continue
    }
    fetchedCount += 1
    const fetched = await tryFetchImageDataUrl(resolvedUrl, allowedPrivateOrigin, signal, runtime)
    if (fetched) return fetched
  }
  return null
}

async function tryDiscoverFromHtml(
  origin: string,
  signal: AbortSignal,
  runtime: FaviconFetchRuntime,
) {
  let close: (() => Promise<void>) | undefined
  try {
    const result = await fetchFollowingSafeRedirects(
      `${origin}/`,
      origin,
      'text/html,application/xhtml+xml;q=0.9',
      signal,
      runtime,
    )
    if (!result) return null
    close = result.close
    if (!result.response.ok) {
      await result.response.body?.cancel().catch(() => undefined)
      return null
    }
    const contentType = result.response.headers.get('content-type')?.toLowerCase() ?? ''
    if (contentType && !contentType.includes('html') && !contentType.includes('xml')) {
      await result.response.body?.cancel().catch(() => undefined)
      return null
    }
    const bytes = await readBoundedBytes(result.response, MAX_FAVICON_HTML_BYTES, {
      truncateAtMax: true,
    })
    await close()
    close = undefined
    if (!bytes) return null
    const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    const candidates = extractFaviconCandidatesFromHtml(html)
    return await fetchFirstCandidateIcon(candidates, result.finalUrl, origin, signal, runtime)
  } catch {
    return null
  } finally {
    await close?.()
  }
}

function writeCacheEntry(origin: string, dataUrl: string | null, now: number) {
  if (faviconCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = faviconCache.keys().next().value
    if (oldestKey !== undefined) faviconCache.delete(oldestKey)
  }
  const ttlMs = dataUrl === null ? NEGATIVE_CACHE_TTL_MS : POSITIVE_CACHE_TTL_MS
  faviconCache.set(origin, { dataUrl, expiresAt: now + ttlMs })
}

async function acquireOriginFetchSlot() {
  if (activeOriginFetches < MAX_CONCURRENT_ORIGIN_FETCHES) {
    activeOriginFetches += 1
    return true
  }
  if (pendingQueue.length >= MAX_QUEUED_ORIGIN_FETCHES) return false
  await new Promise<void>((resolve) => {
    pendingQueue.push(resolve)
  })
  return true
}

function releaseOriginFetchSlot() {
  const next = pendingQueue.shift()
  if (next) {
    next()
    return
  }
  activeOriginFetches = Math.max(0, activeOriginFetches - 1)
}

async function resolveOriginFaviconUncached(origin: string, runtime: FaviconFetchRuntime) {
  const signal = AbortSignal.timeout(FAVICON_FETCH_TIMEOUT_MS)
  const direct = await tryFetchImageDataUrl(`${origin}/favicon.ico`, origin, signal, runtime)
  if (direct) return direct
  return tryDiscoverFromHtml(origin, signal, runtime)
}

/**
 * Fetches a verified `data:` favicon URL for `rawOrigin`, enforcing DNS-pinned metadata guards,
 * bounded cross-origin concurrency, per-origin deduplication, and TTL caching.
 */
export async function fetchFaviconForOrigin(
  rawOrigin: string,
  options?: {
    readonly fetchImpl?: FaviconFetchImpl
    readonly resolveHostname?: HostnameResolver
    readonly now?: () => number
  },
) {
  const origin = normalizeFetchableFaviconOrigin(rawOrigin)
  if (!origin) return null

  const now = options?.now ?? Date.now
  const cached = faviconCache.get(origin)
  if (cached && cached.expiresAt > now()) return cached.dataUrl

  const existing = inFlightByOrigin.get(origin)
  if (existing) return existing

  const runtime: FaviconFetchRuntime = {
    ...(options?.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
    resolveHostname: options?.resolveHostname ?? systemResolveHostname,
  }

  const pending = (async () => {
    const acquired = await acquireOriginFetchSlot()
    if (!acquired) return null
    try {
      const dataUrl = await resolveOriginFaviconUncached(origin, runtime)
      writeCacheEntry(origin, dataUrl, now())
      return dataUrl
    } catch {
      writeCacheEntry(origin, null, now())
      return null
    } finally {
      releaseOriginFetchSlot()
    }
  })().finally(() => {
    inFlightByOrigin.delete(origin)
  })

  inFlightByOrigin.set(origin, pending)
  return pending
}

export function resetFaviconFetchCacheForTests() {
  faviconCache.clear()
  inFlightByOrigin.clear()
  pendingQueue.length = 0
  activeOriginFetches = 0
}
