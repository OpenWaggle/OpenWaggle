/**
 * What the main bundle calls of the network proxy module (network-proxy-module-file.ts). In a built
 * app this is the emitted file's code, loaded once a proxy is set or Settings shows it; anywhere
 * else, such as in a test, network-proxy-module.ts imports it itself.
 */
import { activeHostProxy } from './host-proxy'
import { proxyAppliesTo } from './host-proxy-route'

export { proxySignIn } from '../electron/electron-session-proxy'
export { activeHostProxy, applyHostProxy } from './host-proxy'
export { hostProxyDispatcher } from './host-proxy-dispatcher'
export { readNetworkProxyState, writeNetworkProxySetting } from './network-proxy-settings'
export { proxySecrets } from './proxy-secrets'

/** Whether a request to `url` goes through the Host proxy now, rather than direct. */
export function goesThroughProxy(url: URL) {
  const proxy = activeHostProxy()
  return proxy !== null && proxyAppliesTo(proxy, url)
}
