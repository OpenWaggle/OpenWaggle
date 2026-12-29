import { describe, expect, it, vi } from 'vitest'
import type { HostnameResolver } from '../../../platform/dns-lookup'
import { createLocalNetworkRequestCheck } from '../visualization-local-network-guard'

function resolverFor(table: Record<string, readonly string[]>) {
  return vi.fn<HostnameResolver>(async (hostname) => {
    const addresses = table[hostname]
    if (!addresses) throw new Error(`ENOTFOUND ${hostname}`)
    return addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
  })
}

describe('createLocalNetworkRequestCheck', () => {
  it('refuses local names and address literals without resolving anything', async () => {
    const resolver = resolverFor({})
    const reaches = createLocalNetworkRequestCheck(resolver)

    for (const url of [
      'https://localhost:8080/x',
      'https://app.localhost/',
      'wss://printer.local/socket',
      'https://127.0.0.1/',
      'https://127.1/',
      'https://2130706433/',
      'https://0x7f.0.0.1/',
      'https://[::1]/',
      'https://[::ffff:7f00:1]/',
      'https://[fe80::1]/',
      'https://10.0.0.5:3000/api',
      'https://169.254.169.254/latest/meta-data/',
    ]) {
      expect(await reaches(url), url).toBe(true)
    }
    expect(resolver).not.toHaveBeenCalled()
  })

  it('allows public address literals without resolving anything', async () => {
    const resolver = resolverFor({})
    const reaches = createLocalNetworkRequestCheck(resolver)

    expect(await reaches('https://8.8.8.8/')).toBe(false)
    expect(await reaches('https://[2606:4700:4700::1111]/')).toBe(false)
    expect(resolver).not.toHaveBeenCalled()
  })

  it('allows a name that resolves only to public addresses', async () => {
    const reaches = createLocalNetworkRequestCheck(
      resolverFor({ 'cdn.example.com': ['93.184.216.34', '2606:2800:220:1::1'] }),
    )

    expect(await reaches('https://cdn.example.com/lib.js')).toBe(false)
  })

  it('refuses a name when any of its addresses is local', async () => {
    const reaches = createLocalNetworkRequestCheck(
      resolverFor({
        'rebind.example.com': ['93.184.216.34', '192.168.1.10'],
        'mapped.example.com': ['::ffff:127.0.0.1'],
        'nat64.example.com': ['64:ff9b::a00:1'],
        'tunnel.example.com': ['2002:7f00:1::'],
      }),
    )

    for (const host of ['rebind', 'mapped', 'nat64', 'tunnel']) {
      expect(await reaches(`https://${host}.example.com/`), host).toBe(true)
    }
  })

  it('allows a name that resolves to a NAT64 address of a public server', async () => {
    const reaches = createLocalNetworkRequestCheck(
      resolverFor({ 'ipv4only.example.com': ['64:ff9b::5db8:d822'] }),
    )

    expect(await reaches('https://ipv4only.example.com/')).toBe(false)
  })

  it('refuses a name that does not resolve or resolves to nothing', async () => {
    const reaches = createLocalNetworkRequestCheck(resolverFor({ 'empty.example.com': [] }))

    expect(await reaches('https://missing.example.com/')).toBe(true)
    expect(await reaches('https://empty.example.com/')).toBe(true)
  })

  it('does not judge URLs that are not network requests', async () => {
    const resolver = resolverFor({})
    const reaches = createLocalNetworkRequestCheck(resolver)

    for (const url of [
      'data:text/plain,hello',
      'blob:https://localhost/uuid',
      'openwaggle-visualization://assets/lucide-0123456789abcdef.js',
      'not a url',
    ]) {
      expect(await reaches(url), url).toBe(false)
    }
    expect(resolver).not.toHaveBeenCalled()
  })

  it('keeps a verdict for a short time, then resolves again', async () => {
    const resolver = resolverFor({ 'cdn.example.com': ['93.184.216.34'] })
    let clock = 1_000
    const reaches = createLocalNetworkRequestCheck(resolver, () => clock)

    await Promise.all([
      reaches('https://cdn.example.com/a.js'),
      reaches('https://CDN.example.com/b.js'),
    ])
    await reaches('https://cdn.example.com/c.js')
    expect(resolver).toHaveBeenCalledTimes(1)

    clock += 60_000
    await reaches('https://cdn.example.com/d.js')
    expect(resolver).toHaveBeenCalledTimes(2)
  })

  it('judges a name again after its addresses change', async () => {
    const answers = [['93.184.216.34'], ['127.0.0.1']]
    const resolver = vi.fn<HostnameResolver>(async () =>
      (answers.shift() ?? []).map((address) => ({ address, family: 4 })),
    )
    let clock = 0
    const reaches = createLocalNetworkRequestCheck(resolver, () => clock)

    expect(await reaches('https://moving.example.com/')).toBe(false)
    clock += 60_000
    expect(await reaches('https://moving.example.com/')).toBe(true)
  })
})
