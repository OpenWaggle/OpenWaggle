import type { FetchLike } from '@modelcontextprotocol/client'
import type { Dispatcher1Wrapper } from 'undici'
import { loadUndici } from '../../undici/undici'
import type { UndiciModule } from '../../undici/undici-module'
import {
  assertSecureMcpProtocol,
  isAllowedMcpHostname,
  isLoopbackMcpHostname,
  normalizeMcpAllowedHosts,
} from './mcp-network-hosts'
import { limitMcpResponseBytes } from './response-byte-limit'
import { McpFetchRequests } from './secure-fetch-close'
import { goesThroughProxy, type McpProxyRoute, mcpProxyRoute } from './secure-fetch-proxy'
import { type HostnameResolver, isPrivateAddress, resolveHostname } from './secure-fetch-addresses'
import { assertResolvedLoopbackAllowed, ipFamily, isLoopbackAddress } from './secure-fetch-loopback'

export type { HostnameResolver } from './secure-fetch-addresses'

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 5
const IP_FAMILY_V4 = 4
const IP_FAMILY_V6 = 6
const HTTP_MOVED_PERMANENTLY = 301
const HTTP_FOUND = 302
const HTTP_SEE_OTHER = 303

/** A target the secure fetch may reach: its pinned address, or none for one left to the proxy. */
export type ValidatedMcpNetworkTarget =
  | { readonly hostname: string; readonly address: string; readonly family: 4 | 6 }
  | { readonly hostname: string; readonly address: null; readonly family: null }

export type PinnedFetch = (
  url: URL,
  init: RequestInit,
  target: ValidatedMcpNetworkTarget,
) => Promise<Response>

interface DispatcherRequestInit extends RequestInit {
  readonly dispatcher: Dispatcher1Wrapper
}

function privateNetworkPermitted(input: {
  readonly allowInsecurePrivateNetwork: boolean
  readonly allowLoopback?: boolean
  readonly url: URL
}) {
  return (
    input.allowInsecurePrivateNetwork ||
    (input.allowLoopback !== false && isLoopbackMcpHostname(input.url.hostname))
  )
}

function assertLoopbackAllowed(url: URL, allowLoopback: boolean | undefined) {
  if (allowLoopback === false && isLoopbackMcpHostname(url.hostname)) {
    throw new Error(`MCP loopback target is not permitted: ${url.hostname}.`)
  }
}

function assertProtocolAllowed(input: {
  readonly url: URL
  readonly allowPlainHttp?: boolean
  readonly websocket?: boolean
}) {
  const plain = ['http:', 'ws:'].includes(input.url.protocol)
  if (input.allowPlainHttp === true && plain) return
  assertSecureMcpProtocol(input.url, input.websocket === true)
}

export async function validateMcpNetworkTarget(input: {
  readonly url: URL
  readonly allowedHosts: ReadonlySet<string>
  readonly allowInsecurePrivateNetwork: boolean
  readonly allowLoopback?: boolean
  /** Plain `http:` (or `ws:`) to any host: only for an endpoint the user configured, as Pi allows. */
  readonly allowPlainHttp?: boolean
  readonly websocket?: boolean
  readonly resolveHostname?: HostnameResolver
  /** Through the Host proxy, a name that does not resolve here is the proxy's (ADR 0107). */
  readonly throughProxy?: boolean
}) {
  if (input.url.username || input.url.password) {
    throw new Error('MCP network URLs cannot contain credentials.')
  }
  assertLoopbackAllowed(input.url, input.allowLoopback)
  assertProtocolAllowed(input)
  if (!isAllowedMcpHostname(input.allowedHosts, input.url.hostname)) {
    throw new Error(`MCP redirect target is not allowlisted: ${input.url.hostname}.`)
  }

  const addresses = await (input.resolveHostname ?? resolveHostname)(input.url.hostname, {
    all: true,
    verbatim: true,
  }).catch((error: unknown) => {
    if (input.throughProxy === true) return []
    throw error
  })
  if (addresses.length === 0) {
    if (input.throughProxy === true) {
      return {
        hostname: input.url.hostname,
        address: null,
        family: null,
      } satisfies ValidatedMcpNetworkTarget
    }
    throw new Error(`MCP hostname did not resolve: ${input.url.hostname}.`)
  }
  assertResolvedLoopbackAllowed(input.url.hostname, addresses, input.allowLoopback)
  const permitsPrivate = privateNetworkPermitted(input)
  if (!permitsPrivate && addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error(
      `MCP hostname resolves to a private or reserved address: ${input.url.hostname}.`,
    )
  }
  if (
    isLoopbackMcpHostname(input.url.hostname) &&
    addresses.some(({ address }) => !isLoopbackAddress(address))
  ) {
    throw new Error(`Loopback MCP hostname resolved outside loopback: ${input.url.hostname}.`)
  }

  const selected = addresses[0]
  if (!selected) throw new Error(`MCP hostname did not resolve: ${input.url.hostname}.`)
  const family = ipFamily(selected.address)
  if (family !== IP_FAMILY_V4 && family !== IP_FAMILY_V6) {
    throw new Error(`MCP hostname resolved to an invalid address: ${input.url.hostname}.`)
  }
  return {
    hostname: input.url.hostname,
    address: selected.address,
    family,
  } satisfies ValidatedMcpNetworkTarget
}

/** The shape of Node's socket `lookup` option (`net.LookupFunction`), which undici and ws take. */
type PinnedLookup = (
  hostname: string,
  options: {
    /** Node passes its `LookupOptions`, whose `all` may be an explicit undefined. */
    readonly all?: boolean | undefined
  },
  callback: (
    error: Error | null,
    address: string | { address: string; family: number }[],
    family?: number,
  ) => void,
) => void

export function createPinnedMcpLookup(target: ValidatedMcpNetworkTarget) {
  return ((_hostname, options, callback) => {
    if (target.address === null) {
      callback(new Error(`MCP hostname did not resolve: ${target.hostname}.`), [])
      return
    }
    if (options.all) {
      callback(null, [{ address: target.address, family: target.family }])
      return
    }
    callback(null, target.address, target.family)
  }) satisfies PinnedLookup
}

/**
 * The pinned dispatcher of a validated target. With a Host proxy the request goes through it, and
 * the pinned address applies only to the direct route that `NO_PROXY` hosts and loopback take.
 */
function dispatcherFor(
  undici: UndiciModule,
  target: ValidatedMcpNetworkTarget,
  dispatchers: Map<string, Dispatcher1Wrapper>,
  route: McpProxyRoute | null,
) {
  const proxyKey = route === null ? '' : JSON.stringify(route.proxy)
  const key = `${target.hostname.toLowerCase()}\0${target.address}\0${String(target.family)}\0${proxyKey}`
  const existing = dispatchers.get(key)
  if (existing) return existing
  const connect = {
    lookup: createPinnedMcpLookup(target),
    ...(ipFamily(target.hostname) === 0 ? { servername: target.hostname } : {}),
  }
  const dispatcher = new undici.Dispatcher1Wrapper(
    route === null
      ? new undici.Agent({ allowH2: false, connect })
      : route.api.hostProxyDispatcher(undici, route.proxy, connect),
  )
  dispatchers.set(key, dispatcher)
  return dispatcher
}

export type SecureMcpFetch = FetchLike & { readonly close: () => Promise<void> }

export { MCP_FETCH_CLOSE_GRACE_MS } from './secure-fetch-close'

function redirectRequestInit(status: number, init: RequestInit) {
  if (
    status !== HTTP_SEE_OTHER &&
    !((status === HTTP_MOVED_PERMANENTLY || status === HTTP_FOUND) && init.method === 'POST')
  ) {
    return init
  }
  const headers = new Headers(init.headers)
  headers.delete('content-length')
  headers.delete('content-type')
  return { ...init, method: 'GET', body: null, headers } satisfies RequestInit
}

function redirectCredentials(originChanged: boolean, init: RequestInit) {
  if (!originChanged) return init
  const headers = new Headers(init.headers)
  headers.delete('authorization')
  headers.delete('cookie')
  headers.delete('proxy-authorization')
  return { ...init, headers }
}

export function createSecureMcpFetch(input: {
  readonly baseUrl: URL
  readonly allowedDomains?: readonly string[]
  /** Allow redirect hosts discovered at runtime; every hop still passes protocol and SSRF validation. */
  readonly allowPublicRedirects?: boolean
  readonly allowInsecurePrivateNetwork?: boolean
  readonly allowLoopback?: boolean
  readonly allowPlainHttp?: boolean
  readonly maxResponseBytes?: number
  readonly fetchFn?: PinnedFetch
  readonly resolveHostname?: HostnameResolver
}) {
  const allowedHosts = normalizeMcpAllowedHosts([
    input.baseUrl.hostname,
    ...(input.allowedDomains ?? []),
  ])
  const dispatchers = new Map<string, Dispatcher1Wrapper>()
  const requests = new McpFetchRequests()
  // Closing can end a request, or a body still streaming, that would otherwise wait out a host.
  // undici loads before the request is sent, so a close meanwhile still refuses it, and the
  // request's dispatcher exists by the time a close looks for the ones to end.
  const pinnedFetch: PinnedFetch = async (url, init, target) => {
    const undici = await loadUndici()
    const route = mcpProxyRoute()
    return requests.send(init, (signal) => {
      const requestInit: DispatcherRequestInit = {
        ...init,
        signal,
        dispatcher: dispatcherFor(undici, target, dispatchers, route),
      }
      return fetch(url, requestInit)
    })
  }

  return Object.assign(
    async (urlInput: Parameters<FetchLike>[0], requestInit: RequestInit = {}) => {
      requests.assertOpen()
      let url = new URL(typeof urlInput === 'string' ? urlInput : urlInput.toString())
      let init: RequestInit = { ...requestInit, redirect: 'manual' }

      for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
        const target = await validateMcpNetworkTarget({
          url,
          allowedHosts,
          allowInsecurePrivateNetwork: input.allowInsecurePrivateNetwork === true,
          ...(input.allowLoopback !== undefined ? { allowLoopback: input.allowLoopback } : {}),
          ...(input.allowPlainHttp ? { allowPlainHttp: true } : {}),
          ...(input.resolveHostname ? { resolveHostname: input.resolveHostname } : {}),
          throughProxy: goesThroughProxy(url),
        })
        const response = await (input.fetchFn ?? pinnedFetch)(url, init, target)
        if (!REDIRECT_STATUSES.has(response.status)) {
          return input.maxResponseBytes === undefined
            ? response
            : limitMcpResponseBytes(response, input.maxResponseBytes)
        }
        void response.body?.cancel().catch(() => undefined)
        if (redirectCount === MAX_REDIRECTS) throw new Error('MCP HTTP redirect limit exceeded.')
        const location = response.headers.get('location')
        if (!location) throw new Error('MCP HTTP redirect did not include a Location header.')
        const nextUrl = new URL(location, url)
        if (input.allowPublicRedirects === true && nextUrl.hostname !== url.hostname) {
          allowedHosts.add(nextUrl.hostname.toLowerCase())
        }
        init = {
          ...redirectCredentials(
            nextUrl.origin !== url.origin,
            redirectRequestInit(response.status, init),
          ),
          redirect: 'manual',
        }
        url = nextUrl
      }

      throw new Error('MCP HTTP redirect limit exceeded.')
    },
    {
      async close() {
        const activeDispatchers = [...dispatchers.values()]
        dispatchers.clear()
        await requests.close(activeDispatchers)
      },
    },
  )
}
