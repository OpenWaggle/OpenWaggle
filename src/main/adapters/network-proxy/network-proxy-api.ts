/**
 * What the main bundle calls of the network proxy module (network-proxy-module-file.ts). In a built
 * app this is the emitted file's code, loaded once a proxy is set or Settings shows it; anywhere
 * else, such as in a test, network-proxy-module.ts imports it itself.
 */
export { activeHostProxy, applyHostProxy } from './host-proxy'
export { hostProxyDispatcher } from './host-proxy-dispatcher'
export { proxyAppliesTo } from './host-proxy-route'
export { readNetworkProxyState, writeNetworkProxySetting } from './network-proxy-settings'
