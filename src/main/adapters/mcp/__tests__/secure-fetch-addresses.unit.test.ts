import { describe, expect, it } from 'vitest'
import { validateMcpNetworkTarget } from '../runtime/secure-fetch'
import { ipFamily, isLoopbackAddress } from '../runtime/secure-fetch-loopback'

function resolvingTo(address: string) {
  return async () => [{ address, family: ipFamily(address) }]
}

function validate(
  address: string,
  options: { readonly allowInsecurePrivateNetwork?: boolean } = {},
) {
  return validateMcpNetworkTarget({
    url: new URL('https://mcp.example/mcp'),
    allowedHosts: new Set(['mcp.example']),
    allowInsecurePrivateNetwork: options.allowInsecurePrivateNetwork === true,
    resolveHostname: resolvingTo(address),
  })
}

describe('MCP network addresses', () => {
  it.each([
    '0.1.2.3',
    '10.0.0.1',
    '100.64.0.1',
    '169.254.169.254',
    '172.16.5.4',
    '192.0.0.8',
    '192.0.2.1',
    '192.168.1.1',
    '198.18.0.1',
    '203.0.113.9',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::ffff:10.0.0.1',
    '64:ff9b:1::1',
    '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '2001:db8::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fec0::1',
    'ff02::1',
  ])('refuses %s, a private or reserved address', async (address) => {
    await expect(validate(address)).rejects.toThrow(
      'MCP hostname resolves to a private or reserved address: mcp.example.',
    )
  })

  it.each([
    ['93.184.216.34', 4],
    ['2606:4700:10::6814:179a', 6],
    // Teredo is 2001::/32 alone: the rest of 2001::/16 holds public allocations.
    ['2001:4860:4860::8888', 6],
    ['2001:1::1', 6],
  ] as const)('connects to %s, a public address', async (address, family) => {
    await expect(validate(address)).resolves.toEqual({ hostname: 'mcp.example', address, family })
  })

  it('allows a private address only when the server allows the private network', async () => {
    await expect(
      validate('10.0.0.1', { allowInsecurePrivateNetwork: true }),
    ).resolves.toMatchObject({ address: '10.0.0.1', family: 4 })
  })

  it('tells loopback addresses and IP families apart as net.isIP did', () => {
    expect(
      ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1', '::FFFF:7f00:1'].map(isLoopbackAddress),
    ).toEqual([true, true, true, true, true])
    expect(['10.0.0.1', '::2', 'localhost', ''].map(isLoopbackAddress)).toEqual([
      false,
      false,
      false,
      false,
    ])
    expect(['1.2.3.4', '::1', 'example.com', '[::1]', '1.2.3'].map(ipFamily)).toEqual([
      4, 6, 0, 0, 0,
    ])
  })

  it('resolves through the system resolver by default: an IP literal is its own answer', async () => {
    await expect(
      validateMcpNetworkTarget({
        url: new URL('http://127.0.0.1:9/mcp'),
        allowedHosts: new Set(['127.0.0.1']),
        allowInsecurePrivateNetwork: true,
        allowLoopback: true,
        allowPlainHttp: true,
      }),
    ).resolves.toEqual({ hostname: '127.0.0.1', address: '127.0.0.1', family: 4 })
  })

  it('resolves a host name with the system resolver, the hosts file included', async () => {
    const target = await validateMcpNetworkTarget({
      url: new URL('http://localhost:9/mcp'),
      allowedHosts: new Set(['localhost']),
      allowInsecurePrivateNetwork: true,
      allowLoopback: true,
      allowPlainHttp: true,
    })

    expect(isLoopbackAddress(target.address ?? '')).toBe(true)
    expect(target.family).toBe(ipFamily(target.address ?? ''))
  })
})
