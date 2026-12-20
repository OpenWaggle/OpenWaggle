import type { NetworkFetchShape } from '../ports/desktop-shell/network-fetch'
import { hasFunctions, hostShellSlot } from './host-shell-slot'

/**
 * The egress guard for trusted main-process extensions. The desktop app binds Electron's `net`
 * session guard; the standalone Host binds `nodeExtensionEgressGuard`, a guard on Node's `fetch`.
 */
export type HostNetworkFetchShape = Pick<NetworkFetchShape, 'guardExtensionEgress'>

const slot = hostShellSlot(
  'extension egress guard',
  hasFunctions<HostNetworkFetchShape>('guardExtensionEgress'),
)

export const bindHostNetworkFetch = slot.bind

export const networkFetch: HostNetworkFetchShape = {
  guardExtensionEgress: (policy) => slot.current().guardExtensionEgress(policy),
}
