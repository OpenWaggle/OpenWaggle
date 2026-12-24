import type { Dispatcher } from 'undici'
import type { HostProxy } from '../../host-proxy-environment'
import { loadUndici } from '../undici/undici'
import type { UndiciModule } from '../undici/undici-module'
import { INVALID_ADDRESS_SHOWN, redactProxyAddress } from './host-proxy-resolve'

/**
 * The undici side of the Host's proxy (ADR 0107), in the network proxy module. Pi applies its
 * `httpProxy` setting only in its own CLI, RPC and interactive entry points, which OpenWaggle never
 * runs, so the Host builds the dispatcher those run (`configureHttpDispatcher` in Pi's
 * `core/http-dispatcher.js`): an `EnvHttpProxyAgent` with HTTP/1.1 and CONNECT tunnels for http
 * origins too, made the global dispatcher, with undici's `fetch` installed over Node's so `fetch`
 * and its dispatcher are one undici (Pi's comment there: Node's own `fetch` can read compressed
 * bodies through npm undici's dispatcher without decompressing them).
 */

type DispatchHandler = Dispatcher.DispatchHandler
type ConnectOptions = NonNullable<ConstructorParameters<UndiciModule['Agent']>[0]>['connect']

const PROXY_ERROR_PREFIX = 'The proxy '
const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }

let fetchInstalled = false
let installed: Dispatcher | null = null

function proxyEndpoint(address: string) {
  const url = new URL(address)
  return {
    shown: redactProxyAddress(address) ?? INVALID_ADDRESS_SHOWN,
    hostname: url.hostname,
    port: Number(url.port) || (DEFAULT_PORTS[url.protocol] ?? 0),
  }
}

/** Whether `error` is about reaching the proxy: its refusal, its address or its tunnel. */
function concernsProxy(error: Error, endpoint: ReturnType<typeof proxyEndpoint>) {
  // undici's own: `Proxy response (407) !== 200 when HTTP Tunneling`, `UND_ERR_PRX_CONN`.
  const code: unknown = Reflect.get(error, 'code')
  if (
    error.message.startsWith('Proxy ') ||
    (typeof code === 'string' && code.startsWith('UND_ERR_PRX'))
  ) {
    return true
  }
  const hostname: unknown = Reflect.get(error, 'hostname')
  const address: unknown = Reflect.get(error, 'address')
  const port: unknown = Reflect.get(error, 'port')
  return (
    hostname === endpoint.hostname ||
    (port === endpoint.port && address !== undefined) ||
    error.message.includes(`${endpoint.hostname}:${endpoint.port}`)
  )
}

/**
 * Names the proxy in a failure to reach it, so a wrong address reads as one and not as a bare
 * network failure. Pi shows a provider error's deepest cause, which is this error.
 */
function namedProxyError(error: Error, proxy: HostProxy) {
  if (error.message.startsWith(PROXY_ERROR_PREFIX)) return error
  const endpoint = [proxy.httpsProxy, proxy.httpProxy]
    .filter((address) => address !== '')
    .map(proxyEndpoint)
    .find((candidate) => concernsProxy(error, candidate))
  if (endpoint !== undefined) {
    error.message = `${PROXY_ERROR_PREFIX}${endpoint.shown} failed: ${error.message}`
  }
  return error
}

/** A request's handler, with a failure to reach the proxy renamed to name the proxy. */
function namingProxyErrors(handler: DispatchHandler, proxy: HostProxy) {
  const onResponseError: DispatchHandler['onResponseError'] = (controller, error) =>
    handler.onResponseError?.(controller, namedProxyError(error, proxy))
  return new Proxy(handler, {
    get(target, key) {
      if (key === 'onResponseError') return onResponseError
      const value: unknown = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      // The handler's own methods may read its private fields, so they run on it, not the proxy.
      return (...args: unknown[]) => {
        const result: unknown = Reflect.apply(value, target, args)
        return result
      }
    },
  })
}

/**
 * A dispatcher that sends through `proxy`, `NO_PROXY` hosts and loopback direct. `connect` applies
 * to the direct route only (the secure MCP fetch pins its address there).
 */
export function hostProxyDispatcher(
  undici: UndiciModule,
  proxy: HostProxy,
  connect?: ConnectOptions,
) {
  return new undici.EnvHttpProxyAgent({
    httpProxy: proxy.httpProxy,
    httpsProxy: proxy.httpsProxy,
    noProxy: proxy.noProxy,
    allowH2: false,
    proxyTunnel: true,
    ...(connect === undefined ? {} : { connect }),
  }).compose(
    (dispatch) => (options, handler) => dispatch(options, namingProxyErrors(handler, proxy)),
  )
}

/** Makes `proxy` the route of every `fetch` in this process, or the direct route for null. */
export async function installHostProxyDispatcher(proxy: HostProxy | null) {
  const undici = await loadUndici()
  const previous = installed
  installed =
    proxy === null ? new undici.Agent({ allowH2: false }) : hostProxyDispatcher(undici, proxy)
  undici.setGlobalDispatcher(installed)
  if (!fetchInstalled) {
    // No test needs this: undici 8's global dispatcher also sets the key Node's own fetch reads,
    // so Node 26 and Electron already send through the proxy (pi-main-bundle:smoke). It stays so
    // the Host matches Pi's `configureHttpDispatcher`, which installs undici's fetch too.
    undici.install()
    fetchInstalled = true
  }
  // Requests already sent finish on the route they took.
  void previous?.close().catch(() => undefined)
}
