import * as Equal from 'effect/Equal'
import * as NetAddress from 'effect/net/NetAddress'
import * as Option from 'effect/Option'
import * as Result from 'effect/Result'

const IP_FAMILY_V4 = 4
const IP_FAMILY_V6 = 6
const LOOPBACK_IPV4_FIRST_OCTET = 127

/** A bare numeric IP address (no zone), or undefined for anything else. */
export function parseIpAddress(address: string) {
  return Result.getOrUndefined(NetAddress.ipFromString(address))
}

/** 4 or 6 for a bare numeric IP address, as `net.isIP` answers; 0 for anything else. */
export function ipFamily(address: string) {
  const parsed = parseIpAddress(address)
  if (parsed === undefined) return 0
  return NetAddress.isIpv4Address(parsed) ? IP_FAMILY_V4 : IP_FAMILY_V6
}

function isLoopbackIpv4(address: NetAddress.Ipv4Address) {
  return NetAddress.ipv4ToOctets(address)[0] === LOOPBACK_IPV4_FIRST_OCTET
}

/** `127.0.0.0/8`, `::1`, or `127.0.0.0/8` mapped into IPv6 (`::ffff:127.0.0.1`); a zone is ignored. */
export function isLoopbackAddress(address: string) {
  const parsed = parseIpAddress(address.toLowerCase().split('%')[0] ?? '')
  if (parsed === undefined) return false
  if (NetAddress.isIpv4Address(parsed)) return isLoopbackIpv4(parsed)
  if (Equal.equals(parsed, NetAddress.ipv6Loopback)) return true
  return Option.match(NetAddress.fromIpv4Mapped(parsed), {
    onNone: () => false,
    onSome: isLoopbackIpv4,
  })
}

export function assertResolvedLoopbackAllowed(
  hostname: string,
  addresses: readonly { readonly address: string }[],
  allowLoopback: boolean | undefined,
) {
  if (allowLoopback === false && addresses.some(({ address }) => isLoopbackAddress(address))) {
    throw new Error(`MCP hostname resolves to forbidden loopback: ${hostname}.`)
  }
}
