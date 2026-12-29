/**
 * Keeps inline visualizations off the person's computer and local network (ADR 0111). The content
 * policy opens the public web over `https:`; this check refuses a request whose host is, or
 * resolves to, a loopback, private, link-local or otherwise local address. The addresses are
 * judged by `@shared/utils/local-network-address`; only the lookup lives here.
 */
import {
  isIpAddressLiteral,
  isLocalNetworkAddress,
  isLocalNetworkHostname,
} from '@shared/utils/local-network-address'
import { type HostnameResolver, resolveHostname } from '../../platform/dns-lookup'

const CHECKED_PROTOCOLS = new Set(['http:', 'https:', 'ws:', 'wss:'])
const VERDICT_TTL_MS = 30_000
const MAX_CACHED_HOSTS = 256

interface CachedVerdict {
  readonly local: Promise<boolean>
  readonly expiresAt: number
}

/** Whether a request URL names a host the local network check applies to (not a data or blob URL). */
function networkHostOf(url: string) {
  try {
    const parsed = new URL(url)
    return CHECKED_PROTOCOLS.has(parsed.protocol) ? parsed.hostname : undefined
  } catch {
    // A URL that cannot be parsed is not one Chromium will fetch.
    return undefined
  }
}

/**
 * A check that answers whether a request URL reaches the person's computer or local network. A host
 * name is resolved with `dns.lookup` semantics (every address) and is local when any address is;
 * a name that does not resolve is refused, since it cannot be shown to be public. Verdicts are
 * kept for a short time so a page's many requests to one host resolve it once.
 */
export function createLocalNetworkRequestCheck(
  resolver: HostnameResolver = resolveHostname,
  now: () => number = Date.now,
) {
  const verdicts = new Map<string, CachedVerdict>()

  async function resolvesToLocalNetwork(host: string) {
    try {
      const addresses = await resolver(host, { all: true, verbatim: true })
      if (addresses.length === 0) return true
      return addresses.some(({ address }) => isLocalNetworkAddress(address))
    } catch {
      return true
    }
  }

  function remember(host: string) {
    const cached = verdicts.get(host)
    if (cached && cached.expiresAt > now()) return cached.local
    if (verdicts.size >= MAX_CACHED_HOSTS) {
      for (const [key, verdict] of verdicts) {
        if (verdict.expiresAt <= now()) verdicts.delete(key)
      }
      if (verdicts.size >= MAX_CACHED_HOSTS) verdicts.clear()
    }
    const local = resolvesToLocalNetwork(host)
    verdicts.set(host, { local, expiresAt: now() + VERDICT_TTL_MS })
    return local
  }

  return async function reachesLocalNetwork(url: string) {
    const host = networkHostOf(url)
    if (host === undefined) return false
    if (isLocalNetworkHostname(host)) return true
    if (isIpAddressLiteral(host)) return false
    return remember(host.toLowerCase())
  }
}
