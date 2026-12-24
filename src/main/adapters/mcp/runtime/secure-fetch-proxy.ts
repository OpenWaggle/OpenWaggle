import type { HostProxy } from '../../../host-proxy-environment'
import { loadedNetworkProxy } from '../../network-proxy/network-proxy-module'

/**
 * The Host's proxy (ADR 0107) for an MCP request. On the route through it the proxy is the trust
 * boundary, as for a browser behind it: the CONNECT names the host and the proxy resolves it, so
 * the address the secure fetch checked is not the one reached, and a name that does not resolve
 * here is left to the proxy's own rules. The direct route keeps its pinned address.
 */
export interface McpProxyRoute {
  readonly proxy: HostProxy
  readonly api: NonNullable<ReturnType<typeof loadedNetworkProxy>>
}

/** The Host proxy and the module that builds its dispatcher, while one is set; else null. */
export function mcpProxyRoute() {
  const api = loadedNetworkProxy()
  const proxy = api?.activeHostProxy() ?? null
  const route: McpProxyRoute | null = api === null || proxy === null ? null : { proxy, api }
  return route
}

/** Whether a request to `url` goes through the Host proxy now, rather than direct. */
export function goesThroughProxy(url: URL) {
  const route = mcpProxyRoute()
  return route?.api.proxyAppliesTo(route.proxy, url) === true
}
