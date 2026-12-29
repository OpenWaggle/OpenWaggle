/**
 * Shared system DNS resolver (`getaddrinfo`, hosts file included) and numeric IP family helper
 * built on Effect's `NodeDns` and `NetAddress` (ADR 0089). Lives under `src/main/platform/` so
 * GUI-reachable services and MCP adapters share it without the GUI startup graph importing MCP.
 */
import * as NodeDns from '@effect/platform-node/NodeDns'
import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as Dns from 'effect/net/Dns'
import * as NetAddress from 'effect/net/NetAddress'
import * as Result from 'effect/Result'
import * as Scope from 'effect/Scope'

const IP_FAMILY_V4 = 4
const IP_FAMILY_V6 = 6

export type HostnameResolver = (
  hostname: string,
  options: { readonly all: true; readonly verbatim: true },
) => Promise<readonly { readonly address: string; readonly family: number }[]>

/** 4 or 6 for a bare numeric IP address, as `net.isIP` answers; 0 for anything else. */
export function ipFamily(address: string) {
  const parsed = Result.getOrUndefined(NetAddress.ipFromString(address))
  if (parsed === undefined) return 0
  return NetAddress.isIpv4Address(parsed) ? IP_FAMILY_V4 : IP_FAMILY_V6
}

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
 * gave them: an IP literal is its own answer, and a failure rejects with the system's error.
 * A name with no address, or that is not a hostname, returns an empty list.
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
  if (error.reason === 'BadName') return []
  if (error.cause instanceof Error) throw error.cause
  if (error.reason === 'NotFound') return []
  throw error
}
