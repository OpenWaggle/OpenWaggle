/**
 * Main-process direct favicon fetcher for intranet, self-hosted, and unindexed public hosts.
 * Keeps the renderer CSP strict (no `img-src https:`) by returning validated, size-bounded
 * `data:image/...;base64,...` URLs over IPC with caching, in-flight deduplication, and SSRF guards.
 */
import { normalizeHostname } from '@shared/utils/favicon'
import {
  parseIpv4Address,
  parseIpv4MappedIpv6Address,
  parseIpv6Address,
} from '@shared/utils/ip-address-privacy'
import {
  encodeSafeFaviconDataUrl,
  extractFaviconCandidatesFromHtml,
  MAX_FAVICON_HTML_BYTES,
  MAX_FAVICON_IMAGE_BYTES,
  validateInlineFaviconDataUrl,
} from './favicon-image-validator'

const FAVICON_FETCH_TIMEOUT_MS = 3_000
const MAX_REDIRECT_HOPS = 3
const MAX_HTML_ICON_CANDIDATES = 2
const POSITIVE_CACHE_TTL_MS = 30 * 60_000
const NEGATIVE_CACHE_TTL_MS = 10 * 60_000
const MAX_CACHE_ENTRIES = 256
const HTTP_REDIRECT_MIN = 300
const HTTP_REDIRECT_MAX = 399
const AWS_EC2_IPV6_METADATA_HEXTETS = [0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254] as const

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '::',
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
])

const BLOCKED_METADATA_IPV4_PREFIXES = [
  [169, 254, 169, 254],
  [169, 254, 170, 2],
  [100, 100, 100, 200],
  [0, 0, 0, 0],
] as const

interface CacheEntry {
  readonly dataUrl: string | null
  readonly expiresAt: number
}

const faviconCache = new Map<string, CacheEntry>()
const inFlightByOrigin = new Map<string, Promise<string | null>>()

function isSameIpv4(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((part, index) => part === right[index])
}

function isBlockedMetadataHost(hostname: string) {
  const normalized = normalizeHostname(hostname)
  if (!normalized || BLOCKED_METADATA_HOSTS.has(normalized)) return true
  const ipv4 = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (ipv4 && BLOCKED_METADATA_IPV4_PREFIXES.some((blocked) => isSameIpv4(ipv4, blocked))) {
    return true
  }
  const ipv6 = parseIpv6Address(normalized)
  if (ipv6 && isSameIpv4(ipv6, AWS_EC2_IPV6_METADATA_HEXTETS)) return true
  return false
}

function parseSafeFetchUrl(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username.length > 0 || parsed.password.length > 0) return null
    if (!parsed.hostname || isBlockedMetadataHost(parsed.hostname)) return null
    return parsed
  } catch {
    return null
  }
}

export function normalizeFetchableFaviconOrigin(rawOrigin: string) {
  const parsed = parseSafeFetchUrl(rawOrigin.trim())
  if (!parsed) return null
  return `${parsed.protocol}//${parsed.host.toLowerCase()}`
}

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

async function fetchFollowingSafeRedirects(
  initialUrl: string,
  accept: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
) {
  let currentUrl = initialUrl
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    if (!parseSafeFetchUrl(currentUrl)) return null
    const response = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      headers: { Accept: accept },
      signal,
    })

    if (response.status >= HTTP_REDIRECT_MIN && response.status <= HTTP_REDIRECT_MAX) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      if (!location || hop === MAX_REDIRECT_HOPS) return null
      try {
        currentUrl = new URL(location, currentUrl).href
      } catch {
        return null
      }
      continue
    }

    return { response, finalUrl: currentUrl }
  }
  return null
}

async function tryFetchImageDataUrl(url: string, signal: AbortSignal, fetchImpl: typeof fetch) {
  try {
    const result = await fetchFollowingSafeRedirects(url, 'image/*,*/*;q=0.5', signal, fetchImpl)
    if (!result || !result.response.ok) {
      await result?.response.body?.cancel().catch(() => undefined)
      return null
    }
    const bytes = await readBoundedBytes(result.response, MAX_FAVICON_IMAGE_BYTES, {
      truncateAtMax: false,
    })
    return bytes ? encodeSafeFaviconDataUrl(bytes) : null
  } catch {
    return null
  }
}

async function fetchFirstCandidateIcon(
  candidates: readonly string[],
  baseUrl: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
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
    const fetched = await tryFetchImageDataUrl(resolvedUrl, signal, fetchImpl)
    if (fetched) return fetched
  }
  return null
}

async function tryDiscoverFromHtml(origin: string, signal: AbortSignal, fetchImpl: typeof fetch) {
  try {
    const result = await fetchFollowingSafeRedirects(
      `${origin}/`,
      'text/html,application/xhtml+xml;q=0.9',
      signal,
      fetchImpl,
    )
    if (!result || !result.response.ok) {
      await result?.response.body?.cancel().catch(() => undefined)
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
    if (!bytes) return null
    const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    const candidates = extractFaviconCandidatesFromHtml(html)
    return await fetchFirstCandidateIcon(candidates, result.finalUrl, signal, fetchImpl)
  } catch {
    return null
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

async function resolveOriginFaviconUncached(origin: string, fetchImpl: typeof fetch) {
  const signal = AbortSignal.timeout(FAVICON_FETCH_TIMEOUT_MS)
  const direct = await tryFetchImageDataUrl(`${origin}/favicon.ico`, signal, fetchImpl)
  if (direct) return direct
  return tryDiscoverFromHtml(origin, signal, fetchImpl)
}

/**
 * Fetches a verified `data:` favicon URL for `rawOrigin`, deduplicating concurrent requests and
 * caching both hits and misses in memory.
 */
export async function fetchFaviconForOrigin(
  rawOrigin: string,
  options?: { readonly fetchImpl?: typeof fetch; readonly now?: () => number },
) {
  const origin = normalizeFetchableFaviconOrigin(rawOrigin)
  if (!origin) return null

  const now = options?.now ?? Date.now
  const currentTime = now()
  const cached = faviconCache.get(origin)
  if (cached && cached.expiresAt > currentTime) return cached.dataUrl

  const existing = inFlightByOrigin.get(origin)
  if (existing) return existing

  const fetchImpl = options?.fetchImpl ?? globalThis.fetch
  const pending = resolveOriginFaviconUncached(origin, fetchImpl)
    .then((dataUrl) => {
      writeCacheEntry(origin, dataUrl, now())
      return dataUrl
    })
    .catch(() => {
      writeCacheEntry(origin, null, now())
      return null
    })
    .finally(() => {
      inFlightByOrigin.delete(origin)
    })

  inFlightByOrigin.set(origin, pending)
  return pending
}

export function resetFaviconFetchCacheForTests() {
  faviconCache.clear()
  inFlightByOrigin.clear()
}
