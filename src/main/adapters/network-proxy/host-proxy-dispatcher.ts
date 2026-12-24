import type { Dispatcher } from 'undici'
import { type HostProxy, redactProxyAddress } from '../../host-proxy-environment'
import { loadUndici } from '../undici/undici'
import type { UndiciModule } from '../undici/undici-module'

/**
 * The undici side of the Host's proxy (ADR 0107), loaded only once a proxy is set. Pi applies its
 * `httpProxy` setting only in its own CLI, RPC and interactive entry points, which OpenWaggle never
 * runs, so the Host builds the dispatcher those run (`configureHttpDispatcher` in Pi's
 * `core/http-dispatcher.js`): an `EnvHttpProxyAgent` with HTTP/1.1 and CONNECT tunnels for http
 * origins too, made the global dispatcher, with undici's `fetch` installed over Node's so `fetch`
 * and its dispatcher are one undici (Pi's comment there: Node's own `fetch` can read compressed
 * bodies through npm undici's dispatcher without decompressing them).
 */

type DispatchHandler = Dispatcher.DispatchHandler
type HandlerArguments<K extends keyof DispatchHandler> = Parameters<NonNullable<DispatchHandler[K]>>
type ConnectOptions = NonNullable<ConstructorParameters<UndiciModule['Agent']>[0]>['connect']

const PROXY_ERROR_PREFIX = 'The proxy '
const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443 }

let fetchInstalled = false
let installed: Dispatcher | null = null

function proxyEndpoint(address: string) {
  const url = new URL(address)
  return {
    shown: redactProxyAddress(address),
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
class ProxyErrorNamingHandler implements DispatchHandler {
  readonly #handler: DispatchHandler
  readonly #proxy: HostProxy

  constructor(handler: DispatchHandler, proxy: HostProxy) {
    this.#handler = handler
    this.#proxy = proxy
  }

  onRequestStart(...args: HandlerArguments<'onRequestStart'>) {
    this.#handler.onRequestStart?.(...args)
  }

  onRequestUpgrade(...args: HandlerArguments<'onRequestUpgrade'>) {
    this.#handler.onRequestUpgrade?.(...args)
  }

  onResponseStart(...args: HandlerArguments<'onResponseStart'>) {
    this.#handler.onResponseStart?.(...args)
  }

  onResponseData(...args: HandlerArguments<'onResponseData'>) {
    this.#handler.onResponseData?.(...args)
  }

  onResponseEnd(...args: HandlerArguments<'onResponseEnd'>) {
    this.#handler.onResponseEnd?.(...args)
  }

  onResponseError(...[controller, error]: HandlerArguments<'onResponseError'>) {
    this.#handler.onResponseError?.(controller, namedProxyError(error, this.#proxy))
  }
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
    (dispatch) => (options, handler) =>
      dispatch(options, new ProxyErrorNamingHandler(handler, proxy)),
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
    undici.install()
    fetchInstalled = true
  }
  // Requests already sent finish on the route they took.
  void previous?.close().catch(() => undefined)
}
