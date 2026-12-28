import { describe, expect, it } from 'vitest'
import {
  FAVICON_IMAGE_ORIGIN,
  faviconUrlForHost,
  isPublicFaviconHost,
  resolveExternalWebLinkHost,
} from '../favicon'

describe('favicon host classification and URL resolution', () => {
  it.each([
    ['github.com', true],
    ['docs.tanstack.com', true],
    ['example.org.', true],
    ['1.1.1.1', true],
    ['2606:4700:4700::1111', true],
    ['localhost', false],
    ['app.localhost', false],
    ['127.0.0.1', false],
    ['10.0.0.1', false],
    ['172.16.0.1', false],
    ['192.168.1.5', false],
    ['169.254.169.254', false],
    ['100.64.0.1', false],
    ['::1', false],
    ['[fe80::1]', false],
    ['[fc00::1]', false],
    ['[2001:db8::1]', false],
    ['[::ffff:127.0.0.1]', false],
    ['[64:ff9b::10.0.0.1]', false],
    ['my-box.ts.net', false],
    ['printer.local', false],
    ['wiki.internal', false],
    ['jira.corp.acme.com', false],
    ['api.internal.acme.com', false],
    ['service.test', false],
    ['intranet', false],
    ['example.com..', false],
  ])('classifies %s as public=%s', (host, expected) => {
    expect(isPublicFaviconHost(host)).toBe(expected)
  })

  it('builds a Google faviconV2 URL with nfrp=2 only for public hosts', () => {
    const url = faviconUrlForHost('Docs.TanStack.com')
    expect(url).toBe(
      `${FAVICON_IMAGE_ORIGIN}/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&nfrp=2&url=http%3A%2F%2Fdocs.tanstack.com&size=32`,
    )
    expect(faviconUrlForHost('localhost')).toBeNull()
    expect(faviconUrlForHost('127.0.0.1')).toBeNull()
    expect(faviconUrlForHost('app.internal.acme.com')).toBeNull()
  })

  it.each([
    ['https://Example.COM/path', 'example.com'],
    ['http://localhost:5173/chat', 'localhost'],
    ['//docs.example.org/guide', 'docs.example.org'],
    ['mailto:dev@example.com', null],
    ['file:///repo/ready.ts', null],
    ['openwaggle://sessions/s1', null],
    ['scripts/pr/ready.ts', null],
    ['not a url', null],
  ])('extracts external web host from %s as %s', (href, expected) => {
    expect(resolveExternalWebLinkHost(href)).toBe(expected)
  })
})
