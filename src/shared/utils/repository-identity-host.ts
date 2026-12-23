import {
  type IpAddress,
  ipFromString,
  ipv4ToOctets,
  isIpv4Address,
  isIpv4Mapped,
  isLinkLocal,
  isLoopback,
  isPrivate,
  isUniqueLocal,
  isUnspecified,
} from 'effect/net/NetAddress'
import * as Result from 'effect/Result'

/** What a host may hold before it is parsed: no space, path, query, user or escape. */
const HOST_CHARACTERS = /^[^\s/?#@\\%]+$/u
const SURROUNDING_BRACKETS = /^\[|\]$/gu
const TRAILING_DOT = /\.$/u
const IPV6_HOST = /:/u
/** An IPv4 address as the URL parser writes every numeric form (`127.1`, `0x7f000001`). */
const DOTTED_QUAD = /^\d+\.\d+\.\d+\.\d+$/u
/** A domain name of two labels or more; one label (`gitserver`, `work`) names no one machine. */
const DOMAIN = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/u
/**
 * Names that each network or computer gives its own machines, or that name none: the special-use
 * names of RFC 6761 (`test`, `invalid`, `example`, `localhost`) and mDNS (`local`), and names in
 * private use that ICANN keeps out of the root for the collisions they cause (`internal`, `lan`,
 * `localdomain`, `home.arpa`, `corp`, `home`, `intranet`, `private`, `mail`). `example.com`,
 * `.org` and `.net` are ordinary names one level down, and stay shared.
 */
const PER_NETWORK_SUFFIXES = [
  'localhost',
  'local',
  'test',
  'invalid',
  'example',
  'internal',
  'lan',
  'localdomain',
  'home.arpa',
  'corp',
  'home',
  'intranet',
  'private',
  'mail',
]
/** 100.64.0.0/10, the shared address space carrier NAT and Tailscale give out per network. */
const CARRIER_NAT_FIRST_OCTET = 100
const CARRIER_NAT_SECOND_OCTET_FROM = 64
const CARRIER_NAT_SECOND_OCTET_BELOW = 128

/** Whether an IPv4 address reaches the same machine from every network. */
function isGlobalIpv4(octets: readonly number[]) {
  const [first, second = 0] = octets
  return (
    first !== 0 &&
    !(
      first === CARRIER_NAT_FIRST_OCTET &&
      second >= CARRIER_NAT_SECOND_OCTET_FROM &&
      second < CARRIER_NAT_SECOND_OCTET_BELOW
    )
  )
}

/**
 * Whether an address reaches the same machine from every computer: not loopback, unspecified,
 * link-local, private, unique-local or carrier NAT, an IPv4-mapped address judged as its IPv4.
 */
function isGlobalAddress(address: IpAddress): boolean {
  if (isLoopback(address) || isUnspecified(address) || isLinkLocal(address)) return false
  if (isIpv4Address(address)) return !isPrivate(address) && isGlobalIpv4(ipv4ToOctets(address))
  if (isIpv4Mapped(address)) return isGlobalAddressText(String(address).split(':').at(-1) ?? '')
  return !isUniqueLocal(address)
}

function isGlobalAddressText(text: string) {
  const parsed = ipFromString(text)
  return Result.isSuccess(parsed) && isGlobalAddress(parsed.success)
}

/** A host as the URL parser writes it: lowercase, punycode, every IPv4 form dotted; or null. */
function canonicalHost(host: string) {
  const bare = host.replace(SURROUNDING_BRACKETS, '').replace(TRAILING_DOT, '')
  if (bare === '' || !HOST_CHARACTERS.test(bare)) return null
  try {
    return new URL(`http://${IPV6_HOST.test(bare) ? `[${bare}]` : bare}/`).hostname
  } catch {
    return null
  }
}

/**
 * A remote's host as a key when it names the same machine from every Environment, else null.
 *
 * Only a domain name of two labels or more outside `PER_NETWORK_SUFFIXES` (`.test`, `.local`,
 * `.internal`, `.corp` and the rest), and an IP address outside loopback, private, link-local,
 * unique-local and carrier NAT ranges are. A single label (`gitserver`, an ssh_config alias such
 * as `work`) or a loopback address names another machine, or none, on each Environment. An IPv6
 * address keeps its brackets.
 */
export function sharedRemoteHost(host: string) {
  const canonical = canonicalHost(host)
  if (canonical === null) return null
  if (canonical.startsWith('[')) {
    return isGlobalAddressText(canonical.replace(SURROUNDING_BRACKETS, '')) ? canonical : null
  }
  if (DOTTED_QUAD.test(canonical)) return isGlobalAddressText(canonical) ? canonical : null
  if (!DOMAIN.test(canonical)) return null
  const perNetwork = PER_NETWORK_SUFFIXES.some(
    (suffix) => canonical === suffix || canonical.endsWith(`.${suffix}`),
  )
  return perNetwork ? null : canonical
}
