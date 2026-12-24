import type { NetworkProxySaveResult, NetworkProxyState } from './network-proxy'

/**
 * Settings > Connections > Network proxy (ADR 0107). The desktop app answers both itself: the
 * address is Pi's `httpProxy` in this machine's Pi settings, which the Session Host follows.
 */
export interface IpcNetworkProxyInvokeChannelMap {
  'network-proxy:get': {
    args: []
    return: NetworkProxyState
  }
  /** Saves Pi's `httpProxy`; an empty address removes it. A refused address saves nothing. */
  'network-proxy:save': {
    args: [address: string]
    return: NetworkProxySaveResult
  }
}
