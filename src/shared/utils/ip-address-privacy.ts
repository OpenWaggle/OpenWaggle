/**
 * IPv4 and IPv6 privacy / special-purpose address classification used by `favicon.ts` so private
 * or non-routable IP literals never leave the app for a third-party favicon service.
 */

const MAX_IPV4_OCTET = 255
const IPV4_PART_COUNT = 4
const IPV6_HEXTET_COUNT = 8
const IPV6_BITS_PER_HEXTET = 16
const IPV6_HEX_RADIX = 16
const IPV6_HEXTET_MASK = 0xffff
const BYTE_SHIFT = 8
const BYTE_MASK = 0xff
const THIRD_OCTET_INDEX = 2

const IPV4_CLASS_A_PRIVATE = 10
const IPV4_LOOPBACK = 127
const IPV4_SHARED_PREFIX = 100
const IPV4_SHARED_MIN = 64
const IPV4_SHARED_MAX = 127
const IPV4_CLASS_B_PREFIX = 172
const IPV4_CLASS_B_MIN = 16
const IPV4_CLASS_B_MAX = 31
const IPV4_CLASS_C_FIRST = 192
const IPV4_CLASS_C_SECOND = 168
const IPV4_LINK_LOCAL_FIRST = 169
const IPV4_LINK_LOCAL_SECOND = 254
const IPV4_BENCHMARK_FIRST = 198
const IPV4_BENCHMARK_MIN = 18
const IPV4_BENCHMARK_MAX = 19
const IPV4_MULTICAST_MIN = 224
const IPV4_TEST_NET_1_THIRD = 2
const IPV4_6TO4_RELAY_SECOND = 88
const IPV4_6TO4_RELAY_THIRD = 99
const IPV4_TEST_NET_2_SECOND = 51
const IPV4_TEST_NET_2_THIRD = 100
const IPV4_TEST_NET_3_FIRST = 203
const IPV4_TEST_NET_3_THIRD = 113

const IPV6_ULA_MASK = 0xfe00
const IPV6_ULA_PREFIX = 0xfc00
const IPV6_LINK_LOCAL_MASK = 0xffc0
const IPV6_LINK_LOCAL_PREFIX = 0xfe80
const IPV6_GLOBAL_UNICAST_MASK = 0xe000
const IPV6_GLOBAL_UNICAST_PREFIX = 0x2000
const IPV6_NAT64_FIRST = 0x0064
const IPV6_NAT64_SECOND = 0xff9b
const IPV6_NAT64_PREFIX_LENGTH = 96
const IPV6_NAT64_IPV4_HIGH_INDEX = 6
const IPV6_NAT64_IPV4_LOW_INDEX = 7
const IPV6_IETF_FIRST = 0x2001
const IPV6_IETF_PREFIX_LENGTH = 23
const IPV6_AMT_SECOND = 3
const IPV6_AMT_PREFIX_LENGTH = 32
const IPV6_AS112_SECOND = 4
const IPV6_AS112_THIRD = 0x0112
const IPV6_AS112_PREFIX_LENGTH = 48
const IPV6_ORCHIDV2_SECOND = 0x20
const IPV6_DRONE_SECOND = 0x30
const IPV6_SMALL_PREFIX_LENGTH = 28
const IPV6_DOC_SECOND = 0x0db8
const IPV6_DOC_PREFIX_LENGTH = 32
const IPV6_6TO4_FIRST = 0x2002
const IPV6_6TO4_PREFIX_LENGTH = 16
const IPV6_DOC_NEW_FIRST = 0x3fff
const IPV6_DOC_NEW_MASK = 0xf000
const IPV6_PUBLIC_LAST_HEXTETS = [1, 2, 3] as const
const IPV6_MAPPED_HEXTET_COUNT = 2
const IPV6_ZERO_RANGE_START = 2
const IPV6_ZERO_RANGE_END = 7

const HEXTET_PATTERN = /^[\da-f]{1,4}$/u

function isHexHextet(part: string) {
  return HEXTET_PATTERN.test(part)
}

export function parseIpv4Address(normalizedHost: string) {
  const parts = normalizedHost.split('.').map(Number)
  return parts.length === IPV4_PART_COUNT &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= MAX_IPV4_OCTET)
    ? parts
    : null
}

export function parseIpv4MappedIpv6Address(normalizedHost: string) {
  if (!normalizedHost.startsWith('::ffff:')) return null
  const suffix = normalizedHost.slice('::ffff:'.length)
  const dotted = parseIpv4Address(suffix)
  if (dotted) return dotted
  const hextets = suffix.split(':')
  if (hextets.length !== IPV6_MAPPED_HEXTET_COUNT || hextets.some((part) => !isHexHextet(part))) {
    return null
  }
  const high = Number.parseInt(hextets[0] ?? '0', IPV6_HEX_RADIX)
  const low = Number.parseInt(hextets[1] ?? '0', IPV6_HEX_RADIX)
  return [
    (high >>> BYTE_SHIFT) & BYTE_MASK,
    high & BYTE_MASK,
    (low >>> BYTE_SHIFT) & BYTE_MASK,
    low & BYTE_MASK,
  ]
}

export function parseIpv6Address(normalizedHost: string) {
  if (!normalizedHost.includes(':')) return null
  const halves = normalizedHost.split('::')
  if (halves.length > IPV6_MAPPED_HEXTET_COUNT) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves[1] ? halves[1].split(':') : []
  if ([...head, ...tail].some((part) => !isHexHextet(part))) return null
  const missing = IPV6_HEXTET_COUNT - head.length - tail.length
  const isSingleHalfInvalid = halves.length === 1 && missing !== 0
  const isCompressedInvalid = halves.length === IPV6_MAPPED_HEXTET_COUNT && missing < 1
  if (isSingleHalfInvalid || isCompressedInvalid) return null
  return [...head, ...Array.from({ length: missing }, () => '0'), ...tail].map((part) =>
    Number.parseInt(part, IPV6_HEX_RADIX),
  )
}

function ipv6PrefixMatches(
  address: readonly number[],
  prefix: readonly number[],
  prefixLength: number,
) {
  const fullHextets = Math.floor(prefixLength / IPV6_BITS_PER_HEXTET)
  if (address.slice(0, fullHextets).some((part, index) => part !== prefix[index])) return false
  const remainingBits = prefixLength % IPV6_BITS_PER_HEXTET
  if (remainingBits === 0) return true
  const mask = (IPV6_HEXTET_MASK << (IPV6_BITS_PER_HEXTET - remainingBits)) & IPV6_HEXTET_MASK
  return ((address[fullHextets] ?? 0) & mask) === ((prefix[fullHextets] ?? 0) & mask)
}

function inRange(value: number, min: number, max: number) {
  return value >= min && value <= max
}

export function isPrivateIpv4Address(parts: readonly number[]) {
  const first = parts[0] ?? 0
  const second = parts[1] ?? 0
  if (first === 0 || first === IPV4_CLASS_A_PRIVATE || first === IPV4_LOOPBACK) return true
  if (first === IPV4_SHARED_PREFIX && inRange(second, IPV4_SHARED_MIN, IPV4_SHARED_MAX)) {
    return true
  }
  if (first === IPV4_CLASS_B_PREFIX && inRange(second, IPV4_CLASS_B_MIN, IPV4_CLASS_B_MAX)) {
    return true
  }
  if (first === IPV4_CLASS_C_FIRST && second === IPV4_CLASS_C_SECOND) return true
  if (first === IPV4_LINK_LOCAL_FIRST && second === IPV4_LINK_LOCAL_SECOND) return true
  return first === IPV4_BENCHMARK_FIRST && inRange(second, IPV4_BENCHMARK_MIN, IPV4_BENCHMARK_MAX)
}

function isDocumentationOrRelayIpv4(first: number, second: number, third: number) {
  if (first === IPV4_CLASS_C_FIRST && second === 0) {
    return third === 0 || third === IPV4_TEST_NET_1_THIRD
  }
  if (first === IPV4_CLASS_C_FIRST) {
    return second === IPV4_6TO4_RELAY_SECOND && third === IPV4_6TO4_RELAY_THIRD
  }
  if (first === IPV4_BENCHMARK_FIRST) {
    return second === IPV4_TEST_NET_2_SECOND && third === IPV4_TEST_NET_2_THIRD
  }
  return first === IPV4_TEST_NET_3_FIRST && second === 0 && third === IPV4_TEST_NET_3_THIRD
}

export function isSpecialPurposeIpv4Address(parts: readonly number[]) {
  const first = parts[0] ?? 0
  const second = parts[1] ?? 0
  const third = parts[THIRD_OCTET_INDEX] ?? 0
  return (
    isPrivateIpv4Address(parts) ||
    first >= IPV4_MULTICAST_MIN ||
    isDocumentationOrRelayIpv4(first, second, third)
  )
}

export function isPrivateIpv6FirstHextet(normalizedHost: string) {
  const firstIpv6Token = normalizedHost.split(':', 1)[0] ?? ''
  if (!normalizedHost.includes(':') || !isHexHextet(firstIpv6Token)) return false
  const firstHextet = Number.parseInt(firstIpv6Token, IPV6_HEX_RADIX)
  return (
    Number.isInteger(firstHextet) &&
    ((firstHextet & IPV6_ULA_MASK) === IPV6_ULA_PREFIX ||
      (firstHextet & IPV6_LINK_LOCAL_MASK) === IPV6_LINK_LOCAL_PREFIX)
  )
}

function isPublicIetfProtocolIpv6(ipv6: readonly number[]) {
  const second = ipv6[1] ?? 0
  const last = ipv6[IPV6_NAT64_IPV4_LOW_INDEX] ?? 0
  const isPortControlAnycast =
    second === 1 &&
    ipv6.slice(IPV6_ZERO_RANGE_START, IPV6_ZERO_RANGE_END).every((part) => part === 0) &&
    IPV6_PUBLIC_LAST_HEXTETS.some((allowed) => allowed === last)
  return (
    isPortControlAnycast ||
    ipv6PrefixMatches(
      ipv6,
      [IPV6_IETF_FIRST, IPV6_AMT_SECOND, 0, 0, 0, 0, 0, 0],
      IPV6_AMT_PREFIX_LENGTH,
    ) ||
    ipv6PrefixMatches(
      ipv6,
      [IPV6_IETF_FIRST, IPV6_AS112_SECOND, IPV6_AS112_THIRD, 0, 0, 0, 0, 0],
      IPV6_AS112_PREFIX_LENGTH,
    ) ||
    ipv6PrefixMatches(
      ipv6,
      [IPV6_IETF_FIRST, IPV6_ORCHIDV2_SECOND, 0, 0, 0, 0, 0, 0],
      IPV6_SMALL_PREFIX_LENGTH,
    ) ||
    ipv6PrefixMatches(
      ipv6,
      [IPV6_IETF_FIRST, IPV6_DRONE_SECOND, 0, 0, 0, 0, 0, 0],
      IPV6_SMALL_PREFIX_LENGTH,
    )
  )
}

export function isPublicIpv6Address(ipv6: readonly number[]) {
  if (
    ipv6PrefixMatches(
      ipv6,
      [IPV6_NAT64_FIRST, IPV6_NAT64_SECOND, 0, 0, 0, 0, 0, 0],
      IPV6_NAT64_PREFIX_LENGTH,
    )
  ) {
    const high = ipv6[IPV6_NAT64_IPV4_HIGH_INDEX] ?? 0
    const low = ipv6[IPV6_NAT64_IPV4_LOW_INDEX] ?? 0
    return !isSpecialPurposeIpv4Address([
      high >>> BYTE_SHIFT,
      high & BYTE_MASK,
      low >>> BYTE_SHIFT,
      low & BYTE_MASK,
    ])
  }
  const first = ipv6[0] ?? 0
  const second = ipv6[1] ?? 0
  if ((first & IPV6_GLOBAL_UNICAST_MASK) !== IPV6_GLOBAL_UNICAST_PREFIX) return false
  if (ipv6PrefixMatches(ipv6, [IPV6_IETF_FIRST, 0, 0, 0, 0, 0, 0, 0], IPV6_IETF_PREFIX_LENGTH)) {
    return isPublicIetfProtocolIpv6(ipv6)
  }
  const isDocOr6to4 =
    ipv6PrefixMatches(
      ipv6,
      [IPV6_IETF_FIRST, IPV6_DOC_SECOND, 0, 0, 0, 0, 0, 0],
      IPV6_DOC_PREFIX_LENGTH,
    ) ||
    ipv6PrefixMatches(ipv6, [IPV6_6TO4_FIRST, 0, 0, 0, 0, 0, 0, 0], IPV6_6TO4_PREFIX_LENGTH) ||
    (first === IPV6_DOC_NEW_FIRST && (second & IPV6_DOC_NEW_MASK) === 0)
  return !isDocOr6to4
}
