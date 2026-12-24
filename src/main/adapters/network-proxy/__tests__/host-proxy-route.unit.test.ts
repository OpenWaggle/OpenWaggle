import { describe, expect, it } from 'vitest'
import type { HostProxy } from '../../../host-proxy-environment'
import { proxyAppliesTo } from '../host-proxy-route'

function proxy(noProxy: string, httpProxy = 'http://proxy:3128') {
  const value: HostProxy = {
    source: 'environment',
    httpProxy,
    httpsProxy: 'http://proxy:3128',
    noProxy,
  }
  return value
}

describe("undici's NO_PROXY matching, decided before a request", () => {
  it.each([
    ['corp.example', 'https://corp.example/', false],
    ['corp.example', 'https://mcp.corp.example/', false],
    ['.corp.example', 'https://corp.example/', false],
    ['*.corp.example', 'https://corp.example/', true],
    ['*.corp.example', 'https://mcp.corp.example/', false],
    ['corp.example:8443', 'https://corp.example/', true],
    ['corp.example:8443', 'https://corp.example:8443/', false],
    ['[::1]:8080', 'http://[::1]:8080/', false],
    ['::1', 'http://[::1]/', false],
    ['*', 'https://anything.example/', false],
    ['*:80', 'https://anything.example/', true],
    ['localhost', 'http://mcp.localhost/', false],
    ['10.0.0.0/8', 'http://10.1.2.3/', true],
    ['', 'https://mcp.example./', true],
  ])('NO_PROXY=%s sends %s through the proxy: %s', (noProxy, url, expected) => {
    expect(proxyAppliesTo(proxy(noProxy), new URL(url))).toBe(expected)
  })

  it('sends an http request direct when only an https proxy is set', () => {
    expect(proxyAppliesTo(proxy('', ''), new URL('http://mcp.example/'))).toBe(false)
    expect(proxyAppliesTo(proxy('', ''), new URL('https://mcp.example/'))).toBe(true)
  })
})
