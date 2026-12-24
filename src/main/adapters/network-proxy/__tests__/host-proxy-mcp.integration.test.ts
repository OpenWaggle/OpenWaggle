import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { HostnameResolver } from '../../mcp/runtime/secure-fetch'
import { createSecureMcpFetch } from '../../mcp/runtime/secure-fetch'
import { setHostProxySetting } from '../network-proxy-module'
import {
  closeTestServers,
  snapshotFetchGlobals,
  startRoutingProxy,
  startTarget,
} from './host-proxy.test-support'

/*
 * ADR 0107: on the proxied route the proxy is the trust boundary, as for a browser behind it. A
 * refusal that needs no lookup still applies, and so does one a local lookup finds; a name that
 * does not resolve here goes to the proxy, whose own rules decide. The direct route keeps its pin.
 */
const MCP_URL = 'http://mcp.proxy-test.invalid/mcp'

let restoreFetchGlobals: () => void = () => undefined
beforeAll(() => {
  restoreFetchGlobals = snapshotFetchGlobals()
})
afterEach(async () => {
  await setHostProxySetting(undefined)
  await closeTestServers()
})
afterAll(() => restoreFetchGlobals())

async function behindProxy() {
  const proxy = await startRoutingProxy(await startTarget())
  await setHostProxySetting(proxy.origin)
  return proxy
}

async function post(url: string, resolveHostname: HostnameResolver) {
  const mcpFetch = createSecureMcpFetch({
    baseUrl: new URL(url),
    allowPlainHttp: true,
    resolveHostname,
  })
  try {
    const response = await mcpFetch(url, { method: 'POST' })
    const body: unknown = await response.json()
    return body
  } finally {
    await mcpFetch.close()
  }
}

describe('an MCP server behind the Host proxy', () => {
  it('sends a name that resolves to a public address through the proxy, by name', async () => {
    const proxy = await behindProxy()

    await expect(
      post(MCP_URL, async () => [{ address: '93.184.216.34', family: 4 }]),
    ).resolves.toEqual({
      number: 1,
    })
    expect(proxy.forwarded).toEqual([{ method: 'CONNECT', target: 'mcp.proxy-test.invalid:80' }])
  })

  it('sends a name that does not resolve here through the proxy, by name', async () => {
    const proxy = await behindProxy()
    const notFound = Object.assign(new Error('getaddrinfo ENOTFOUND mcp.proxy-test.invalid'), {
      code: 'ENOTFOUND',
    })

    await expect(post(MCP_URL, async () => [])).resolves.toEqual({ number: 1 })
    await expect(
      post(MCP_URL, async () => {
        throw notFound
      }),
    ).resolves.toEqual({ number: 1 })
    expect(proxy.forwarded).toHaveLength(2)
  })

  it('refuses a name that resolves to a private address, and sends nothing', async () => {
    const proxy = await behindProxy()

    await expect(post(MCP_URL, async () => [{ address: '10.0.0.5', family: 4 }])).rejects.toThrow(
      'MCP hostname resolves to a private or reserved address: mcp.proxy-test.invalid.',
    )
    await expect(
      post('http://10.0.0.5/mcp', async (host) => [{ address: host, family: 4 }]),
    ).rejects.toThrow('MCP hostname resolves to a private or reserved address: 10.0.0.5.')
    expect(proxy.forwarded).toEqual([])
  })

  // A URL keeps an IPv6 literal in brackets; the literal is checked here, never left to the proxy.
  it.each(['[fd00::1]', '[fe80::1]', '[::ffff:a00:1]', '[::ffff:7f00:1]'])(
    'refuses the IPv6 literal %s, and sends nothing to the proxy',
    async (host) => {
      const proxy = await behindProxy()

      await expect(post(`http://${host}/mcp`, async () => [])).rejects.toThrow(
        `MCP hostname resolves to a private or reserved address: ${host}.`,
      )
      expect(proxy.forwarded).toEqual([])
    },
  )

  it('still refuses a name that does not resolve when it goes direct', async () => {
    const proxy = await startRoutingProxy(await startTarget())
    await setHostProxySetting(proxy.origin)
    const direct = 'http://mcp.localhost/mcp'

    await expect(post(direct, async () => [])).rejects.toThrow(
      'MCP hostname did not resolve: mcp.localhost.',
    )
    expect(proxy.forwarded).toEqual([])
  })
})
