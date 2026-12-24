import type { IpcInvokeMethod } from './ipc-api-methods'

/** Settings > Connections > Network proxy (ADR 0107). */
export interface OpenWaggleNetworkProxyApi {
  getNetworkProxy: IpcInvokeMethod<'network-proxy:get'>
  saveNetworkProxy: IpcInvokeMethod<'network-proxy:save'>
}
