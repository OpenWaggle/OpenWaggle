import { describe, expect, it } from 'vitest'
import { validateMcpNetworkTarget } from '../runtime/secure-fetch'
import { isAllowedMcpHostname, normalizeMcpAllowedHosts } from '../runtime/mcp-network-hosts'

/*
 * A URL keeps an IPv6 literal in brackets (`new URL('https://[fd00::1]/').hostname` is
 * `[fd00::1]`). The literal is its own answer whatever its brackets, on the direct route and on the
 * proxied one, so it is never left to the proxy as a name (ADR 0107).
 */
function validate(href: string, options: { throughProxy?: boolean; allowLoopback?: boolean } = {}) {
  const url = new URL(href)
  return validateMcpNetworkTarget({
    url,
    allowedHosts: normalizeMcpAllowedHosts([url.hostname]),
    allowInsecurePrivateNetwork: false,
    ...options,
  })
}

describe('MCP targets that are IPv6 literals', () => {
  it.each([
    '[fd00::1]',
    '[fe80::1]',
    '[::ffff:a00:1]',
    '[::ffff:7f00:1]',
    '[::ffff:808:808]',
    // NAT64 (RFC 6052's 64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address, judged as one.
    '[64:ff9b::a00:1]',
    '[64:ff9b::a9fe:a9fe]',
    '[64:ff9b::7f00:1]',
    '[2002:a00:1::]',
    '[2002:7f00:1::]',
    // 192.168.1.1, read from its own octets: one octet off either way reads a public address.
    '[2002:c0a8:101:ffff::1]',
    // Teredo (2001::/32) hides its IPv4 address; SIIT (::ffff:0:0:0/96) is refused whole.
    '[2001::1]',
    '[::ffff:0:a00:1]',
  ])('refuses %s, direct or through the proxy', async (host) => {
    const refusal = `MCP hostname resolves to a private or reserved address: ${host}.`
    await expect(validate(`https://${host}/mcp`, { throughProxy: true })).rejects.toThrow(refusal)
    await expect(validate(`https://${host}/mcp`)).rejects.toThrow(refusal)
  })

  it('pins [::1] on the direct route, and refuses it where loopback is not allowed', async () => {
    await expect(validate('http://[::1]:3000/mcp', { throughProxy: true })).resolves.toEqual({
      hostname: '::1',
      address: '::1',
      family: 6,
    })
    await expect(validate('http://[::1]:3000/mcp', { allowLoopback: false })).rejects.toThrow(
      'MCP loopback target is not permitted: [::1].',
    )
  })

  // Before, a public IPv6 literal was refused by accident ("did not resolve"). It is accepted as
  // itself now: pinned on the direct route, named in the CONNECT through the proxy.
  it('accepts a public IPv6 literal as itself, direct or through the proxy', async () => {
    const pinned = { hostname: '2606:4700:4700::1111', address: '2606:4700:4700::1111', family: 6 }

    await expect(validate('https://[2606:4700:4700::1111]/mcp')).resolves.toEqual(pinned)
    await expect(
      validate('https://[2606:4700:4700::1111]/mcp', { throughProxy: true }),
    ).resolves.toEqual(pinned)
  })

  // 2002:80a:0:100:: carries 8.10.0.0; read one octet late it would be 10.0.0.1.
  it.each(['64:ff9b::808:808', '2002:808:808::', '2002:80a:0:100::'])(
    'accepts [%s], which carries a public IPv4 address, direct or through the proxy',
    async (address) => {
      const pinned = { hostname: address, address, family: 6 }

      await expect(validate(`https://[${address}]/mcp`)).resolves.toEqual(pinned)
      await expect(validate(`https://[${address}]/mcp`, { throughProxy: true })).resolves.toEqual(
        pinned,
      )
    },
  )

  it('refuses a name that resolves to a NAT64 address of a private IPv4 address', async () => {
    const url = new URL('https://mcp.example.com/mcp')
    const target = {
      url,
      allowedHosts: normalizeMcpAllowedHosts([url.hostname]),
      allowInsecurePrivateNetwork: false,
      resolveHostname: async () => [{ address: '64:ff9b::a00:1', family: 6 }],
    }

    await expect(validateMcpNetworkTarget(target)).rejects.toThrow(
      'MCP hostname resolves to a private or reserved address: mcp.example.com.',
    )
    await expect(validateMcpNetworkTarget({ ...target, throughProxy: true })).rejects.toThrow(
      'MCP hostname resolves to a private or reserved address: mcp.example.com.',
    )
  })

  it('compares an allow-list entry and a host without their brackets', () => {
    const allowed = normalizeMcpAllowedHosts(['https://[2606:4700::1]/', '[2606:4700::2]'])

    expect([...allowed]).toEqual(['2606:4700::1', '2606:4700::2'])
    expect(isAllowedMcpHostname(allowed, '[2606:4700::1]')).toBe(true)
    expect(isAllowedMcpHostname(allowed, '2606:4700::2')).toBe(true)
  })
})
