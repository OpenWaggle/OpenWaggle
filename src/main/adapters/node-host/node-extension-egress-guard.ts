import type { HostNetworkFetchShape } from '../../host-shell/network-fetch'

/**
 * Outside Electron there is no `net` module to route past the policy: a trusted-main extension
 * reaches the network through Node's `fetch`, `http`, `https` and sockets, which
 * `installTrustedMainNetworkGuard` guards itself (`installFetchGuard` and the socket guards).
 */
export const nodeExtensionEgressGuard: HostNetworkFetchShape = {
  guardExtensionEgress: () => undefined,
}
