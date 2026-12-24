import {
  type IpAddress,
  ipFromString,
  ipFromStringUnsafe,
  ipv4ToOctets,
  ipv6ToSegments,
  isIpv4Address,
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
 * `localdomain`, `home.arpa`, `corp`, `home`, `intranet`, `private`, `mail`), and the wildcard
 * DNS services whose names answer with the address they spell, loopback included (`nip.io`,
 * `sslip.io`, `xip.io`, `localtest.me`, `lvh.me`). `example.com`, `.org` and `.net` are
 * ordinary names one level down, and stay shared.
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
  'nip.io',
  'sslip.io',
  'xip.io',
  'localtest.me',
  'lvh.me',
]
const IPV4_PART_BITS = 8
const IPV6_PART_BITS = 16

/**
 * The address ranges that name a different machine, or none, from each network, or that hide an
 * IPv4 address inside an IPv6 one:
 *
 * - IPv4: this network (0/8), private (10/8, 172.16/12, 192.168/16), carrier NAT and Tailscale
 *   (100.64/10), loopback (127/8), link-local (169.254/16), IETF protocol assignments
 *   (192.0.0/24), documentation (192.0.2/24, 198.51.100/24, 203.0.113/24), the deprecated 6to4
 *   relay anycast (192.88.99/24), benchmarking (198.18/15), multicast (224/4), and reserved
 *   (240/4, which holds the broadcast 255.255.255.255).
 * - IPv6: IPv4-compatible (::/96, which holds `::` and `::1`), IPv4-mapped (::ffff:0:0/96) and
 *   IPv4-translated (::ffff:0:0:0/96), NAT64 (64:ff9b::/32, which holds the local-use
 *   64:ff9b:1::/48), discard-only (100::/64), Teredo (2001::/32), documentation
 *   (2001:db8::/32, and 3fff::/20 from RFC 9637), 6to4 (2002::/16), unique-local (fc00::/7),
 *   link-local (fe80::/10), site-local (fec0::/10) and multicast (ff00::/8).
 */
const NON_GLOBAL_RANGES = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
  '::/96',
  '::ffff:0:0/96',
  '::ffff:0:0:0/96',
  '64:ff9b::/32',
  '100::/64',
  '2001::/32',
  '2001:db8::/32',
  '2002::/16',
  // IPv6 documentation, RFC 9637.
  '3fff::/20',
  'fc00::/7',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
].map((range) => {
  const [base = '', length = ''] = range.split('/')
  const address = ipFromStringUnsafe(base)
  const width = isIpv4Address(address) ? IPV4_PART_BITS : IPV6_PART_BITS
  return { parts: addressParts(address), length: Number(length), width }
})
const BINARY = 2

/** An address as its octets (IPv4) or 16-bit segments (IPv6). */
function addressParts(address: IpAddress) {
  const parts: readonly number[] = isIpv4Address(address)
    ? ipv4ToOctets(address)
    : ipv6ToSegments(address)
  return parts
}

/**
 * Whether an address's parts start with the first `length` bits of a range's, each part `width`
 * bits wide. An address of the other family has another number of parts and is never in it.
 */
function inRange(parts: readonly number[], range: (typeof NON_GLOBAL_RANGES)[number]) {
  if (parts.length !== range.parts.length) return false
  return parts.every((part, index) => {
    const compared = Math.min(Math.max(range.length - index * range.width, 0), range.width)
    const unit = BINARY ** (range.width - compared)
    return Math.floor(part / unit) === Math.floor((range.parts[index] ?? 0) / unit)
  })
}

/** Whether an address reaches the same machine from every computer (`NON_GLOBAL_RANGES`). */
function isGlobalAddress(address: IpAddress) {
  const parts = addressParts(address)
  return !NON_GLOBAL_RANGES.some((range) => inRange(parts, range))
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
 * `.internal`, `.corp`, `nip.io` and the rest), and an IP address outside `NON_GLOBAL_RANGES`
 * (loopback, private, link-local, documentation, multicast, reserved, an IPv4 inside an IPv6)
 * are. A single label (`gitserver`, an ssh_config alias such as `work`) or a loopback address
 * names another machine, or none, on each Environment. An IPv6 address keeps its brackets.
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
