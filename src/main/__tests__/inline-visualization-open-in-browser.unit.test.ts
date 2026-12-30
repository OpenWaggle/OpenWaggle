import { afterEach, describe, expect, it, vi } from 'vitest'
import { INLINE_VISUALIZATION_PROTOCOL } from '@shared/constants/inline-visualization'
import { VISUALIZATION_CONTENT_SECURITY_POLICY } from '../inline-visualization-content-security-policy'
import {
  closeStandaloneVisualizationBrowserServer,
  openInlineVisualizationInBrowser,
  renderStandaloneInlineVisualizationHtml,
  STANDALONE_FRAME_CSP,
} from '../inline-visualization-open-in-browser'

function cspDirectives(policy: string) {
  return new Map(
    policy.split(';').map((directive) => {
      const [name = '', ...sources] = directive.trim().split(/\s+/u)
      return [name, [...sources].sort()] as const
    }),
  )
}

afterEach(async () => {
  await closeStandaloneVisualizationBrowserServer()
})

describe('openInlineVisualizationInBrowser', () => {
  it('keeps the standalone frame policy equal to the in-app one apart from the desktop asset scheme and an inherited script-src-elem (ADR 0111)', () => {
    const inApp = cspDirectives(
      VISUALIZATION_CONTENT_SECURITY_POLICY.replaceAll(
        `${INLINE_VISUALIZATION_PROTOCOL.SCHEME}:`,
        '',
      ),
    )
    // `script-src-elem` repeats `script-src`, so the standalone policy leaves it to inherit.
    expect(inApp.get('script-src-elem')).toEqual(inApp.get('script-src'))
    inApp.delete('script-src-elem')
    expect(cspDirectives(STANDALONE_FRAME_CSP)).toEqual(inApp)
    // Plain http: and ws: stay closed: a fragment cannot downgrade out of https.
    expect(STANDALONE_FRAME_CSP).not.toMatch(/(?:^|\s)(?:http|ws):/u)
  })

  it('wraps a fragment in a sandboxed srcdoc document with theme, styles, lucide, and kit', () => {
    const html = renderStandaloneInlineVisualizationHtml({
      contents: '<h1>Latency</h1>',
      title: 'Latency "p95"',
      theme: 'dark',
      stylesheet: 'body{color:red}',
      lucideRuntime: 'window.lucide = "</script>";',
      kitRuntime: 'window.__kit = true;',
    })

    expect(html).toContain('data-theme="dark"')
    expect(html).toContain('sandbox="allow-scripts"')
    expect(html).not.toContain('allow-same-origin')
    expect(html).toContain("frame-src 'self' https:")
    expect(html).toContain('title="Latency &quot;p95&quot;"')
    expect(html).toContain('&lt;h1&gt;Latency&lt;/h1&gt;')
    expect(html).toContain('&lt;\\/script')
  })

  it('authorizes source reads, serves sandboxed HTML on loopback HTTP, and opens via openExternal', async () => {
    const readSource = vi.fn(async () => ({
      status: 'loaded' as const,
      contents: '<p>Chart content</p>',
      sizeBytes: 20,
    }))
    const openUrl = vi.fn(async (_url: string) => undefined)

    const opened = await openInlineVisualizationInBrowser(
      {
        sessionId: 'session-1',
        sourcePath: '/work/chart.html',
        title: 'Retry Latency!',
        theme: 'light',
      },
      {
        readSource,
        loadLucide: async () => ({ body: 'window.lucide={};' }),
        openUrl,
      },
    )

    expect(opened).toBe(true)
    expect(readSource).toHaveBeenCalledWith({
      sessionId: 'session-1',
      sourcePath: '/work/chart.html',
    })
    expect(openUrl).toHaveBeenCalledOnce()
    const openedUrl = openUrl.mock.calls[0]?.[0] ?? ''
    expect(openedUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+\.html$/u)

    const response = await fetch(openedUrl)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/html')
    expect(response.headers.get('content-security-policy')).toContain("frame-src 'self' https:")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.text()
    expect(body).toContain('data-theme="light"')
    expect(body).toContain('Chart content')

    const unknownUrl = new URL('/missing.html', openedUrl).href
    expect((await fetch(unknownUrl)).status).toBe(404)
    expect((await fetch(openedUrl, { method: 'POST' })).status).toBe(404)
  })

  it('fails closed when the source is unavailable or openUrl rejects', async () => {
    await expect(
      openInlineVisualizationInBrowser(
        {
          sessionId: 'session-1',
          sourcePath: '/work/missing.html',
          title: 'Missing',
          theme: 'light',
        },
        {
          readSource: async () => ({ status: 'unavailable', reason: 'missing' }),
          loadLucide: async () => ({ body: '' }),
          openUrl: async () => undefined,
        },
      ),
    ).rejects.toThrow('missing')

    let rejectedUrl = ''
    await expect(
      openInlineVisualizationInBrowser(
        {
          sessionId: 'session-1',
          sourcePath: '/work/chart.html',
          title: 'Chart',
          theme: 'dark',
        },
        {
          readSource: async () => ({ status: 'loaded', contents: '<p>ok</p>', sizeBytes: 9 }),
          loadLucide: async () => ({ body: '' }),
          openUrl: async (url) => {
            rejectedUrl = url
            throw new Error('No browser available')
          },
        },
      ),
    ).rejects.toThrow('No browser available')
    expect((await fetch(rejectedUrl)).status).toBe(404)
  })

  it('evicts the oldest stored page after 20 opens and stops serving on close', async () => {
    const urls: string[] = []
    for (let index = 0; index < 21; index += 1) {
      await openInlineVisualizationInBrowser(
        {
          sessionId: 'session-1',
          sourcePath: `/work/chart-${String(index)}.html`,
          title: `Chart ${String(index)}`,
          theme: 'light',
        },
        {
          readSource: async () => ({
            status: 'loaded',
            contents: `<p>Chart ${String(index)}</p>`,
            sizeBytes: 16,
          }),
          loadLucide: async () => ({ body: '' }),
          openUrl: async (url) => {
            urls.push(url)
          },
        },
      )
    }

    const firstUrl = urls[0] ?? ''
    const oldestRetainedUrl = urls[1] ?? ''
    const latestUrl = urls.at(-1) ?? ''
    const evicted = await fetch(firstUrl)
    expect(evicted.status).toBe(404)
    expect(evicted.headers.get('connection')).toBe('close')
    // Exactly 20 pages are retained: the second of 21 opens is the oldest one kept.
    expect((await fetch(oldestRetainedUrl)).status).toBe(200)
    const latest = await fetch(latestUrl)
    expect(latest.status).toBe(200)
    expect(latest.headers.get('connection')).toBe('close')

    await closeStandaloneVisualizationBrowserServer()
    await expect(fetch(latestUrl)).rejects.toThrow()
  })
})
