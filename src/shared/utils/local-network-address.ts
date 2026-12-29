/**
 * Which addresses and host names belong to the person's computer or local network (ADR 0111).
 * Platform neutral: no Node or Electron import, so the Electron request guard and the Session
 * Host's headless Visualization check share one answer. Resolving a name to addresses is the
 * caller's job; this module only judges addresses and names.
 */

const IPV4_OCTET_COUNT = 4
const PAIR = 2
const IPV4_WORD_RADIX = 65_536
const IPV4_OCTET_RADIX = 256
const IPV4_MAX_OCTET = 255
const IPV4_BITS = 32
const IPV6_HEXTET_COUNT = 8
const IPV6_HEXTET_BITS = 16
const IPV6_HEXTET_MASK = 0xffff
const HEX_RADIX = 16
const IPV4_MAPPED_HEXTET = 0xffff
const IPV4_MAPPED_ZERO_HEXTETS = 5
const IPV4_TAIL_HIGH_INDEX = 6
const IPV4_TAIL_LOW_INDEX = 7
const SIX_TO_FOUR_FIRST_HEXTET = 0x2002
const SIX_TO_FOUR_HIGH_INDEX = 1
const SIX_TO_FOUR_LOW_INDEX = 2
const MAX_HOSTNAME_LENGTH = 253

/** IPv4 networks of the person's computer and local network, as `address/prefix`. */
const LOCAL_IPV4_NETWORKS = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '224.0.0.0/3',
] as const

/**
 * IPv6 networks refused whole: unspecified, loopback and the deprecated IPv4-compatible block
 * (`::/96`), IPv4-translated (`::ffff:0:0:0/96`), unique local, deprecated site local, link local,
 * multicast, and the ranges a translator may route to IPv4 without checking (local-use NAT64
 * `64:ff9b:1::/48`, Teredo `2001::/32`).
 */
const LOCAL_IPV6_NETWORKS = [
  '::/96',
  '::ffff:0:0:0/96',
  'fc00::/7',
  'fe80::/10',
  'fec0::/10',
  'ff00::/8',
  '64:ff9b:1::/48',
  '2001::/32',
] as const

/**
 * `64:ff9b::/96` (NAT64) and `2002::/16` (6to4) carry an IPv4 address. They are judged by it, never
 * whole: on an IPv6-only network with DNS64 every IPv4-only public server answers inside NAT64.
 */
const NAT64_NETWORK = '64:ff9b::/96'

function parseIpv4(text: string) {
  const parts = text.split('.')
  if (parts.length !== IPV4_OCTET_COUNT) return undefined
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/u.test(part)) return undefined
    if (part.length > 1 && part.startsWith('0')) return undefined
    const octet = Number(part)
    if (octet > IPV4_MAX_OCTET) return undefined
    value = value * IPV4_OCTET_RADIX + octet
  }
  return value
}

function parseHextets(text: string) {
  if (text === '') return []
  const hextets: number[] = []
  for (const part of text.split(':')) {
    if (!/^[\da-f]{1,4}$/iu.test(part)) return undefined
    hextets.push(Number.parseInt(part, HEX_RADIX))
  }
  return hextets
}

/** The eight 16-bit groups of an IPv6 address, or undefined when `text` is not one. */
function parseIpv6(text: string) {
  const withoutZone = text.split('%', 1)[0] ?? ''
  if (!withoutZone.includes(':')) return undefined
  let body = withoutZone
  const lastColon = body.lastIndexOf(':')
  const tail = body.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = parseIpv4(tail)
    if (v4 === undefined) return undefined
    const high = Math.floor(v4 / IPV4_WORD_RADIX)
    const low = v4 % IPV4_WORD_RADIX
    body = `${body.slice(0, lastColon + 1)}${high.toString(HEX_RADIX)}:${low.toString(HEX_RADIX)}`
  }
  const halves = body.split('::')
  if (halves.length > PAIR) return undefined
  const head = parseHextets(halves[0] ?? '')
  const rest = halves.length === PAIR ? parseHextets(halves[1] ?? '') : []
  if (head === undefined || rest === undefined) return undefined
  if (halves.length < PAIR) return head.length === IPV6_HEXTET_COUNT ? head : undefined
  const missing = IPV6_HEXTET_COUNT - head.length - rest.length
  if (missing < 1) return undefined
  return [...head, ...Array.from({ length: missing }, () => 0), ...rest]
}

interface Ipv4Network {
  readonly base: number
  readonly size: number
}

function parseIpv4Network(cidr: string) {
  const [address = '', prefix = ''] = cidr.split('/')
  return { base: parseIpv4(address) ?? 0, size: PAIR ** (IPV4_BITS - Number(prefix)) }
}

interface Ipv6Network {
  readonly hextets: readonly number[]
  readonly prefix: number
}

function parseIpv6Network(cidr: string) {
  const [address = '', prefix = ''] = cidr.split('/')
  return { hextets: parseIpv6(address) ?? [], prefix: Number(prefix) }
}

const LOCAL_IPV4 = LOCAL_IPV4_NETWORKS.map(parseIpv4Network)
const LOCAL_IPV6 = LOCAL_IPV6_NETWORKS.map(parseIpv6Network)
const NAT64 = parseIpv6Network(NAT64_NETWORK)

function inIpv4Network(address: number, network: Ipv4Network) {
  return address >= network.base && address < network.base + network.size
}

function inIpv6Network(hextets: readonly number[], network: Ipv6Network) {
  const whole = Math.floor(network.prefix / IPV6_HEXTET_BITS)
  for (let index = 0; index < whole; index += 1) {
    if (hextets[index] !== network.hextets[index]) return false
  }
  const bits = network.prefix % IPV6_HEXTET_BITS
  if (bits === 0) return true
  const mask = (IPV6_HEXTET_MASK << (IPV6_HEXTET_BITS - bits)) & IPV6_HEXTET_MASK
  return ((hextets[whole] ?? 0) & mask) === ((network.hextets[whole] ?? 0) & mask)
}

function isLocalIpv4(address: number) {
  return LOCAL_IPV4.some((network) => inIpv4Network(address, network))
}

function ipv4FromHextets(high: number | undefined, low: number | undefined) {
  return (high ?? 0) * IPV4_WORD_RADIX + (low ?? 0)
}

function isLocalIpv6(hextets: readonly number[]) {
  const isMapped =
    hextets.slice(0, IPV4_MAPPED_ZERO_HEXTETS).every((hextet) => hextet === 0) &&
    hextets[IPV4_MAPPED_ZERO_HEXTETS] === IPV4_MAPPED_HEXTET
  if (isMapped) {
    return isLocalIpv4(ipv4FromHextets(hextets[IPV4_TAIL_HIGH_INDEX], hextets[IPV4_TAIL_LOW_INDEX]))
  }
  if (inIpv6Network(hextets, NAT64)) {
    return isLocalIpv4(ipv4FromHextets(hextets[IPV4_TAIL_HIGH_INDEX], hextets[IPV4_TAIL_LOW_INDEX]))
  }
  if (hextets[0] === SIX_TO_FOUR_FIRST_HEXTET) {
    return isLocalIpv4(
      ipv4FromHextets(hextets[SIX_TO_FOUR_HIGH_INDEX], hextets[SIX_TO_FOUR_LOW_INDEX]),
    )
  }
  return LOCAL_IPV6.some((network) => inIpv6Network(hextets, network))
}

function stripBrackets(host: string) {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

/** True when `host` is an IPv4 or IPv6 literal (IPv6 with or without brackets or a zone id). */
export function isIpAddressLiteral(host: string) {
  const bare = stripBrackets(host)
  return parseIpv4(bare) !== undefined || parseIpv6(bare) !== undefined
}

/**
 * Whether an IP address literal is the person's computer or local network: loopback, `0/8`,
 * private, carrier-grade NAT, link local, benchmark and `224/3` multicast and reserved IPv4; and
 * the IPv6 local ranges (unique local, link local, site local, translated), plus the IPv4 address that IPv4-mapped, NAT64 and 6to4 addresses carry.
 * Brackets and an IPv6 zone id are accepted. A text that is not an IP address is answered `true`:
 * an address that cannot be read is not known to be public.
 */
export function isLocalNetworkAddress(address: string) {
  const bare = stripBrackets(address.trim())
  const v4 = parseIpv4(bare)
  if (v4 !== undefined) return isLocalIpv4(v4)
  const v6 = parseIpv6(bare)
  return v6 === undefined ? true : isLocalIpv6(v6)
}

/**
 * Whether a host name is local by its name alone: `localhost`, `*.localhost` and `*.local` (a
 * trailing dot and letter case do not matter). An IP literal is judged by its address. Any other
 * name needs its resolved addresses checked with {@link isLocalNetworkAddress}.
 */
export function isLocalNetworkHostname(hostname: string) {
  const name = stripBrackets(hostname.trim().toLowerCase()).replace(/\.$/u, '')
  if (name === '' || name.length > MAX_HOSTNAME_LENGTH) return true
  if (isIpAddressLiteral(name)) return isLocalNetworkAddress(name)
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name === 'local' ||
    name.endsWith('.local')
  )
}
