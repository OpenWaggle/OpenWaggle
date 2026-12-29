import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import {
  isIpAddressLiteral,
  isLocalNetworkAddress,
  isLocalNetworkHostname,
} from '@shared/utils/local-network-address'
import { type HostnameResolver, resolveHostname } from '../../platform/dns-lookup'
import {
  createNodeHttpServer,
  type NodeIncomingMessage,
  type NodeServerResponse,
} from '../http-server/node-http-server'
import { constantTimeEqual } from '../platform/hashing'
import {
  dialNetTunnel,
  pipeTunnel,
  type ProxyClientSocket,
  type ProxyTunnel,
  type ProxyTunnelDialer,
} from './visualization-check-proxy-tunnel'
import {
  localNetworkRefusalOf,
  parseRequestUrl,
  schemeRefusalOf,
} from './visualization-check-redirects'

export type { ProxyTunnel, ProxyTunnelDialer } from './visualization-check-proxy-tunnel'

const LOOPBACK_HOST = '127.0.0.1'
const EPHEMERAL_PORT = 0
const MIN_TCP_PORT = 1
const MAX_TCP_PORT = 65_535
const HTTP_BAD_REQUEST = 400
const HTTP_FORBIDDEN = 403
const HTTP_PROXY_AUTH_REQUIRED = 407
const HTTP_BAD_GATEWAY = 502
const BASIC_SCHEME = 'basic '
const PROXY_REALM = 'Basic realm="openwaggle-visualization-check"'
const CLOSING_BRACKET_COLON_LENGTH = 2
const INVALID_HOST_CHARACTERS = /[\s/@?\\]/u
const PORT_PATTERN = /^\d+$/u

export interface VisualizationCheckProxyOptions {
  readonly resolveHost?: HostnameResolver
  readonly dial?: ProxyTunnelDialer
  readonly onRefused?: (error: InlineVisualizationFrameError) => void
}

export interface VisualizationCheckProxy {
  readonly serverUrl: string
  readonly port: number
  readonly username: string
  readonly password: string
  readonly close: () => Promise<void>
}

function stripBrackets(host: string) {
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
}

function formatAuthorityHost(host: string) {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
}

/** Parses a `CONNECT` `host:port` authority, accepting bracketed IPv6 literals. */
export function parseConnectAuthority(authority: string | undefined) {
  if (authority === undefined || authority === '' || INVALID_HOST_CHARACTERS.test(authority)) {
    return null
  }
  let host: string
  let portText: string
  if (authority.startsWith('[')) {
    const closing = authority.indexOf(']:')
    if (closing <= 1) return null
    host = authority.slice(1, closing)
    portText = authority.slice(closing + CLOSING_BRACKET_COLON_LENGTH)
  } else {
    const colon = authority.lastIndexOf(':')
    if (colon <= 0 || authority.indexOf(':') !== colon) return null
    host = authority.slice(0, colon)
    portText = authority.slice(colon + 1)
  }
  if (host === '' || !PORT_PATTERN.test(portText)) return null
  const port = Number(portText)
  if (!Number.isInteger(port) || port < MIN_TCP_PORT || port > MAX_TCP_PORT) return null
  return { host, port }
}

function firstHeader(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : value?.[0]
}

function isAuthorized(headerValue: string | string[] | undefined, expectedToken: string) {
  const header = firstHeader(headerValue)?.trim()
  if (header === undefined) return false
  if (!header.toLowerCase().startsWith(BASIC_SCHEME)) return false
  const token = header.slice(BASIC_SCHEME.length).trim()
  return constantTimeEqual(token, expectedToken)
}

/**
 * Resolves `host` and returns a validated public IP address to dial directly, or `null` when the
 * host is local, unresolvable, or resolves to any local/private/loopback/link-local address.
 */
async function resolveValidatedPublicIp(host: string, resolveHost: HostnameResolver) {
  const bare = stripBrackets(host.trim())
  if (isLocalNetworkHostname(bare)) return null
  if (isIpAddressLiteral(bare)) {
    return isLocalNetworkAddress(bare) ? null : bare
  }
  try {
    const addresses = await resolveHost(bare, { all: true, verbatim: true })
    if (addresses.length === 0) return null
    if (addresses.some(({ address }) => isLocalNetworkAddress(address))) return null
    return addresses[0]?.address ?? null
  } catch {
    return null
  }
}

function writeSocketStatus(
  socket: ProxyClientSocket,
  status: number,
  reason: string,
  extraHeaders = '',
) {
  if (socket.destroyed) return
  socket.end(`HTTP/1.1 ${String(status)} ${reason}\r\n${extraHeaders}Connection: close\r\n\r\n`)
}

async function classifyPlainHttpRefusal(url: string, resolveHost: HostnameResolver) {
  const parsed = parseRequestUrl(url)
  if (parsed === null) return localNetworkRefusalOf(url)
  const publicIp = await resolveValidatedPublicIp(parsed.hostname, resolveHost)
  if (publicIp === null) return localNetworkRefusalOf(url)
  return schemeRefusalOf(url, parsed.protocol, 'https:')
}

function handlePlainHttpRequest(input: {
  readonly req: NodeIncomingMessage
  readonly res: NodeServerResponse
  readonly expectedToken: string
  readonly isClosed: () => boolean
  readonly resolveHost: HostnameResolver
  readonly onRefused?: (error: InlineVisualizationFrameError) => void
}) {
  const { expectedToken, isClosed, onRefused, req, res, resolveHost } = input
  if (isClosed() || res.destroyed || res.writableEnded) return
  if (!isAuthorized(req.headers['proxy-authorization'], expectedToken)) {
    res.writeHead(HTTP_PROXY_AUTH_REQUIRED, {
      'Proxy-Authenticate': PROXY_REALM,
      Connection: 'close',
    })
    res.end()
    return
  }
  const targetUrl = req.url ?? ''
  void classifyPlainHttpRefusal(targetUrl, resolveHost)
    .then((refusal) => {
      if (!isClosed()) onRefused?.(refusal)
    })
    .catch(() => undefined)
    .then(() => {
      if (isClosed() || res.destroyed || res.writableEnded) return
      res.writeHead(HTTP_FORBIDDEN, { Connection: 'close' })
      res.end('Plain HTTP requests are refused by the visualization check proxy.')
    })
    .catch(() => undefined)
}

async function openValidatedConnectTunnel(input: {
  readonly target: { readonly host: string; readonly port: number }
  readonly clientSocket: ProxyClientSocket
  readonly head: Buffer
  readonly isClosed: () => boolean
  readonly resolveHost: HostnameResolver
  readonly dial: ProxyTunnelDialer
  readonly activeTunnels: Set<ProxyTunnel>
  readonly onRefused?: (error: InlineVisualizationFrameError) => void
}) {
  const validatedIp = await resolveValidatedPublicIp(input.target.host, input.resolveHost)
  if (input.isClosed() || input.clientSocket.destroyed) return
  if (validatedIp === null) {
    const url = `https://${formatAuthorityHost(input.target.host)}:${String(input.target.port)}`
    input.onRefused?.(localNetworkRefusalOf(url))
    writeSocketStatus(input.clientSocket, HTTP_FORBIDDEN, 'Forbidden')
    return
  }
  let upstream: ProxyTunnel
  try {
    upstream = await input.dial({ host: validatedIp, port: input.target.port })
  } catch {
    writeSocketStatus(input.clientSocket, HTTP_BAD_GATEWAY, 'Bad Gateway')
    return
  }
  if (input.isClosed() || input.clientSocket.destroyed) {
    await upstream.close()
    return
  }
  input.activeTunnels.add(upstream)
  input.clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
  pipeTunnel(input.clientSocket, upstream, input.head, () => {
    input.activeTunnels.delete(upstream)
  })
}

function listenLoopback(server: ReturnType<typeof createNodeHttpServer>) {
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(EPHEMERAL_PORT, LOOPBACK_HOST, () => {
      server.off('error', reject)
      const address = server.address()
      if (address === null || typeof address === 'string') {
        reject(new Error('Visualization check proxy did not bind to a TCP port.'))
        return
      }
      resolve(address.port)
    })
  })
}

/**
 * An in-process loopback HTTP/`CONNECT` proxy for one Visualization check BrowserContext (ADR 0111).
 *
 * Playwright's `context.route` does not attach to `SharedWorker` targets, and `context.routeWebSocket`
 * misses Dedicated `Worker` WebSockets and synchronous `about:blank` iframe WebSockets. Routing the
 * context through this authenticated loopback proxy with `bypass: '<-loopback>'` enforces local-network
 * and scheme boundaries at the TCP layer for every target, every redirect hop, and prevents DNS
 * rebinding by dialing the validated public IP directly.
 */
export async function startVisualizationCheckProxy(options: VisualizationCheckProxyOptions = {}) {
  const resolveHost = options.resolveHost ?? resolveHostname
  const dial = options.dial ?? dialNetTunnel
  const username = crypto.randomUUID()
  const password = crypto.randomUUID()
  const expectedToken = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')

  const server = createNodeHttpServer()
  const activeSockets = new Set<ProxyClientSocket>()
  const activeTunnels = new Set<ProxyTunnel>()
  let closed = false

  server.on('clientError', (_error, socket) => {
    if (!socket.destroyed) socket.destroy()
  })

  server.on('request', (req, res) => {
    handlePlainHttpRequest({
      req,
      res,
      expectedToken,
      isClosed: () => closed,
      resolveHost,
      ...(options.onRefused === undefined ? {} : { onRefused: options.onRefused }),
    })
  })

  server.on('connect', (req, clientSocket, head) => {
    activeSockets.add(clientSocket)
    clientSocket.on('close', () => activeSockets.delete(clientSocket))
    clientSocket.on('error', () => {
      activeSockets.delete(clientSocket)
      if (!clientSocket.destroyed) clientSocket.destroy()
    })
    if (closed) {
      clientSocket.destroy()
      return
    }
    if (!isAuthorized(req.headers['proxy-authorization'], expectedToken)) {
      writeSocketStatus(
        clientSocket,
        HTTP_PROXY_AUTH_REQUIRED,
        'Proxy Authentication Required',
        `Proxy-Authenticate: ${PROXY_REALM}\r\n`,
      )
      return
    }
    const target = parseConnectAuthority(req.url)
    if (target === null) {
      writeSocketStatus(clientSocket, HTTP_BAD_REQUEST, 'Bad Request')
      return
    }
    void openValidatedConnectTunnel({
      target,
      clientSocket,
      head,
      isClosed: () => closed,
      resolveHost,
      dial,
      activeTunnels,
      ...(options.onRefused === undefined ? {} : { onRefused: options.onRefused }),
    })
  })

  const port = await listenLoopback(server)

  const close = async () => {
    if (closed) return
    closed = true
    for (const socket of [...activeSockets]) {
      if (!socket.destroyed) socket.destroy()
    }
    activeSockets.clear()
    await Promise.all([...activeTunnels].map((tunnel) => tunnel.close()))
    activeTunnels.clear()
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }

  return {
    serverUrl: `http://${LOOPBACK_HOST}:${String(port)}`,
    port,
    username,
    password,
    close,
  } satisfies VisualizationCheckProxy
}
