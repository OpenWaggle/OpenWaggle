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
  it.each(['[fd00::1]', '[fe80::1]', '[::ffff:a00:1]', '[::ffff:7f00:1]', '[::ffff:808:808]'])(
    'refuses %s, direct or through the proxy',
    async (host) => {
      const refusal = `MCP hostname resolves to a private or reserved address: ${host}.`
      await expect(validate(`https://${host}/mcp`, { throughProxy: true })).rejects.toThrow(refusal)
      await expect(validate(`https://${host}/mcp`)).rejects.toThrow(refusal)
    },
  )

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

  // Before, a public IPv6 literal was refused by accident ("did not resolve"); it is pinned now.
  it('pins a public IPv6 literal to itself, direct or through the proxy', async () => {
    const pinned = { hostname: '2606:4700:4700::1111', address: '2606:4700:4700::1111', family: 6 }

    await expect(validate('https://[2606:4700:4700::1111]/mcp')).resolves.toEqual(pinned)
    await expect(
      validate('https://[2606:4700:4700::1111]/mcp', { throughProxy: true }),
    ).resolves.toEqual(pinned)
  })

  it('compares an allow-list entry and a host without their brackets', () => {
    const allowed = normalizeMcpAllowedHosts(['https://[2606:4700::1]/', '[2606:4700::2]'])

    expect([...allowed]).toEqual(['2606:4700::1', '2606:4700::2'])
    expect(isAllowedMcpHostname(allowed, '[2606:4700::1]')).toBe(true)
    expect(isAllowedMcpHostname(allowed, '2606:4700::2')).toBe(true)
  })
})
