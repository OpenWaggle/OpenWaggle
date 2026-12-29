import { EventEmitter } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import type { InlineVisualizationFrameError } from '@shared/types/inline-visualization'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  parseConnectAuthority,
  type ProxyTunnel,
  startVisualizationCheckProxy,
  type VisualizationCheckProxy,
} from '../visualization-check-proxy'

const proxies: VisualizationCheckProxy[] = []

afterEach(async () => {
  for (const proxy of proxies.splice(0)) {
    await proxy.close()
  }
})

function basicAuth(username: string, password: string) {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
}

function sendRawProxyRequest(port: number, payload: string) {
  return new Promise<string>((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port })
    let response = ''
    socket.on('error', reject)
    socket.on('data', (chunk) => {
      response += chunk.toString('utf8')
    })
    socket.on('end', () => resolve(response))
    socket.on('connect', () => {
      socket.write(payload)
    })
  })
}

function sendHttpViaProxy(port: number, targetUrl: string, headers: Record<string, string> = {}) {
  return new Promise<{ readonly status: number; readonly headers: http.IncomingHttpHeaders }>(
    (resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: targetUrl,
          headers,
        },
        (res) => {
          res.resume()
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers }))
        },
      )
      req.on('error', reject)
      req.end()
    },
  )
}

function makeMemoryTunnel() {
  const emitter = new EventEmitter()
  const written: Uint8Array[] = []
  let closed = false
  const tunnel: ProxyTunnel = {
    write: async (chunk) => {
      written.push(new Uint8Array(chunk))
      // Echo back uppercase bytes to prove bidirectional tunneling.
      const echoed = Buffer.from(Buffer.from(chunk).toString('utf8').toUpperCase(), 'utf8')
      emitter.emit('data', echoed)
    },
    onData: (listener) => {
      emitter.on('data', (chunk: Uint8Array) => {
        void listener(chunk)
      })
    },
    onClose: (listener) => {
      emitter.on('close', listener)
    },
    close: async () => {
      if (closed) return
      closed = true
      emitter.emit('close')
    },
  }
  return { tunnel, written, isClosed: () => closed }
}

describe('parseConnectAuthority', () => {
  it.each([
    ['cdn.example.com:443', { host: 'cdn.example.com', port: 443 }],
    ['93.184.216.34:8443', { host: '93.184.216.34', port: 8443 }],
    [
      '[2606:2800:220:1:248:1893:25c8:1946]:443',
      { host: '2606:2800:220:1:248:1893:25c8:1946', port: 443 },
    ],
    ['[::1]:8443', { host: '::1', port: 8443 }],
  ] as const)('parses %s', (input, expected) => {
    expect(parseConnectAuthority(input)).toEqual(expected)
  })

  it.each([
    undefined,
    '',
    'example.com',
    'example.com:0',
    'example.com:65536',
    'example.com:abc',
    ':443',
    '[]:443',
    'bad host:443',
    'example.com/path:443',
  ])('rejects invalid authority %j', (input) => {
    expect(parseConnectAuthority(input)).toBeNull()
  })
})

describe('startVisualizationCheckProxy', () => {
  it('requires per-context Proxy-Authorization on both CONNECT and plain HTTP requests', async () => {
    const dial = vi.fn()
    const proxy = await startVisualizationCheckProxy({ dial })
    proxies.push(proxy)

    const missingConnect = await sendRawProxyRequest(
      proxy.port,
      'CONNECT 93.184.216.34:443 HTTP/1.1\r\nHost: 93.184.216.34:443\r\n\r\n',
    )
    expect(missingConnect).toContain('HTTP/1.1 407 Proxy Authentication Required')
    expect(missingConnect).toContain('Proxy-Authenticate: Basic')

    const wrongConnect = await sendRawProxyRequest(
      proxy.port,
      `CONNECT 93.184.216.34:443 HTTP/1.1\r\nHost: 93.184.216.34:443\r\nProxy-Authorization: ${basicAuth('wrong', 'creds')}\r\n\r\n`,
    )
    expect(wrongConnect).toContain('HTTP/1.1 407 Proxy Authentication Required')

    const missingHttp = await sendHttpViaProxy(proxy.port, 'http://127.0.0.1:80/')
    expect(missingHttp.status).toBe(407)
    expect(missingHttp.headers['proxy-authenticate']).toContain('Basic')
    expect(dial).not.toHaveBeenCalled()
  })

  it('refuses plain HTTP requests with 403 Forbidden and records the refusal', async () => {
    const refusals: InlineVisualizationFrameError[] = []
    const proxy = await startVisualizationCheckProxy({
      resolveHost: async (hostname) =>
        hostname === 'public.example.test' ? [{ address: '93.184.216.34', family: 4 }] : [],
      onRefused: (error) => refusals.push(error),
    })
    proxies.push(proxy)
    const auth = { 'proxy-authorization': basicAuth(proxy.username, proxy.password) }

    const local = await sendHttpViaProxy(proxy.port, 'http://127.0.0.1:8080/secret', auth)
    const publicPlain = await sendHttpViaProxy(proxy.port, 'http://public.example.test/plain', auth)

    expect(local.status).toBe(403)
    expect(publicPlain.status).toBe(403)
    expect(refusals).toEqual([
      expect.objectContaining({
        kind: 'request-refused',
        url: 'http://127.0.0.1:8080/secret',
        message: expect.stringContaining('local network'),
      }),
      expect.objectContaining({
        kind: 'request-refused',
        url: 'http://public.example.test/plain',
        message: expect.stringContaining('http:'),
      }),
    ])
  })

  it.each([
    '127.0.0.1:8443',
    '[::1]:8443',
    '10.0.0.5:443',
    '012.0.0.1:443',
    '169.254.169.254:80',
    'localhost:443',
    'sub.localhost:443',
    'printer.local:443',
    'rebind.example.test:443',
    'empty.example.test:443',
    'nxdomain.example.test:443',
  ])('refuses CONNECT to local, mixed-DNS, or unresolvable target %s', async (authority) => {
    const dial = vi.fn()
    const refusals: InlineVisualizationFrameError[] = []
    const proxy = await startVisualizationCheckProxy({
      dial,
      resolveHost: async (hostname) => {
        if (hostname === 'rebind.example.test') {
          return [
            { address: '93.184.216.34', family: 4 },
            { address: '10.0.0.5', family: 4 },
          ]
        }
        if (hostname === 'empty.example.test') return []
        throw new Error(`ENOTFOUND ${hostname}`)
      },
      onRefused: (error) => refusals.push(error),
    })
    proxies.push(proxy)

    const response = await sendRawProxyRequest(
      proxy.port,
      `CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\nProxy-Authorization: ${basicAuth(proxy.username, proxy.password)}\r\n\r\n`,
    )

    expect(response).toContain('HTTP/1.1 403 Forbidden')
    expect(dial).not.toHaveBeenCalled()
    expect(refusals).toHaveLength(1)
    expect(refusals[0]?.kind).toBe('request-refused')
  })

  it('dials the validated public IP directly (preventing DNS rebinding) and tunnels bytes bidirectionally', async () => {
    const memory = makeMemoryTunnel()
    const dial = vi.fn(async () => memory.tunnel)
    const proxy = await startVisualizationCheckProxy({
      dial,
      resolveHost: async (hostname) => {
        expect(hostname).toBe('public.example.test')
        return [{ address: '93.184.216.34', family: 4 }]
      },
    })
    proxies.push(proxy)

    const echoed = await new Promise<string>((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port: proxy.port })
      let buffer = ''
      let established = false
      socket.on('error', reject)
      socket.on('data', (chunk) => {
        buffer += chunk.toString('utf8')
        if (!established && buffer.includes('\r\n\r\n')) {
          established = true
          const afterHeaders = buffer.slice(buffer.indexOf('\r\n\r\n') + 4)
          expect(buffer).toContain('HTTP/1.1 200 Connection Established')
          buffer = afterHeaders
          socket.write('hello-tunnel')
          return
        }
        if (established && buffer.includes('HELLO-TUNNEL')) {
          socket.end()
          resolve(buffer)
        }
      })
      socket.on('connect', () => {
        socket.write(
          `CONNECT public.example.test:443 HTTP/1.1\r\nHost: public.example.test:443\r\nProxy-Authorization: ${basicAuth(proxy.username, proxy.password)}\r\n\r\n`,
        )
      })
    })

    expect(dial).toHaveBeenCalledTimes(1)
    expect(dial).toHaveBeenCalledWith({ host: '93.184.216.34', port: 443 })
    expect(echoed).toBe('HELLO-TUNNEL')
    await proxy.close()
    expect(memory.isClosed()).toBe(true)
  })

  it('skips onRefused and response writes when closed while plain HTTP DNS lookup is in flight', async () => {
    const lookup: {
      release?: (addresses: readonly { address: string; family: number }[]) => void
    } = {}
    const refusals: InlineVisualizationFrameError[] = []
    const proxy = await startVisualizationCheckProxy({
      resolveHost: () =>
        new Promise((resolve) => {
          lookup.release = resolve
        }),
      onRefused: (error) => refusals.push(error),
    })
    proxies.push(proxy)

    const request = http.request({
      host: '127.0.0.1',
      port: proxy.port,
      method: 'GET',
      path: 'http://public.example.test/plain',
      headers: { 'proxy-authorization': basicAuth(proxy.username, proxy.password) },
    })
    request.on('error', () => undefined)
    request.end()

    await vi.waitFor(() => {
      expect(lookup.release).toBeDefined()
    })
    await proxy.close()
    lookup.release?.([{ address: '93.184.216.34', family: 4 }])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(refusals).toEqual([])
  })
})
