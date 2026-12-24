import type { NetworkProxyPeer, NetworkProxyPeers } from './network-proxy-module-file'

/**
 * The peers of the emitted network proxy module, held from when the main bundle hands them over
 * (`loadNetworkProxy`) for the module's imports of them. The build resolves each of those imports
 * to a stand-in that reads its module here (scripts/vite/main-lazy-modules.ts).
 */
let provided: NetworkProxyPeers | null = null

export function provideNetworkProxyPeers(peers: NetworkProxyPeers) {
  provided = peers
}

/** One peer's module. Throws before `provideNetworkProxyPeers`: nothing may import one then. */
export function networkProxyPeer(name: NetworkProxyPeer) {
  if (provided === null) {
    throw new Error(
      `The network proxy module imported ${name} before the main bundle handed it over.`,
    )
  }
  return provided[name]
}
