import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type FaviconFetchImpl,
  fetchFaviconForOrigin,
  isBlockedFaviconAddress,
  normalizeFetchableFaviconOrigin,
  resetFaviconFetchCacheForTests,
} from '../favicon-fetch-service'
import {
  detectSafeFaviconMime,
  extractFaviconCandidatesFromHtml,
  MAX_FAVICON_IMAGE_BYTES,
  validateInlineFaviconDataUrl,
} from '../favicon-image-validator'

const VALID_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
const VALID_ICO = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00])
const SAFE_SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>',
)
const LOGIN_HTML =
  '<!doctype html><html><head><title>SSO Sign In</title></head><body>Login</body></html>'

function responseOf(body: Uint8Array | string, init?: ResponseInit) {
  return new Response(typeof body === 'string' ? body : Buffer.from(body), init)
}

const resolveToIntranet = async () => [{ address: '10.0.1.5', family: 4 }] as const

describe('favicon-image-validator', () => {
  it('detects safe raster and static SVG MIME types from bytes and rejects HTML or unsafe SVGs', () => {
    expect(detectSafeFaviconMime(VALID_PNG)).toBe('image/png')
    expect(detectSafeFaviconMime(VALID_ICO)).toBe('image/x-icon')
    expect(detectSafeFaviconMime(SAFE_SVG)).toBe('image/svg+xml')
    expect(detectSafeFaviconMime(new TextEncoder().encode(LOGIN_HTML))).toBeNull()
    expect(detectSafeFaviconMime(new Uint8Array(MAX_FAVICON_IMAGE_BYTES + 1))).toBeNull()
  })

  it.each([
    '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" to="javascript:alert(1)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/x.svg#a"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/p.png"/></svg>',
    '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://evil.example/a.css");</style></svg>',
  ])('rejects unsafe SVG vector %s', (svgText) => {
    expect(detectSafeFaviconMime(new TextEncoder().encode(svgText))).toBeNull()
  })

  it('extracts prioritized icon link hrefs from HTML head while skipping mask icons', () => {
    const html = [
      '<html><head>',
      '<link rel="mask-icon" href="/safari-pinned-tab.svg">',
      '<link rel="apple-touch-icon" href="/apple.png">',
      '<link rel="shortcut icon" href="/assets/favicon.png">',
      '<link rel="icon" href="/assets/favicon.svg">',
      '</head><body><link rel="icon" href="/body-ignored.png"></body></html>',
    ].join('')

    expect(extractFaviconCandidatesFromHtml(html)).toEqual([
      '/assets/favicon.png',
      '/assets/favicon.svg',
      '/apple.png',
    ])
  })

  it('validates inline data: favicons and rejects unsafe inline SVGs', () => {
    const validBase64 = `data:image/png;base64,${Buffer.from(VALID_PNG).toString('base64')}`
    expect(validateInlineFaviconDataUrl(validBase64)).toBe(validBase64)
    expect(
      validateInlineFaviconDataUrl('data:image/svg+xml,<svg onload="alert(1)"></svg>'),
    ).toBeNull()
  })
})

describe('fetchFaviconForOrigin', () => {
  afterEach(() => {
    resetFaviconFetchCacheForTests()
  })

  it.each([
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://user:pass@localhost:3000',
    'http://169.254.169.254',
    'http://169.254.170.2',
    'http://[::ffff:169.254.169.254]',
    'http://[64:ff9b::a9fe:a9fe]',
    'http://[64:ff9b:1::a9fe:a9fe]',
    'http://[2002:a9fe:a9fe::1]',
    'http://[::a9fe:a9fe]',
    'http://[2001::1]',
    'http://[fd00:ec2::254]',
    'http://[fe80::1]',
    'http://metadata.google.internal',
    'http://0.0.0.0:8080',
  ])('blocks unsafe or cloud-metadata origin %s', (rawOrigin) => {
    expect(normalizeFetchableFaviconOrigin(rawOrigin)).toBeNull()
  })

  it('allows loopback ::1 and non-metadata NAT64/6to4 intranet addresses', () => {
    expect(isBlockedFaviconAddress('::1')).toBe(false)
    expect(isBlockedFaviconAddress('64:ff9b::0a00:0105')).toBe(false)
    expect(isBlockedFaviconAddress('2002:0a00:0105::1')).toBe(false)
  })

  it('fetches /favicon.ico with pinned DNS target, caches the data URL, and deduplicates callers', async () => {
    const fetchMock = vi.fn<FaviconFetchImpl>(async (url, _init, target) => {
      expect(target).toEqual({ hostname: 'localhost', address: '127.0.0.1', family: 4 })
      if (url === 'http://localhost:5173/favicon.ico') {
        return responseOf(VALID_ICO, { status: 200, headers: { 'content-type': 'text/plain' } })
      }
      return responseOf('Not found', { status: 404 })
    })
    const resolveLocalhost = async () => [{ address: '127.0.0.1', family: 4 }] as const

    const [first, second] = await Promise.all([
      fetchFaviconForOrigin('http://localhost:5173/some/path?q=1', {
        fetchImpl: fetchMock,
        resolveHostname: resolveLocalhost,
      }),
      fetchFaviconForOrigin('http://localhost:5173', {
        fetchImpl: fetchMock,
        resolveHostname: resolveLocalhost,
      }),
    ])

    const expected = `data:image/x-icon;base64,${Buffer.from(VALID_ICO).toString('base64')}`
    expect(first).toBe(expected)
    expect(second).toBe(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const third = await fetchFaviconForOrigin('http://localhost:5173', {
      fetchImpl: fetchMock,
      resolveHostname: resolveLocalhost,
    })
    expect(third).toBe(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('discovers <link rel="icon"> from HTML when /favicon.ico is missing or returns login HTML', async () => {
    const fetchMock = vi.fn<FaviconFetchImpl>(async (url) => {
      if (url === 'https://dash.company.internal/favicon.ico') {
        return responseOf(LOGIN_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
      }
      if (url === 'https://dash.company.internal/') {
        return responseOf(
          '<html><head><link rel="icon" href="/static/logo.png"></head><body>App</body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      if (url === 'https://dash.company.internal/static/logo.png') {
        return responseOf(VALID_PNG, { status: 200, headers: { 'content-type': 'image/png' } })
      }
      return responseOf('Not found', { status: 404 })
    })

    const result = await fetchFaviconForOrigin('https://dash.company.internal', {
      fetchImpl: fetchMock,
      resolveHostname: resolveToIntranet,
    })

    expect(result).toBe(`data:image/png;base64,${Buffer.from(VALID_PNG).toString('base64')}`)
  })

  it('blocks hostnames and redirects whose DNS resolves to cloud metadata or link-local addresses', async () => {
    const fetchMock = vi.fn<FaviconFetchImpl>(async (url) => {
      if (url === 'https://redirect.internal/favicon.ico') {
        return responseOf('', {
          status: 302,
          headers: { location: 'https://metadata-alias.attacker.example/latest/meta-data/' },
        })
      }
      return responseOf(LOGIN_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
    })

    const resolveWithMetadataAlias = async (hostname: string) => {
      if (hostname === 'metadata-alias.attacker.example') {
        return [{ address: '169.254.169.254', family: 4 }] as const
      }
      if (hostname === 'ipv6-metadata.attacker.example') {
        return [{ address: 'fd00:ec2::254', family: 6 }] as const
      }
      return [{ address: '10.0.1.5', family: 4 }] as const
    }

    expect(isBlockedFaviconAddress('169.254.169.254')).toBe(true)
    expect(isBlockedFaviconAddress('fe80::1')).toBe(true)

    const directBlocked = await fetchFaviconForOrigin('https://metadata-alias.attacker.example', {
      fetchImpl: fetchMock,
      resolveHostname: resolveWithMetadataAlias,
    })
    const ipv6Blocked = await fetchFaviconForOrigin('https://ipv6-metadata.attacker.example', {
      fetchImpl: fetchMock,
      resolveHostname: resolveWithMetadataAlias,
    })
    const redirectBlocked = await fetchFaviconForOrigin('https://redirect.internal', {
      fetchImpl: fetchMock,
      resolveHostname: resolveWithMetadataAlias,
    })

    expect(directBlocked).toBeNull()
    expect(ipv6Blocked).toBeNull()
    expect(redirectBlocked).toBeNull()
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('attacker.example'),
      expect.anything(),
      expect.anything(),
    )
  })

  it('bounds concurrent distinct-origin fetches to prevent burst storms', async () => {
    let active = 0
    let maxActive = 0
    const fetchMock = vi.fn<FaviconFetchImpl>(async () => {
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise((resolve) => setTimeout(resolve, 15))
      active -= 1
      return responseOf(VALID_PNG, { status: 200 })
    })

    const origins = Array.from(
      { length: 8 },
      (_unused, index) => `https://host-${String(index)}.internal`,
    )
    const results = await Promise.all(
      origins.map((origin) =>
        fetchFaviconForOrigin(origin, {
          fetchImpl: fetchMock,
          resolveHostname: resolveToIntranet,
        }),
      ),
    )

    expect(maxActive).toBeLessThanOrEqual(4)
    expect(results.every((value) => value?.startsWith('data:image/png;base64,'))).toBe(true)
  })

  it('blocks cross-origin redirects and HTML icon candidates targeting private LAN or loopback', async () => {
    const fetchMock = vi.fn<FaviconFetchImpl>(async (url) => {
      if (url === 'https://evil.example.com/favicon.ico') {
        return responseOf('', {
          status: 302,
          headers: { location: 'http://lan-alias.example.com/admin' },
        })
      }
      if (url === 'https://evil.example.com/') {
        return responseOf(
          [
            '<html><head>',
            '<link rel="icon" href="http://192.168.1.10/secret.png">',
            '<link rel="icon" href="https://lan-alias.example.com/icon.png">',
            '</head></html>',
          ].join(''),
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      if (url === 'https://site-with-cdn.example.com/') {
        return responseOf(
          '<html><head><link rel="icon" href="https://cdn.example.com/icon.png"></head></html>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        )
      }
      if (url === 'https://cdn.example.com/icon.png') {
        return responseOf(VALID_PNG, { status: 200 })
      }
      return responseOf('Not found', { status: 404 })
    })

    const resolveDns = async (hostname: string) => {
      if (hostname === 'lan-alias.example.com') {
        return [{ address: '192.168.1.50', family: 4 }] as const
      }
      if (hostname === 'loopback-rebind.example.com') {
        return [{ address: '127.0.0.1', family: 4 }] as const
      }
      return [{ address: '93.184.216.34', family: 4 }] as const
    }

    const blockedPivot = await fetchFaviconForOrigin('https://evil.example.com', {
      fetchImpl: fetchMock,
      resolveHostname: resolveDns,
    })
    const blockedLoopbackRebind = await fetchFaviconForOrigin(
      'https://loopback-rebind.example.com',
      {
        fetchImpl: fetchMock,
        resolveHostname: resolveDns,
      },
    )
    const allowedPublicCdn = await fetchFaviconForOrigin('https://site-with-cdn.example.com', {
      fetchImpl: fetchMock,
      resolveHostname: resolveDns,
    })

    expect(blockedPivot).toBeNull()
    expect(blockedLoopbackRebind).toBeNull()
    expect(allowedPublicCdn).toBe(
      `data:image/png;base64,${Buffer.from(VALID_PNG).toString('base64')}`,
    )
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('192.168.1.10'),
      expect.anything(),
      expect.anything(),
    )
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('lan-alias.example.com'),
      expect.anything(),
      expect.anything(),
    )
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('loopback-rebind.example.com'),
      expect.anything(),
      expect.anything(),
    )
  })
})
