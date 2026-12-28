import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fetchFaviconForOrigin,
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
const UNSAFE_SVG = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
)
const LOGIN_HTML =
  '<!doctype html><html><head><title>SSO Sign In</title></head><body>Login</body></html>'

function responseOf(body: Uint8Array | string, init?: ResponseInit) {
  return new Response(typeof body === 'string' ? body : Buffer.from(body), init)
}

describe('favicon-image-validator', () => {
  it('detects safe raster and static SVG MIME types from bytes and rejects HTML or script SVGs', () => {
    expect(detectSafeFaviconMime(VALID_PNG)).toBe('image/png')
    expect(detectSafeFaviconMime(VALID_ICO)).toBe('image/x-icon')
    expect(detectSafeFaviconMime(SAFE_SVG)).toBe('image/svg+xml')
    expect(detectSafeFaviconMime(UNSAFE_SVG)).toBeNull()
    expect(detectSafeFaviconMime(new TextEncoder().encode(LOGIN_HTML))).toBeNull()
    expect(detectSafeFaviconMime(new Uint8Array(MAX_FAVICON_IMAGE_BYTES + 1))).toBeNull()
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
    'http://[fd00:ec2::254]',
    'http://metadata.google.internal',
    'http://0.0.0.0:8080',
  ])('blocks unsafe or cloud-metadata origin %s', (rawOrigin) => {
    expect(normalizeFetchableFaviconOrigin(rawOrigin)).toBeNull()
  })

  it('fetches /favicon.ico directly, caches the data URL, and deduplicates concurrent callers', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'http://localhost:5173/favicon.ico') {
        return responseOf(VALID_ICO, { status: 200, headers: { 'content-type': 'text/plain' } })
      }
      return responseOf('Not found', { status: 404 })
    })

    const [first, second] = await Promise.all([
      fetchFaviconForOrigin('http://localhost:5173/some/path?q=1', { fetchImpl: fetchMock }),
      fetchFaviconForOrigin('http://localhost:5173', { fetchImpl: fetchMock }),
    ])

    const expected = `data:image/x-icon;base64,${Buffer.from(VALID_ICO).toString('base64')}`
    expect(first).toBe(expected)
    expect(second).toBe(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const third = await fetchFaviconForOrigin('http://localhost:5173', { fetchImpl: fetchMock })
    expect(third).toBe(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('discovers <link rel="icon"> from HTML when /favicon.ico is missing or returns login HTML', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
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
    })

    expect(result).toBe(`data:image/png;base64,${Buffer.from(VALID_PNG).toString('base64')}`)
  })

  it('blocks redirects to cloud metadata endpoints and returns null for SSO login pages', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url === 'https://redirect.internal/favicon.ico') {
        return responseOf('', {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        })
      }
      return responseOf(LOGIN_HTML, { status: 200, headers: { 'content-type': 'text/html' } })
    })

    const result = await fetchFaviconForOrigin('https://redirect.internal', {
      fetchImpl: fetchMock,
    })

    expect(result).toBeNull()
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining('169.254.169.254'),
      expect.anything(),
    )
  })
})
