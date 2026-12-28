/**
 * DNS-pinned HTTP transport and cloud-metadata / link-local SSRF guard for direct favicon fetches.
 * Resolves every hostname (including redirects and HTML icon candidates) before connecting and
 * pins the validated IP address into an undici Agent to prevent DNS-rebinding attacks.
 */
import { normalizeHostname } from '@shared/utils/favicon'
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
const IPV4_LINK_LOCAL_FIRST = 169
const IPV4_LINK_LOCAL_SECOND = 254
const IPV6_LINK_LOCAL_MASK = 0xffc0
const IPV6_LINK_LOCAL_PREFIX = 0xfe80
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

export function isBlockedFaviconAddress(address: string) {
  const normalized = normalizeHostname(address)
  if (!normalized || BLOCKED_METADATA_HOSTS.has(normalized)) return true

  const ipv4 = parseIpv4Address(normalized) ?? parseIpv4MappedIpv6Address(normalized)
  if (ipv4) {
    if (ipv4[0] === 0) return true
    if (ipv4[0] === IPV4_LINK_LOCAL_FIRST && ipv4[1] === IPV4_LINK_LOCAL_SECOND) return true
    if (isSameAddress(ipv4, ALIBABA_METADATA_IPV4)) return true
    return false
  }

  const ipv6 = parseIpv6Address(normalized)
  if (!ipv6) return false
  if (ipv6.every((hextet) => hextet === 0)) return true
  if (((ipv6[0] ?? 0) & IPV6_LINK_LOCAL_MASK) === IPV6_LINK_LOCAL_PREFIX) return true
  return isSameAddress(ipv6, AWS_EC2_IPV6_METADATA_HEXTETS)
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

async function resolveAndValidateTarget(url: URL, resolveHostname: HostnameResolver) {
  const hostname = normalizeHostname(url.hostname)
  if (!hostname || isBlockedFaviconAddress(hostname)) return null

  let addresses: readonly { readonly address: string; readonly family: number }[]
  try {
    addresses = await resolveHostname(hostname, { all: true, verbatim: true })
  } catch {
    return null
  }
  if (addresses.length === 0) return null
  if (addresses.some((entry) => isBlockedFaviconAddress(entry.address))) return null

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
  try {
    const response = await globalThis.fetch(url, requestInit)
    return {
      response,
      close: () => dispatcher.close().catch(() => undefined),
    }
  } catch (error) {
    await dispatcher.close().catch(() => undefined)
    throw error
  }
}

export async function fetchFollowingSafeRedirects(
  initialUrl: string,
  accept: string,
  signal: AbortSignal,
  runtime: FaviconFetchRuntime,
) {
  let currentUrl = initialUrl
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
    const parsedUrl = parseSafeFetchUrl(currentUrl)
    if (!parsedUrl) return null
    const target = await resolveAndValidateTarget(parsedUrl, runtime.resolveHostname)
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
