/**
 * DNS-pinned HTTP transport and cloud-metadata / link-local SSRF guard for direct favicon fetches.
 * Resolves every hostname (including redirects and HTML icon candidates) before connecting and
 * pins the validated IP address into an undici Agent to prevent DNS-rebinding attacks.
 */
import { isPublicFaviconHost, normalizeHostname } from '@shared/utils/favicon'
import {
  parseIpv4Address,
  parseIpv4MappedIpv6Address,
  parseIpv6Address,
} from '@shared/utils/ip-address-privacy'
import type { Dispatcher1Wrapper } from 'undici'
import type { HostnameResolver } from '../adapters/mcp/runtime/secure-fetch-addresses'
import { ipFamily } from '../adapters/mcp/runtime/secure-fetch-loopback'
import { loadUndici } from '../adapters/undici/undici'

const MAX_REDIRECT_HOPS = 3
const HTTP_REDIRECT_MIN = 300
const HTTP_REDIRECT_MAX = 399
const IP_FAMILY_V4 = 4
const IP_FAMILY_V6 = 6
const IPV4_LOOPBACK_FIRST = 127
const IPV4_LINK_LOCAL_FIRST = 169
const IPV4_LINK_LOCAL_SECOND = 254
const IPV6_LINK_LOCAL_MASK = 0xffc0
const IPV6_LINK_LOCAL_PREFIX = 0xfe80
const IPV6_MULTICAST_MASK = 0xff00
const IPV6_MULTICAST_PREFIX = 0xff00
const IPV6_NAT64_FIRST = 0x0064
const IPV6_NAT64_SECOND = 0xff9b
const IPV6_6TO4_FIRST = 0x2002
const IPV6_TEREDO_FIRST = 0x2001
const IPV6_MAPPED_MARKER = 0xffff
const IPV6_6TO4_HIGH_INDEX = 1
const IPV6_6TO4_LOW_INDEX = 2
const IPV6_TAIL_HIGH_INDEX = 6
const IPV6_TAIL_LOW_INDEX = 7
const IPV6_PREFIX_INDEX_2 = 2
const IPV6_PREFIX_INDEX_4 = 4
const IPV6_PREFIX_INDEX_5 = 5
const IPV6_PREFIX_INDEX_6 = 6
const BYTE_SHIFT = 8
const BYTE_MASK = 0xff
const AWS_EC2_IPV6_METADATA_HEXTETS = [0xfd00, 0x0ec2, 0, 0, 0, 0, 0, 0x0254] as const
const ALIBABA_METADATA_IPV4 = [100, 100, 100, 200] as const

const BLOCKED_METADATA_HOSTS = new Set([
  '0.0.0.0',
  '::',
  'metadata.google.internal',
  'metadata.goog',
])

export interface PinnedFaviconTarget {
  readonly hostname: string
  readonly address: string
  readonly family: 4 | 6
}

export type FaviconFetchImpl = (
  url: string,
  init: RequestInit,
  target: PinnedFaviconTarget,
) => Promise<Response>

export interface FaviconFetchRuntime {
  readonly fetchImpl?: FaviconFetchImpl
  readonly resolveHostname: HostnameResolver
}

interface DispatcherRequestInit extends RequestInit {
  readonly dispatcher: Dispatcher1Wrapper
}

function isSameAddress(left: readonly number[], right: readonly number[]) {
  return left.length === right.length && left.every((part, index) => part === right[index])
}

function isBlockedIpv4Parts(parts: readonly number[]) {
  if (parts[0] === 0) return true
  if (parts[0] === IPV4_LINK_LOCAL_FIRST && parts[1] === IPV4_LINK_LOCAL_SECOND) return true
  return isSameAddress(parts, ALIBABA_METADATA_IPV4)
}

function extractEmbeddedIpv4(ipv6: readonly number[], highIndex: number, lowIndex: number) {
  const high = ipv6[highIndex] ?? 0
  const low = ipv6[lowIndex] ?? 0
  return [
    (high >>> BYTE_SHIFT) & BYTE_MASK,
    high & BYTE_MASK,
    (low >>> BYTE_SHIFT) & BYTE_MASK,
    low & BYTE_MASK,
  ]
}

function allZero(values: readonly number[], start: number, end: number) {
  for (let index = start; index < end; index += 1) {
    if (values[index] !== 0) return false
  }
  return true
}

function embeddedIpv4FromIpv6(ipv6: readonly number[]) {
  const first = ipv6[0] ?? 0
  if (first === IPV6_6TO4_FIRST) {
    return extractEmbeddedIpv4(ipv6, IPV6_6TO4_HIGH_INDEX, IPV6_6TO4_LOW_INDEX)
  }
  const isNat64 =
    first === IPV6_NAT64_FIRST &&
    ipv6[1] === IPV6_NAT64_SECOND &&
    (allZero(ipv6, IPV6_PREFIX_INDEX_2, IPV6_PREFIX_INDEX_6) || ipv6[IPV6_PREFIX_INDEX_2] === 1)
  const isMapped =
    allZero(ipv6, 0, IPV6_PREFIX_INDEX_5) && ipv6[IPV6_PREFIX_INDEX_5] === IPV6_MAPPED_MARKER
  const isTranslated =
    allZero(ipv6, 0, IPV6_PREFIX_INDEX_4) &&
    ipv6[IPV6_PREFIX_INDEX_4] === IPV6_MAPPED_MARKER &&
    ipv6[IPV6_PREFIX_INDEX_5] === 0
  const isCompatible =
    allZero(ipv6, 0, IPV6_PREFIX_INDEX_6) &&
    !(ipv6[IPV6_TAIL_HIGH_INDEX] === 0 && ipv6[IPV6_TAIL_LOW_INDEX] === 1)
  if (isNat64 || isMapped || isTranslated || isCompatible) {
    return extractEmbeddedIpv4(ipv6, IPV6_TAIL_HIGH_INDEX, IPV6_TAIL_LOW_INDEX)
  }
  return null
}

function isBlockedIpv6Hextets(ipv6: readonly number[]) {
  if (allZero(ipv6, 0, ipv6.length)) return true
  const first = ipv6[0] ?? 0
  if ((first & IPV6_LINK_LOCAL_MASK) === IPV6_LINK_LOCAL_PREFIX) return true
  if ((first & IPV6_MULTICAST_MASK) === IPV6_MULTICAST_PREFIX) return true
  if (isSameAddress(ipv6, AWS_EC2_IPV6_METADATA_HEXTETS)) return true
  if (first === IPV6_TEREDO_FIRST && ipv6[1] === 0) return true
  const embedded = embeddedIpv4FromIpv6(ipv6)
  return embedded !== null && isBlockedIpv4Parts(embedded)
}

export function isBlockedFaviconAddress(address: string) {
  const normalized = normalizeHostname(address)
  if (!normalized || BLOCKED_METADATA_HOSTS.has(normalized)) return true
  const ipv4 = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (ipv4) return isBlockedIpv4Parts(ipv4)
  const ipv6 = parseIpv6Address(normalized)
  return ipv6 !== null && isBlockedIpv6Hextets(ipv6)
}

function isLoopbackAddress(address: string) {
  const normalized = normalizeHostname(address)
  if (!normalized) return false
  const ipv4 = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (ipv4) return ipv4[0] === IPV4_LOOPBACK_FIRST
  const ipv6 = parseIpv6Address(normalized)
  if (!ipv6) return false
  if (allZero(ipv6, 0, IPV6_TAIL_LOW_INDEX) && ipv6[IPV6_TAIL_LOW_INDEX] === 1) return true
  const embedded = embeddedIpv4FromIpv6(ipv6)
  return embedded?.[0] === IPV4_LOOPBACK_FIRST
}

function isLoopbackHostname(hostname: string) {
  const normalized = normalizeHostname(hostname)
  return (
    normalized === 'localhost' || normalized.endsWith('.localhost') || isLoopbackAddress(normalized)
  )
}

function isAllowedTargetAddress(input: {
  readonly address: string
  readonly hostnameIsLoopback: boolean
  readonly requirePublic: boolean
}) {
  if (isBlockedFaviconAddress(input.address)) return false
  if (input.hostnameIsLoopback !== isLoopbackAddress(input.address)) return false
  return !input.requirePublic || isPublicFaviconHost(input.address)
}

function parseSafeFetchUrl(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username.length > 0 || parsed.password.length > 0) return null
    if (!parsed.hostname || isBlockedFaviconAddress(parsed.hostname)) return null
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

async function resolveAndValidateTarget(
  url: URL,
  allowedPrivateOrigin: string,
  resolveHostname: HostnameResolver,
) {
  const hostname = normalizeHostname(url.hostname)
  if (!hostname || isBlockedFaviconAddress(hostname)) return null
  const hopOrigin = `${url.protocol}//${url.host.toLowerCase()}`
  const requirePublic = hopOrigin !== allowedPrivateOrigin
  if (requirePublic && !isPublicFaviconHost(hostname)) return null

  let addresses: readonly { readonly address: string; readonly family: number }[]
  try {
    addresses = await resolveHostname(hostname, { all: true, verbatim: true })
  } catch {
    return null
  }
  if (addresses.length === 0) return null
  const hostnameIsLoopback = isLoopbackHostname(hostname)
  if (
    addresses.some(
      (entry) =>
        !isAllowedTargetAddress({ address: entry.address, hostnameIsLoopback, requirePublic }),
    )
  ) {
    return null
  }

  const selected = addresses[0]
  if (!selected) return null
  const family = ipFamily(selected.address)
  if (family !== IP_FAMILY_V4 && family !== IP_FAMILY_V6) return null
  const target: PinnedFaviconTarget = { hostname, address: selected.address, family }
  return target
}

function createPinnedLookup(target: PinnedFaviconTarget) {
  return (
    _hostname: string,
    options: {
      /** Node passes its LookupOptions, whose `all` may be an explicit undefined. */
      readonly all?: boolean | undefined
    },
    callback: (
      error: Error | null,
      address: string | { address: string; family: number }[],
      family?: number,
    ) => void,
  ) => {
    if (options.all) {
      callback(null, [{ address: target.address, family: target.family }])
      return
    }
    callback(null, target.address, target.family)
  }
}

async function executePinnedFetch(
  url: string,
  init: RequestInit,
  target: PinnedFaviconTarget,
  runtime: FaviconFetchRuntime,
) {
  if (runtime.fetchImpl) {
    const response = await runtime.fetchImpl(url, init, target)
    return { response, close: () => Promise.resolve() }
  }
  const undici = await loadUndici()
  const connect = {
    lookup: createPinnedLookup(target),
    ...(ipFamily(target.hostname) === 0 ? { servername: target.hostname } : {}),
  }
  const dispatcher = new undici.Dispatcher1Wrapper(new undici.Agent({ allowH2: false, connect }))
  const requestInit: DispatcherRequestInit = { ...init, dispatcher }
  const close = () => dispatcher.close().catch(() => undefined)
  try {
    return { response: await globalThis.fetch(url, requestInit), close }
  } catch (error) {
    await close()
    throw error
  }
}

export async function fetchFollowingSafeRedirects(
  initialUrl: string,
  allowedPrivateOrigin: string,
  accept: string,
  signal: AbortSignal,
  runtime: FaviconFetchRuntime,
) {
  let currentUrl = initialUrl
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const parsedUrl = parseSafeFetchUrl(currentUrl)
    if (!parsedUrl) return null
    const target = await resolveAndValidateTarget(
      parsedUrl,
      allowedPrivateOrigin,
      runtime.resolveHostname,
    )
    if (!target) return null

    const { response, close } = await executePinnedFetch(
      currentUrl,
      {
        method: 'GET',
        redirect: 'manual',
        credentials: 'omit',
        headers: { Accept: accept },
        signal,
      },
      target,
      runtime,
    )

    if (response.status >= HTTP_REDIRECT_MIN && response.status <= HTTP_REDIRECT_MAX) {
      const location = response.headers.get('location')
      await response.body?.cancel().catch(() => undefined)
      await close()
      if (!location || hop === MAX_REDIRECT_HOPS) return null
      try {
        currentUrl = new URL(location, currentUrl).href
      } catch {
        return null
      }
      continue
    }

    return { response, finalUrl: currentUrl, close }
  }
  return null
}
