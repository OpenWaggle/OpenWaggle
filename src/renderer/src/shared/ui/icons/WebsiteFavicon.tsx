import type { SourceControlProviderId } from '@shared/types/change-request'
import {
  faviconUrlForHost,
  normalizeHostname,
  resolveExternalWebLinkOrigin,
} from '@shared/utils/favicon'
import { resolveWebsiteBrandIcon } from '@shared/utils/link-brand-icon'
import { Globe } from 'lucide-react'
import { useEffect, useState } from 'react'
import { cn } from '@/shared/lib/cn'
import { api } from '@/shared/lib/ipc'
import { WebsiteBrandIcon } from './WebsiteBrandIcons'

const MAX_DIRECT_FAVICON_CACHE_ENTRIES = 256
const DIRECT_FAVICON_POSITIVE_TTL_MS = 30 * 60_000
const DIRECT_FAVICON_NEGATIVE_TTL_MS = 10 * 60_000

interface DirectFaviconCacheEntry {
  readonly dataUrl: string | null
  readonly expiresAt: number
}

const failedPublicFaviconHosts = new Set<string>()
const directFaviconByOrigin = new Map<string, DirectFaviconCacheEntry>()
const inFlightDirectFaviconByOrigin = new Map<string, Promise<string | null>>()

function readDirectFaviconCache(origin: string) {
  const entry = directFaviconByOrigin.get(origin)
  if (!entry) return undefined
  if (entry.expiresAt <= Date.now()) {
    directFaviconByOrigin.delete(origin)
    return undefined
  }
  return entry.dataUrl
}

function setDirectFaviconCache(origin: string, dataUrl: string | null) {
  if (directFaviconByOrigin.size >= MAX_DIRECT_FAVICON_CACHE_ENTRIES) {
    const oldestKey = directFaviconByOrigin.keys().next().value
    if (oldestKey !== undefined) directFaviconByOrigin.delete(oldestKey)
  }
  const ttlMs = dataUrl === null ? DIRECT_FAVICON_NEGATIVE_TTL_MS : DIRECT_FAVICON_POSITIVE_TTL_MS
  directFaviconByOrigin.set(origin, { dataUrl, expiresAt: Date.now() + ttlMs })
}

function requestDirectFavicon(origin: string) {
  const cached = readDirectFaviconCache(origin)
  if (cached !== undefined) return Promise.resolve(cached)
  const existing = inFlightDirectFaviconByOrigin.get(origin)
  if (existing) return existing
  if (!('fetchFavicon' in api)) return Promise.resolve(null)

  const pending = api
    .fetchFavicon(origin)
    .then((dataUrl) => {
      const normalizedResult = typeof dataUrl === 'string' && dataUrl.length > 0 ? dataUrl : null
      setDirectFaviconCache(origin, normalizedResult)
      return normalizedResult
    })
    .catch(() => {
      setDirectFaviconCache(origin, null)
      return null
    })
    .finally(() => {
      inFlightDirectFaviconByOrigin.delete(origin)
    })

  inFlightDirectFaviconByOrigin.set(origin, pending)
  return pending
}

function useDirectFavicon(origin: string | null, enabled: boolean) {
  const [resolved, setResolved] = useState<{
    readonly origin: string
    readonly dataUrl: string | null
  } | null>(null)

  const cached = origin ? readDirectFaviconCache(origin) : undefined
  const shouldFetch = enabled && origin !== null && cached === undefined

  useEffect(() => {
    if (!shouldFetch || origin === null || !('fetchFavicon' in api)) return
    let active = true
    void requestDirectFavicon(origin).then((dataUrl) => {
      if (active) setResolved({ origin, dataUrl })
    })
    return () => {
      active = false
    }
  }, [shouldFetch, origin])

  const dataUrl =
    cached !== undefined ? cached : resolved?.origin === origin ? resolved.dataUrl : null
  const markFailed = () => {
    if (!origin) return
    setDirectFaviconCache(origin, null)
    setResolved({ origin, dataUrl: null })
  }
  return { dataUrl, markFailed }
}

/**
 * Renders an external website icon in priority order:
 * 1. Built-in brand SVG (configured source-control provider, public/self-hosted host, or URL shape)
 * 2. Public website favicon via Google `faviconV2` (`t2.gstatic.com`, `nfrp=2`)
 * 3. Direct main-process favicon fetch (`shell:fetch-favicon`, validated `data:` image URL)
 * 4. Lucide Globe fallback when unavailable or auth-gated
 */
export function WebsiteFavicon({
  host,
  href,
  configuredProvider,
  className,
}: {
  readonly host: string
  readonly href?: string
  readonly configuredProvider?: SourceControlProviderId | null
  readonly className?: string
}) {
  const normalized = normalizeHostname(host)
  const origin = resolveExternalWebLinkOrigin(href) ?? (normalized ? `https://${normalized}` : null)
  const [failedPublicHost, setFailedPublicHost] = useState<string | null>(null)
  const iconClassName = cn('markdown-link-icon', className)

  const brandKind = resolveWebsiteBrandIcon(href ?? origin, configuredProvider)
  const publicFaviconUrl = brandKind === null ? faviconUrlForHost(normalized) : null
  const publicFailed =
    publicFaviconUrl === null ||
    failedPublicHost === normalized ||
    failedPublicFaviconHosts.has(normalized)
  const { dataUrl: directDataUrl, markFailed: markDirectFailed } = useDirectFavicon(
    origin,
    brandKind === null && publicFailed,
  )

  if (brandKind !== null) {
    return <WebsiteBrandIcon kind={brandKind} className={iconClassName} />
  }

  if (!publicFailed && publicFaviconUrl !== null) {
    return (
      <img
        src={publicFaviconUrl}
        alt=""
        aria-hidden="true"
        loading="lazy"
        draggable={false}
        data-website-favicon={normalized}
        className={cn(iconClassName, 'rounded-xs')}
        onError={() => {
          failedPublicFaviconHosts.add(normalized)
          setFailedPublicHost(normalized)
        }}
      />
    )
  }

  if (directDataUrl && origin !== null) {
    return (
      <img
        src={directDataUrl}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-direct-favicon={origin}
        className={cn(iconClassName, 'rounded-xs')}
        onError={markDirectFailed}
      />
    )
  }

  return <Globe aria-hidden="true" data-favicon-fallback="globe" className={iconClassName} />
}

export function resetFailedFaviconHostsForTests() {
  failedPublicFaviconHosts.clear()
  directFaviconByOrigin.clear()
  inFlightDirectFaviconByOrigin.clear()
}
