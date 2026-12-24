/**
 * The addresses an MCP hostname resolves to, and the networks it may not reach: the system resolver
 * through Effect's `Dns` (ADR 0089), and the private and reserved networks the SSRF check refuses.
 */
import * as NodeDns from '@effect/platform-node/NodeDns'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Dns from 'effect/net/Dns'
import * as IpNetwork from 'effect/net/IpNetwork'
import * as NetAddress from 'effect/net/NetAddress'
import * as Scope from 'effect/Scope'
import { ipFamily, parseIpAddress } from './secure-fetch-loopback'

const IP_FAMILY_V4 = 4
const IP_FAMILY_V6 = 6

export type HostnameResolver = (
  hostname: string,
  options: { readonly all: true; readonly verbatim: true },
) => Promise<readonly { readonly address: string; readonly family: number }[]>

/**
 * The system resolver (`getaddrinfo`, the hosts file included) through Effect's `Dns`, made once:
 * its lookups keep the order the system gives. Its resolver for record queries is never used here.
 */
let systemDns: ReturnType<typeof makeSystemDns> | undefined

function makeSystemDns() {
  return Effect.runPromise(
    Effect.flatMap(Scope.make(), (scope) =>
      Effect.provideService(NodeDns.make(), Scope.Scope, scope),
    ),
  )
}

/**
 * The addresses `hostname` resolves to, as `dns.lookup(hostname, { all: true, verbatim: true })`
 * gave them: an IP literal is its own answer, and a failure rejects with the system's error
 * (`getaddrinfo ENOTFOUND …`). A name with no address, or that is no host name, answers none.
 */
export const resolveHostname: HostnameResolver = async (hostname) => {
  const family = ipFamily(hostname)
  if (family !== 0) return [{ address: hostname, family }]
  systemDns ??= makeSystemDns()
  const dns = await systemDns
  const exit = await Effect.runPromiseExit(dns.lookup(hostname))
  if (Exit.isSuccess(exit)) {
    return exit.value.map((address) => ({
      address: NetAddress.formatIp(address),
      family: NetAddress.isIpv4Address(address) ? IP_FAMILY_V4 : IP_FAMILY_V6,
    }))
  }
  const error = Cause.squash(exit.cause)
  if (!(error instanceof Dns.DnsError)) throw error
  // A name that is not a host name (a bracketed IPv6 literal from a URL) resolves to nothing.
  if (error.reason === 'BadName') return []
  if (error.cause instanceof Error) throw error.cause
  if (error.reason === 'NotFound') return []
  throw error
}

/**
 * The addresses an MCP target's host (`mcpHost`, an IPv6 literal without brackets) is checked
 * against: an IP literal is its own answer, so only a name is ever left to the proxy (ADR 0107).
 * Through the proxy, a name the lookup fails on answers none, for the proxy to resolve.
 */
export async function mcpTargetAddresses(
  host: string,
  resolver: HostnameResolver = resolveHostname,
  throughProxy = false,
) {
  const literal = ipFamily(host)
  if (literal !== 0) return [{ address: host, family: literal }]
  return resolver(host, { all: true, verbatim: true }).catch((error: unknown) => {
    if (throughProxy) return []
    throw error
  })
}

const BLOCKED_IPV4_NETWORKS = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
].map(([network, prefix]) => IpNetwork.fromStringUnsafe(`${String(network)}/${String(prefix)}`))

/*
 * NAT64 (RFC 6052's well-known 64:ff9b::/96) and 6to4 (2002::/16) are judged by the IPv4 address
 * they carry, never whole: on an IPv6-only network with DNS64 every IPv4-only public server resolves
 * into 64:ff9b::/96. A local-use NAT64 prefix (64:ff9b:1::/48, refused below) or one a network
 * picks for itself cannot be known from here.
 */
const NAT64_PREFIX = IpNetwork.fromStringUnsafe('64:ff9b::/96')
const NAT64_IPV4_OFFSET = 12
const SIX_TO_FOUR_PREFIX = IpNetwork.fromStringUnsafe('2002::/16')
const SIX_TO_FOUR_IPV4_OFFSET = 2
const IPV4_OCTETS = 4

const BLOCKED_IPV6_NETWORKS = [
  ['::', 96],
  ['::ffff:0:0', 96],
  // SIIT's IPv4-translated addresses (RFC 2765), refused whole as the IPv4-mapped ones above.
  ['::ffff:0:0:0', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  // Teredo (RFC 4380): deprecated, and its IPv4 address is obfuscated.
  ['2001::', 32],
  ['2001:2::', 48],
  ['2001:10::', 28],
  ['2001:20::', 28],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
].map(([network, prefix]) => IpNetwork.fromStringUnsafe(`${String(network)}/${String(prefix)}`))

/** The IPv4 address a NAT64 or 6to4 address carries, or undefined for another IPv6 address. */
function carriedIpv4(address: NetAddress.Ipv6Address) {
  const offset = IpNetwork.contains(NAT64_PREFIX, address)
    ? NAT64_IPV4_OFFSET
    : IpNetwork.contains(SIX_TO_FOUR_PREFIX, address)
      ? SIX_TO_FOUR_IPV4_OFFSET
      : undefined
  if (offset === undefined) return undefined
  const octets = NetAddress.ipv6ToOctets(address).slice(offset, offset + IPV4_OCTETS)
  return NetAddress.ipv4FromBytesUnsafe(Uint8Array.from(octets))
}

/**
 * Whether `address`, a literal or a resolved one, is in a private or reserved network; anything
 * that is not an IP is. A NAT64 or 6to4 address is judged by the IPv4 address it carries.
 */
export function isPrivateAddress(address: string) {
  const parsed = parseIpAddress(address)
  if (parsed === undefined) return true
  const ipv4 = NetAddress.isIpv4Address(parsed) ? parsed : carriedIpv4(parsed)
  if (ipv4 !== undefined) {
    return BLOCKED_IPV4_NETWORKS.some((network) => IpNetwork.contains(network, ipv4))
  }
  return BLOCKED_IPV6_NETWORKS.some((network) => IpNetwork.contains(network, parsed))
}
