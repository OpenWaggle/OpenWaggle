import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequest } from '../../download'
import { handleAppDownloadRequest } from '../app-download'
import { type AppReleaseResolver, RELEASES_FEED_URL } from '../app-release-tag'
import { DECEMBER_FEED, RELEASE_BASE } from './app-release-test-support'
import { backgroundTasks, BROWSER_USER_AGENT, testDependencies } from './test-support'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the /download redirect', () => {
  const MAC_SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'
  const WINDOWS_EDGE =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
  const IPHONE =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'

  async function download(
    path: string,
    headers: Record<string, string> = {},
    resolve: AppReleaseResolver = async () => 'v1.0.0-beta.54',
  ) {
    const test = testDependencies()
    const request = new Request(`https://openwaggle.ai${path}`, { headers })
    const background = backgroundTasks()
    const response = await handleAppDownloadRequest(
      request,
      resolve,
      background.tasks,
      test.dependencies,
    )
    await background.settle()
    const logged: unknown[] = test.lines.map((line) => JSON.parse(line))
    return { response, logged }
  }

  it.each([
    ['/download?platform=mac-arm64', {}, 'openwaggle-1.0.0-beta.54-arm64.dmg'],
    ['/download?platform=mac-x64&utm_source=github', {}, 'openwaggle-1.0.0-beta.54-x64.dmg'],
    [
      '/download/?platform=windows',
      { 'User-Agent': MAC_SAFARI },
      'openwaggle-1.0.0-beta.54-x64.exe',
    ],
    ['/download?platform=linux', {}, 'openwaggle-1.0.0-beta.54-x86_64.AppImage'],
    // Without a script the button has no ?platform=, so the request headers choose.
    ['/download', { 'User-Agent': WINDOWS_EDGE }, 'openwaggle-1.0.0-beta.54-x64.exe'],
    ['/download', { 'User-Agent': BROWSER_USER_AGENT }, 'openwaggle-1.0.0-beta.54-arm64.dmg'],
    [
      '/download?platform=unknown',
      { 'User-Agent': MAC_SAFARI, 'Sec-CH-UA-Platform': '"macOS"', 'Sec-CH-UA-Arch': '"x86"' },
      'openwaggle-1.0.0-beta.54-x64.dmg',
    ],
  ])('sends %s %j to %s in the newest app release', async (path, headers, file) => {
    const { response, logged } = await download(path, headers)

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe(`${RELEASE_BASE}/download/v1.0.0-beta.54/${file}`)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(logged).toEqual([{ path: '/download', outcome: 'accepted', status: 302, latency_ms: 0 }])
  })

  it.each([
    ['a phone', '/download', { 'User-Agent': IPHONE }],
    // The header and hero link /download on every page, so crawlers follow it.
    [
      'a crawler',
      '/download?platform=windows',
      { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' },
    ],
  ])('sends %s to the installation page without asking GitHub', async (_name, path, headers) => {
    let asked = false
    const { response, logged } = await download(path, headers, async () => {
      asked = true
      return 'v1.0.0-beta.54'
    })

    expect(response.headers.get('Location')).toBe('/docs/getting-started/installation/')
    expect(asked).toBe(false)
    expect(logged).toEqual([{ path: '/download', outcome: 'skipped', status: 302, latency_ms: 0 }])
  })

  it('sends the visitor to the installation page and logs it when no release is found', async () => {
    const { response, logged } = await download(
      '/download?platform=linux',
      {},
      async () => undefined,
    )

    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toBe('/docs/getting-started/installation/')
    expect(logged).toEqual([
      { path: '/download', outcome: 'forward_failed', status: 302, latency_ms: 0 },
    ])
  })

  it('logs neither the query nor the headers', async () => {
    const { logged } = await download('/download?platform=windows&utm_source=github', {
      'User-Agent': BROWSER_USER_AGENT,
    })

    expect(JSON.stringify(logged)).not.toMatch(/github|Mozilla|windows/u)
  })
})

describe('the /download Pages Function', () => {
  it('reads the releases feed with the runtime fetch and logs one line', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(DECEMBER_FEED))
    const request = new Request('https://openwaggle.ai/download?platform=mac-arm64')

    const response = await onRequest({ request, env: {}, ...backgroundTasks().tasks })

    expect(response.headers.get('Location')).toBe(
      `${RELEASE_BASE}/download/v1.0.0-beta.54/openwaggle-1.0.0-beta.54-arm64.dmg`,
    )
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([RELEASES_FEED_URL])
    expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({
      path: '/download',
      outcome: 'accepted',
    })
  })
})
