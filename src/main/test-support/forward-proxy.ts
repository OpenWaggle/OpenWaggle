import { Buffer } from 'node:buffer'
import { createServer, type IncomingMessage, request as httpRequest, type Server } from 'node:http'
import { connect, type Socket } from 'node:net'

/** One request the proxy let through: a CONNECT tunnel or an absolute-form HTTP request. */
export interface ForwardedRequest {
  readonly method: string
  /** `host:port` for a tunnel, the absolute URL for a plain request. */
  readonly target: string
}

export interface ForwardProxy {
  /** `http://127.0.0.1:<port>`, with no credentials. */
  readonly origin: string
  readonly port: number
  readonly forwarded: readonly ForwardedRequest[]
  /** Proxy-Authorization headers it was sent, decoded, so a test can check the credentials. */
  readonly authorizations: readonly string[]
  readonly close: () => Promise<void>
}

const PROXY_AUTHENTICATION_REQUIRED = 407
const BAD_REQUEST = 400
const BAD_GATEWAY = 502
const DEFAULT_HTTP_PORT = 80

function decodedAuthorization(request: IncomingMessage) {
  const header = request.headers['proxy-authorization']
  if (typeof header !== 'string' || !header.startsWith('Basic ')) return null
  return Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8')
}

function refuse(socket: Socket) {
  socket.end(`HTTP/1.1 ${PROXY_AUTHENTICATION_REQUIRED} Proxy Authentication Required\r\n\r\n`)
}

export interface ForwardProxyOptions {
  /** `user:password` a request must carry; without it any request passes. */
  readonly credentials?: string
  /**
   * Where the proxy really connects for a target, so a test can name hosts that do not resolve
   * (`*.invalid`): only a request through the proxy reaches them, as on a network that blocks
   * direct traffic.
   */
  readonly route?: (host: string, port: number) => { readonly host: string; readonly port: number }
}

/**
 * A local forward proxy for tests: it tunnels CONNECT requests and forwards absolute-form HTTP
 * requests, and records each one, so a test can tell what went through it.
 */
export async function startForwardProxy(options: ForwardProxyOptions = {}) {
  const route = options.route ?? ((host: string, port: number) => ({ host, port }))
  const forwarded: ForwardedRequest[] = []
  const authorizations: string[] = []
  const sockets = new Set<Socket>()
  const authorized = (request: IncomingMessage) => {
    const decoded = decodedAuthorization(request)
    if (decoded !== null) authorizations.push(decoded)
    return options.credentials === undefined || decoded === options.credentials
  }
  const server: Server = createServer((request, response) => {
    if (!authorized(request)) {
      response.writeHead(PROXY_AUTHENTICATION_REQUIRED).end()
      return
    }
    // A proxy is sent absolute-form URLs; a request in origin form (`GET /path`) is not one.
    if (!URL.canParse(request.url ?? '')) {
      response.writeHead(BAD_REQUEST).end()
      return
    }
    const url = new URL(request.url ?? '')
    forwarded.push({ method: request.method ?? 'GET', target: url.toString() })
    const to = route(url.hostname, Number(url.port) || DEFAULT_HTTP_PORT)
    const upstream = httpRequest(
      {
        host: to.host,
        port: to.port,
        path: `${url.pathname}${url.search}`,
        method: request.method,
        headers: { ...request.headers, host: url.host },
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? BAD_GATEWAY, answer.headers)
        answer.pipe(response)
      },
    )
    upstream.on('error', () => response.writeHead(BAD_GATEWAY).end())
    request.pipe(upstream)
  })
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  server.on('connect', (request: IncomingMessage, client: Socket, head: Buffer) => {
    if (!authorized(request)) {
      refuse(client)
      return
    }
    const target = request.url ?? ''
    forwarded.push({ method: 'CONNECT', target })
    const [host = '', port = '0'] = target.split(':')
    const to = route(host, Number(port))
    const upstream = connect(to.port, to.host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
    })
    sockets.add(upstream)
    upstream.on('close', () => sockets.delete(upstream))
    upstream.on('error', () => client.destroy())
    client.on('error', () => upstream.destroy())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  const proxy: ForwardProxy = {
    origin: `http://127.0.0.1:${port}`,
    port,
    forwarded,
    authorizations,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy()
        server.close(() => resolve())
      }),
  }
  return proxy
}
