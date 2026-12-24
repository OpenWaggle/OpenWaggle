import type { Dispatcher } from 'undici'
import type { HostProxy } from '../../host-proxy-environment'
import { loadUndici } from '../undici/undici'
import type { UndiciModule } from '../undici/undici-module'
import { INVALID_ADDRESS_SHOWN, redactProxyAddress } from './host-proxy-resolve'

/**
 * The undici side of the Host's proxy (ADR 0107), in the network proxy module. Pi applies its
 * `httpProxy` setting only in its own CLI, RPC and interactive entry points, which OpenWaggle never
 * runs, so the Host builds the dispatcher those run: a copy of `configureHttpDispatcher` and its
 * client factories in Pi's `core/http-dispatcher.js` (Pi 1.11), its idle timeouts left at undici's
 * default, which is Pi's. A Pi upgrade that changes that file changes this one with it.
 */

type DispatchHandler = Dispatcher.DispatchHandler
type AgentOptions = NonNullable<ConstructorParameters<UndiciModule['Agent']>[0]>
type ConnectOptions = AgentOptions['connect']
type ClientOptions = NonNullable<ConstructorParameters<UndiciModule['Client']>[1]>
type PoolOptions = NonNullable<ConstructorParameters<UndiciModule['Pool']>[1]>

const PROXY_ERROR_PREFIX = 'The proxy '
/** Pi's: Node's 250 ms default can end a valid connection attempt on a slow route. */
const AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS = 2_000

let fetchInstalled = false
let installed: Dispatcher | null = null
/** Each failure of a connection to a proxy, with the proxy it names, credentials hidden. */
const proxyFailures = new WeakMap<object, string>()

function ignoreClientError() {
  // undici's own failures reach the request; this only keeps the process alive.
}

/**
 * Pi's `withUndiciErrorListener`: undici can emit an internal Client error while it ends a body
 * that is still streaming. The body's reader rejects anyway; with no listener the process dies.
 */
function hearingErrors<T extends object>(dispatcher: T) {
  const on: unknown = Reflect.get(dispatcher, 'on')
  if (typeof on === 'function') Reflect.apply(on, dispatcher, ['error', ignoreClientError])
  return dispatcher
}

/** A client whose failure to connect is recorded as the proxy's, for the error to name it. */
function recordingProxyFailures<T extends object>(client: T, shown: string) {
  return new Proxy(client, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      // The client's own methods read its private fields, so they run on it, not the proxy.
      if (key !== 'connect') {
        return (...args: unknown[]) => {
          const result: unknown = Reflect.apply(value, target, args)
          return result
        }
      }
      return async (...args: unknown[]) => {
        try {
          const connected: unknown = await Reflect.apply(value, target, args)
          return connected
        } catch (error) {
          if (typeof error === 'object' && error !== null) proxyFailures.set(error, shown)
          throw error
        }
      }
    },
  })
}

/** Pi's client factories, and its connect timeout, for an agent or an `EnvHttpProxyAgent`. */
function dispatcherOptions(undici: UndiciModule, connect?: ConnectOptions) {
  const client = (origin: string | URL, options: ClientOptions) =>
    hearingErrors(new undici.Client(origin, options))
  return {
    allowH2: false,
    connect: {
      autoSelectFamilyAttemptTimeout: AUTO_SELECT_FAMILY_ATTEMPT_TIMEOUT_MS,
      ...(typeof connect === 'object' ? connect : {}),
    },
    // undici's ProxyAgent makes its client to the proxy with this one alone.
    clientFactory: (origin: URL, options: ClientOptions) =>
      recordingProxyFailures(
        client(origin, options),
        redactProxyAddress(origin.href) ?? INVALID_ADDRESS_SHOWN,
      ),
    factory: (origin: string | URL, options: PoolOptions) =>
      options.connections === 1
        ? client(origin, options)
        : hearingErrors(new undici.Pool(origin, { ...options, factory: client })),
  } satisfies AgentOptions & { clientFactory: unknown }
}

/** The proxy a failure was in reaching, credentials hidden; undefined when it was not one. */
function failedProxy(error: Error, proxy: HostProxy, origin: string) {
  const recorded =
    proxyFailures.get(error) ??
    (error.cause instanceof Error ? proxyFailures.get(error.cause) : undefined)
  if (recorded !== undefined) return recorded
  // undici's own: `Proxy response (407) !== 200 when HTTP Tunneling`, `UND_ERR_PRX_CONN`.
  const code: unknown = Reflect.get(error, 'code')
  const fromProxy =
    error.message.startsWith('Proxy ') ||
    (typeof code === 'string' && code.startsWith('UND_ERR_PRX'))
  if (!fromProxy) return undefined
  const address = origin.startsWith('https:') ? proxy.httpsProxy : proxy.httpProxy
  return redactProxyAddress(address) ?? INVALID_ADDRESS_SHOWN
}

/**
 * Names the proxy in a failure to reach it, so a wrong address reads as one and not as a bare
 * network failure; a request that went direct is never blamed on it. Pi shows a provider error's
 * deepest cause, which is this error.
 */
function namedProxyError(error: Error, proxy: HostProxy, origin: string) {
  if (error.message.startsWith(PROXY_ERROR_PREFIX)) return error
  const shown = failedProxy(error, proxy, origin)
  if (shown !== undefined) error.message = `${PROXY_ERROR_PREFIX}${shown} failed: ${error.message}`
  return error
}

/** A request's handler, with a failure to reach the proxy renamed to name the proxy. */
function namingProxyErrors(handler: DispatchHandler, proxy: HostProxy, origin: string) {
  const onResponseError: DispatchHandler['onResponseError'] = (controller, error) =>
    handler.onResponseError?.(controller, namedProxyError(error, proxy, origin))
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
 * A dispatcher that sends through `proxy`, `NO_PROXY` hosts and loopback direct: HTTP/1.1, CONNECT
 * tunnels for http origins too. `connect` applies to the direct route only (the secure MCP fetch
 * pins its address there).
 */
export function hostProxyDispatcher(
  undici: UndiciModule,
  proxy: HostProxy,
  connect?: ConnectOptions,
) {
  return hearingErrors(
    new undici.EnvHttpProxyAgent({
      ...dispatcherOptions(undici, connect),
      httpProxy: proxy.httpProxy,
      httpsProxy: proxy.httpsProxy,
      noProxy: proxy.noProxy,
      proxyTunnel: true,
    }),
  ).compose(
    (dispatch) => (options, handler) =>
      dispatch(options, namingProxyErrors(handler, proxy, String(options.origin ?? ''))),
  )
}

/** Makes `proxy` the route of every `fetch` in this process, or the direct route for null. */
export async function installHostProxyDispatcher(proxy: HostProxy | null) {
  const undici = await loadUndici()
  const previous = installed
  installed =
    proxy === null
      ? hearingErrors(new undici.Agent(dispatcherOptions(undici)))
      : hostProxyDispatcher(undici, proxy)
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
