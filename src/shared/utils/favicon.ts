/**
 * External website favicon URL resolution and host privacy classification.
 * Follows T3 Code's host-classification rules so private, loopback, and internal hostnames are
 * never sent to a third-party favicon service.
 */
import {
  isPrivateIpv4Address,
  isPrivateIpv6FirstHextet,
  isPublicIpv6Address,
  isSpecialPurposeIpv4Address,
  parseIpv4Address,
  parseIpv4MappedIpv6Address,
  parseIpv6Address,
} from './ip-address-privacy'

export const FAVICON_IMAGE_ORIGIN = 'https://t2.gstatic.com' as const

const DEFAULT_FAVICON_SIZE = 32
const IPV4_LOOPBACK_OCTET = 127

const PRIVATE_NETWORK_SUFFIXES = ['.localhost', '.local', '.home.arpa', '.ts.net'] as const

const PRIVATE_FAVICON_TLDS = [
  '.alt',
  '.corp',
  '.example',
  '.home',
  '.internal',
  '.intranet',
  '.invalid',
  '.lan',
  '.localdomain',
  '.onion',
  '.private',
  '.test',
] as const

const INTERNAL_HOST_LABELS = ['corp', 'internal', 'intranet'] as const

export function normalizeHostname(host: string) {
  return host
    .toLowerCase()
    .replace(/^\[|\]$/gu, '')
    .replace(/\.+$/u, '')
}

function isLocalLoopbackHost(normalized: string) {
  if (normalized === 'localhost' || normalized === '::1') return true
  return parseIpv4Address(normalized)?.[0] === IPV4_LOOPBACK_OCTET
}

function hasPrivateNetworkName(normalized: string) {
  if (normalized === '::' || normalized === 'home.arpa' || isLocalLoopbackHost(normalized)) {
    return true
  }
  if (!normalized.includes('.') && !normalized.includes(':')) return true
  return PRIVATE_NETWORK_SUFFIXES.some((suffix) => normalized.endsWith(suffix))
}

function isPrivateNetworkHost(normalized: string) {
  if (hasPrivateNetworkName(normalized)) return true
  const parts = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (parts) return isPrivateIpv4Address(parts)
  return isPrivateIpv6FirstHextet(normalized)
}

export function isPublicFaviconHost(host: string) {
  if (host.endsWith('..')) return false
  const normalized = normalizeHostname(host)
  if (!normalized || isPrivateNetworkHost(normalized)) return false
  if (
    PRIVATE_FAVICON_TLDS.some(
      (suffix) => normalized === suffix.slice(1) || normalized.endsWith(suffix),
    )
  ) {
    return false
  }
  if (
    normalized
      .split('.')
      .some((label) => INTERNAL_HOST_LABELS.some((internalLabel) => internalLabel === label))
  ) {
    return false
  }
  const ipv4 = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (ipv4) return !isSpecialPurposeIpv4Address(ipv4)
  if (!normalized.includes(':')) return true
  const ipv6 = parseIpv6Address(normalized)
  return ipv6 !== null && isPublicIpv6Address(ipv6)
}

export function resolveExternalWebLinkHost(href: string | null | undefined) {
  if (!href) return null
  try {
    const url = new URL(href.startsWith('//') ? `https:${href}` : href)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.hostname ? url.hostname.toLowerCase() : null
  } catch {
    return null
  }
}

export function resolveExternalWebLinkOrigin(href: string | null | undefined) {
  if (!href) return null
  try {
    const url = new URL(href.startsWith('//') ? `https:${href}` : href)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    return url.host ? `${url.protocol}//${url.host.toLowerCase()}` : null
  } catch {
    return null
  }
}

/**
 * Google's s2/favicons returns a 404 globe PNG when a site has no favicon, which `<img>` treats as
 * loaded. `nfrp=2` on the faviconV2 endpoint makes a missing favicon return an empty 404 instead so
 * `<img>` fires `onError` and falls back to the local Globe icon.
 */
export function faviconUrlForHost(host: string, size = DEFAULT_FAVICON_SIZE) {
  const normalized = normalizeHostname(host)
  if (!normalized || !isPublicFaviconHost(normalized)) return null
  return `${FAVICON_IMAGE_ORIGIN}/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&url=${encodeURIComponent(`http://${normalized}`)}&size=${String(size)}`
}
