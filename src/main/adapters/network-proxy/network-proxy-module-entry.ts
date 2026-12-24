/**
 * The emitted network proxy module (network-proxy-module-file.ts), in a file of its own beside the
 * main bundle. Nothing of it runs when the file loads. Its modules start when `loadNetworkProxy`
 * imports them, after the peers are in place.
 */
import type { NetworkProxyPeers } from './network-proxy-module-file'
import { provideNetworkProxyPeers } from './network-proxy-module-peers'

export async function loadNetworkProxy(peers: NetworkProxyPeers) {
  provideNetworkProxyPeers(peers)
  return import('./network-proxy-api')
}
